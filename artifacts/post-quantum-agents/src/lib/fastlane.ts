import { x25519 } from '@noble/curves/ed25519.js';
import { hkdf } from '@noble/hashes/hkdf.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';
import { ml_kem768 } from '@noble/post-quantum/ml-kem.js';
import { ethers } from 'ethers';

export type Hex = `0x${string}`;

export const BSC_TESTNET_CHAIN_ID = 97;
export const PANCAKE_V2_ROUTER = '0xD99D1c33F9fC3444f8101754aBC46c52416550D1';
export const WBNB_TESTNET = '0xae13d989daC2f0dEbFf460aC112a837C89BAa7cd';
export const DEMO_SWAP_VAULT = '0x1f45FD21F92880DB0DE7f5664dDB97EB9C8F407F';
export const BEP736_PRECOMPILE_0X71: Hex = '0x0000000000000000000000000000000000000071';

export interface FastLaneToken {
  readonly symbol: string;
  readonly name: string;
  readonly address: string;
  readonly decimals: number;
  readonly isNative?: boolean;
}

export const FASTLANE_TOKENS: readonly FastLaneToken[] = [
  { symbol: 'tBNB', name: 'Testnet BNB', address: WBNB_TESTNET, decimals: 18, isNative: true },
  { symbol: 'BUSD', name: 'Binance USD (Testnet)', address: '0xeD24FC36d5Ee211Ea25A80239Fb8C4Cfd80f12Ee', decimals: 18 },
  { symbol: 'USDT', name: 'Tether USD (Testnet)', address: '0x337610d27c682E347C9cD60BD4b3b107C9d34dDd', decimals: 18 },
  { symbol: 'CAKE', name: 'PancakeSwap Token (Testnet)', address: '0xFa60D973F7642B748046464e165A65B7323b0DEE', decimals: 18 },
  { symbol: 'DAI', name: 'DAI Token (Testnet)', address: '0xEC5dCb5Dbf4B114C9d0F65BcCAb49EC54F6A0867', decimals: 18 },
  { symbol: 'USDC', name: 'USD Coin (Testnet)', address: '0x64544969ed7EBf5f083679233325356EbE738930', decimals: 18 },
];

export interface HybridKemPublicKey {
  readonly suite: 'X25519+ML-KEM-768+AES-256-GCM';
  readonly x25519PublicKeyHex: Hex;
  readonly mlKem768PublicKeyHex: Hex;
}

export interface HybridEncryptedPacket {
  readonly suite: 'X25519+ML-KEM-768+AES-256-GCM';
  readonly ephemeralX25519PublicKeyHex: Hex;
  readonly mlKem768CiphertextHex: Hex;
  readonly ivHex: Hex;
  readonly authTagHex: Hex;
  readonly ciphertextHex: Hex;
}

export interface FeeAllocation {
  readonly totalUsd: string;
  readonly discountUsd: string;
  readonly buybackBurnUsd: string;
  readonly infrastructureUsd: string;
  readonly treasuryRewardsPartnerUsd: string;
  readonly partnerUsd: string;
  readonly treasuryRewardsUsd: string;
}

export interface ApiFeeTier {
  readonly afterMonthlyTx: number;
  readonly feePerTxUsd: string;
  readonly pqaFeePerTxUsd: string;
}

export interface FastLaneFeeModel {
  readonly feeType: 'flat_per_tx';
  readonly channel: 'retail' | 'api';
  readonly monthlyTxCount: number | null;
  readonly retailFeeUsd: string;
  readonly baseFeeUsd: string;
  readonly relayerFeeUsd: string;
  readonly payFeeInPqa: boolean;
  readonly pqaDiscountPct: number;
  readonly pqaDiscountFundedBy: 'treasury_rewards_partner';
  readonly buybackBurnPct: number;
  readonly infrastructurePct: number;
  readonly treasuryRewardsPartnerPct: number;
  readonly standard: FeeAllocation;
  readonly pqa: FeeAllocation;
  readonly allocation: FeeAllocation;
  readonly apiTiers: readonly ApiFeeTier[];
  readonly apiTierMode: 'marginal_per_api_key_or_partner';
  readonly partnerShareConfigurable: boolean;
  readonly partnerShareBasis: 'treasury_rewards_partner';
  readonly partnerId: string | null;
  readonly partnerSharePct: number;
  readonly collectedOnTestnet: boolean;
}

