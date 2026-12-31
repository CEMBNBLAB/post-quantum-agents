
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';
import { ethers } from 'ethers';
import { bytesToHex, computeVaultIntentDigest, signDigestMlDsa65, type Hex } from './fastlane.ts';

export interface WalletOwnerKey {
  readonly source: string;
  readonly publicKeyHex: Hex;
  readonly secretKey: Uint8Array;
  readonly address?: string;
}

/** Reads owner keys from the existing encrypted /wallet keystore. Secrets never leave the browser. */
export function readWalletOwnerKeys(get: (name: string) => string | null): WalletOwnerKey[] {
  const out: WalletOwnerKey[] = [];
  for (const name of ['safe', 'agent']) {
    try {
      const json = get(name);
      if (!json) continue;
      const record = JSON.parse(json) as { v?: number; seed?: string; address?: string };
      if (record.v !== 1 || typeof record.seed !== 'string' || !/^[0-9a-f]{64}$/.test(record.seed)) continue;
      const seed = Uint8Array.from(record.seed.match(/../g)!.map((b) => parseInt(b, 16)));
      const kp = ml_dsa65.keygen(seed);
      out.push({
        source: name,
        publicKeyHex: bytesToHex(kp.publicKey),
        secretKey: kp.secretKey,
        address: record.address && ethers.isAddress(record.address) ? ethers.getAddress(record.address) : undefined,
      });
    } catch {
      // Ignore an unreadable record; other wallet records may still match.
    }
  }
  return out;
}

export interface SignedFlapPayload {
  mode: 'flap_launch_buy';
  fastLaneEnabled?: boolean;
  vaultAddress: string;
  nonce: string;
  target: string;
  valueWei: string;
  data: Hex;
  deadline: number;
  intentDigest: Hex;
  pqPublicKeyHex: Hex;
  pqSignatureHex: Hex;
}

export function signOwnFlapBuy(params: {
  owner: WalletOwnerKey;
  vaultAddress: string;
  portal: string;
  valueWei: string;
  data: Hex;
  nonce: bigint;
  deadline: number;
}): SignedFlapPayload {
  const intentDigest = computeVaultIntentDigest({
    chainId: 97,
    vaultAddress: params.vaultAddress,
    nonce: params.nonce,
    target: params.portal,
    valueWei: BigInt(params.valueWei),
    data: params.data,
    deadline: BigInt(params.deadline),
  });
  return {
    mode: 'flap_launch_buy',
    fastLaneEnabled: true,
    vaultAddress: params.vaultAddress,
    nonce: params.nonce.toString(),
    target: params.portal,
    valueWei: params.valueWei,
    data: params.data,
    deadline: params.deadline,
    intentDigest,
    pqPublicKeyHex: params.owner.publicKeyHex,
    pqSignatureHex: signDigestMlDsa65(intentDigest, params.owner.secretKey),
  };
}

export function assertJudgeDemoPayload(
  payload: SignedFlapPayload,
  expected: { portal: string; vault: string; token: string },
): void {
  const iface = new ethers.Interface([
    'function swapExactInput((address inputToken, address outputToken, uint256 inputAmount, uint256 minOutputAmount, bytes permitData) params) payable returns (uint256 outputAmount)',
  ]);
  const fail = () => { throw new Error('The demo order did not match the fixed testnet purchase. Nothing was sent.'); };
  if (payload.mode !== 'flap_launch_buy' ||
      payload.target.toLowerCase() !== expected.portal.toLowerCase() ||
      payload.vaultAddress.toLowerCase() !== expected.vault.toLowerCase()) fail();
  const value = BigInt(payload.valueWei);
  if (value < ethers.parseEther('0.0001') || value > ethers.parseEther('0.001')) fail();
  let decoded;
  try { decoded = iface.decodeFunctionData('swapExactInput', payload.data)[0]; } catch { return fail(); }
  if (String(decoded.inputToken) !== ethers.ZeroAddress ||
      String(decoded.outputToken).toLowerCase() !== expected.token.toLowerCase() ||
      BigInt(decoded.inputAmount) !== value || BigInt(decoded.minOutputAmount) <= 0n) fail();
  const digest = computeVaultIntentDigest({
    chainId: 97,
    vaultAddress: payload.vaultAddress,
    nonce: BigInt(payload.nonce),
    target: payload.target,
    valueWei: value,
    data: payload.data,
    deadline: BigInt(payload.deadline),
  });
  if (digest.toLowerCase() !== payload.intentDigest.toLowerCase()) fail();
}