export function buildQuoteQuery(params: {
  tokenIn: string;
  tokenOut: string;
  amountIn: string;
  slippageBps: number;
  payFeeInPqa: boolean;
}): URLSearchParams {
  return new URLSearchParams({
    tokenIn: params.tokenIn,
    tokenOut: params.tokenOut,
    amountIn: params.amountIn,
    slippageBps: String(params.slippageBps),
    channel: 'retail',
    payFeeInPqa: String(params.payFeeInPqa),
  });
}

export interface QuoteResponse {
  readonly chainId: number;
  readonly router: string;
  readonly tokenIn: FastLaneToken;
  readonly tokenOut: FastLaneToken;
  readonly amountIn: string;
  readonly amountInWei: string;
  readonly amountOut: string;
  readonly amountOutWei: string;
  readonly amountOutMin: string;
  readonly amountOutMinWei: string;
  readonly slippageBps: number;
  readonly rate: string;
  readonly path: readonly string[];
  readonly pathSymbols: readonly string[];
  readonly estimatedGas: number;
  readonly estimatedVaultPqGas: number;
  readonly estimatedPqCostUsd: string;
  readonly feeModel: FastLaneFeeModel;
  readonly testnetNotice: string;
  readonly quotedAtMs: number;
}

export interface BuilderResult {
  readonly builder: string;
  readonly label: string;
  readonly mode: 'dry_run';
  readonly accepted: boolean;
  readonly bundleHash: Hex;
  readonly note: string;
}

export interface FastLaneReceiptPayload {
  readonly domain: 'PQA_DELIVERY_RECEIPT_V1';
  readonly receiptId: string;
  readonly timestampMs: number;
  readonly chainId: number;
  readonly intentDigest: Hex;
  readonly mode: 'vault_swap' | 'flap_launch_buy' | 'raw_tx' | 'intent_preview';
  readonly status: 'submitted' | 'dry_run_verified' | 'rejected';
  readonly routeUsed: 'public_mempool_fallback' | 'dry_run_builders' | 'rejected';
  readonly txHash: Hex | null;
  readonly acceptedBuilders: readonly string[];
  readonly bundleHashes: readonly Hex[];
  readonly publicMempoolExposed: boolean;
  readonly decryptedViaHybridPq: boolean;
}

export interface SignedFastLaneReceipt {
  readonly payload: FastLaneReceiptPayload;
  readonly algorithm: 'ML-DSA-65';
  readonly precompileAddress: Hex;
  readonly receiptDigest: Hex;
  readonly relayerPublicKeyHex: Hex;
  readonly signatureHex: Hex;
}

export interface FastLaneSubmitResponse {
  readonly ok: boolean;
  readonly receiptId: string;
  readonly status: 'submitted' | 'dry_run_verified' | 'rejected';
  readonly routeUsed: 'public_mempool_fallback' | 'dry_run_builders' | 'rejected';
  readonly txHash: Hex | null;
  readonly bscscanUrl: string | null;
  readonly pqVerifiedOffChain: boolean;
  readonly decryptedViaHybridPq: boolean;
  readonly transportDecryptMs: number | null;
  readonly builders: readonly BuilderResult[];
  readonly testnetNotice: string;
  readonly receipt: SignedFastLaneReceipt;
  readonly error?: string;
}

const enc = new TextEncoder();
const INTENT_DOMAIN = ethers.keccak256(ethers.toUtf8Bytes('PQA_FAST_LANE_VAULT_V1'));
const ROUTER_IFACE = new ethers.Interface([
  'function swapExactETHForTokens(uint amountOutMin, address[] path, address to, uint deadline) payable returns (uint[] amounts)',
]);

export function bytesToHex(bytes: Uint8Array): Hex {
  let out = '0x';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out as Hex;
}

export function hexToBytes(hex: string): Uint8Array<ArrayBuffer> {
  const clean = hex.startsWith('0x') ? hex.slice(2) : hex;
  if (clean.length % 2 !== 0 || !/^[0-9a-fA-F]*$/.test(clean)) {
    throw new Error('INVALID_HEX');
  }
  const out = new Uint8Array(new ArrayBuffer(clean.length / 2));
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export function sha256Hex(input: string | Uint8Array): Hex {
  const bytes = typeof input === 'string' ? enc.encode(input) : input;
  return bytesToHex(sha256(bytes));
}

export function generateClientMlDsa65KeyPair() {
  const seed = new Uint8Array(32);
  crypto.getRandomValues(seed);
  const { publicKey, secretKey } = ml_dsa65.keygen(seed);
  return {
    publicKey,
    secretKey,
    publicKeyHex: bytesToHex(publicKey),
  };
}

export function signDigestMlDsa65(digestHex: Hex, secretKey: Uint8Array): Hex {
  const sig = ml_dsa65.sign(hexToBytes(digestHex), secretKey);
  return bytesToHex(sig);
}

export function computeReceiptDigest(payload: FastLaneReceiptPayload): Hex {
  const canonical = JSON.stringify({
    domain: payload.domain,
    receiptId: payload.receiptId,
    timestampMs: payload.timestampMs,
    chainId: payload.chainId,
    intentDigest: payload.intentDigest.toLowerCase(),
    mode: payload.mode,
    status: payload.status,
    routeUsed: payload.routeUsed,
    txHash: payload.txHash ? payload.txHash.toLowerCase() : null,
    acceptedBuilders: [...payload.acceptedBuilders].sort(),
    bundleHashes: [...payload.bundleHashes].map((h) => h.toLowerCase()),
    publicMempoolExposed: payload.publicMempoolExposed,
    decryptedViaHybridPq: payload.decryptedViaHybridPq,
  });
  return sha256Hex(canonical);
}

export function verifyReceiptSignatureMlDsa65(receipt: SignedFastLaneReceipt): boolean {
  try {
    const expected = computeReceiptDigest(receipt.payload);
    if (expected.toLowerCase() !== receipt.receiptDigest.toLowerCase()) return false;
    const msg = hexToBytes(receipt.receiptDigest);
    const pk = hexToBytes(receipt.relayerPublicKeyHex);
    const sig = hexToBytes(receipt.signatureHex);
    if (pk.length !== 1952 || sig.length !== 3309) return false;
    return ml_dsa65.verify(sig, msg, pk);
  } catch {
    return false;
  }
}

export async function encryptForRelayerHybrid(
  plaintextJson: unknown,
  relayerPublicKey: HybridKemPublicKey,
): Promise<HybridEncryptedPacket> {
  const ephPriv = x25519.utils.randomSecretKey();
  const ephPub = x25519.getPublicKey(ephPriv);
  const peerXPub = hexToBytes(relayerPublicKey.x25519PublicKeyHex);
  const peerKemPub = hexToBytes(relayerPublicKey.mlKem768PublicKeyHex);

  const classicSs = x25519.getSharedSecret(ephPriv, peerXPub);
  const { cipherText: mlKemCt, sharedSecret: pqSs } = ml_kem768.encapsulate(peerKemPub);

  const ikm = new Uint8Array(pqSs.length + classicSs.length);
  ikm.set(pqSs, 0);
  ikm.set(classicSs, pqSs.length);
  const aesKeyBytes = hkdf(
    sha256,
    ikm,
    enc.encode('PQA_HYBRID_TRANSPORT_V1'),
    enc.encode('X25519+ML-KEM-768+AES-256-GCM'),
    32,
  );
  const aesKeyBuf = new Uint8Array(new ArrayBuffer(32));
  aesKeyBuf.set(aesKeyBytes);

  const aesKey = await crypto.subtle.importKey('raw', aesKeyBuf, { name: 'AES-GCM' }, false, ['encrypt']);
  const iv = new Uint8Array(new ArrayBuffer(12));
  crypto.getRandomValues(iv);
  const plaintext = enc.encode(JSON.stringify(plaintextJson));
  const aad = enc.encode(relayerPublicKey.suite);

  const encryptedBuf = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv, additionalData: aad, tagLength: 128 },
      aesKey,
      plaintext,
    ),
  );
  const ciphertext = encryptedBuf.slice(0, encryptedBuf.length - 16);
  const authTag = encryptedBuf.slice(encryptedBuf.length - 16);

  return {
    suite: 'X25519+ML-KEM-768+AES-256-GCM',
    ephemeralX25519PublicKeyHex: bytesToHex(ephPub),
    mlKem768CiphertextHex: bytesToHex(mlKemCt),
    ivHex: bytesToHex(iv),
    authTagHex: bytesToHex(authTag),
    ciphertextHex: bytesToHex(ciphertext),
  };
}

export function encodeSwapExactEthForTokens(params: {
  amountOutMinWei: string;
  path: readonly string[];
  recipient: string;
  deadline: number;
}): Hex {
  return ROUTER_IFACE.encodeFunctionData('swapExactETHForTokens', [
    BigInt(params.amountOutMinWei),
    [...params.path],
    ethers.getAddress(params.recipient),
    BigInt(params.deadline),
  ]) as Hex;
}

export function computeVaultIntentDigest(params: {
  chainId: number;
  vaultAddress: string;
  nonce: bigint;
  target: string;
  valueWei: bigint;
  data: Hex;
  deadline: bigint;
}): Hex {
  const abiCoder = ethers.AbiCoder.defaultAbiCoder();
  const encoded = abiCoder.encode(
    ['bytes32', 'uint256', 'address', 'uint256', 'address', 'uint256', 'bytes32', 'uint256'],
    [
      INTENT_DOMAIN,
      params.chainId,
      ethers.getAddress(params.vaultAddress),
      params.nonce,
      ethers.getAddress(params.target),
      params.valueWei,
      ethers.keccak256(params.data),
      params.deadline,
    ],
  );
  return sha256Hex(hexToBytes(encoded));
}

export function buildMetaMaskProtectRpcParams(origin: string) {
  const cleanOrigin = origin.replace(/\/+$/, '');
  return {
    chainId: '0x61',
    chainName: 'BNB Testnet — PQ Protect RPC (@qpagents)',
    nativeCurrency: {
      name: 'Testnet BNB',
      symbol: 'tBNB',
      decimals: 18,
    },
    rpcUrls: [`${cleanOrigin}/api/fastlane/rpc`],
    blockExplorerUrls: ['https://testnet.bscscan.com'],
  };
}

export function formatTokenAmount(raw: string, maxDecimals = 6): string {
  const num = Number(raw);
  if (!Number.isFinite(num)) return '0';
  if (num === 0) return '0';
  if (num < 0.000001) return num.toExponential(2);
  if (num >= 1_000_000) return num.toLocaleString('en-US', { maximumFractionDigits: 2 });
  return num.toLocaleString('en-US', { maximumFractionDigits: maxDecimals });
}

export function shortHex(hex: string, lead = 8, tail = 6): string {
  if (hex.length <= lead + tail + 2) return hex;
  return `${hex.slice(0, lead)}…${hex.slice(-tail)}`;
}
