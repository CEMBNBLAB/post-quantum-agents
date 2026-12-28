// A circle's confidential vault (PQAgentPrivateCircle): Zama FHE on BSC testnet.
// Loaded on demand: the FHE libraries are large.
import { keccak_256 } from '@noble/hashes/sha3.js';
import { bytesToHex, concatBytes, hexToBytes, utf8ToBytes } from '@noble/hashes/utils.js';
import { Contract, ContractFactory, ZeroHash, Wallet, type Provider, type Signer } from 'ethers';
import { MemoryStorage, ZamaSDK, type EncryptedValue } from '@zama-fhe/sdk';
import { bscTestnet } from '@zama-fhe/sdk/chains';
import { createConfig } from '@zama-fhe/sdk/ethers';
import { web } from '@zama-fhe/sdk/web';
import { fromBase64 } from '@workspace/hub-protocol';
import { keyHash, prepareDigest } from '@workspace/hub-protocol/circle';
import { TESTNET } from './account.ts';
import { ABI, BYTECODE, RUNTIME } from './private-contract.ts';
import { RUNTIME_V1 } from './private-contract-v1.ts';
import { RUNTIME_V2 } from './private-contract-v2.ts';
import { RUNTIME_V3 } from './private-contract-v3.ts';

/** Zama's test tokens on BSC testnet. Anyone can mint the underlying; both use 6 decimals. */
export const USDC = '0xF468c93b4F9c5Fc72698d0674B7C5c61ceD124DC';
export const CUSDC = '0xbD875FBC6048461f703691793049Da082CeF9e78';

/**
 * The view key decrypts amounts and nothing else: it holds no funds and cannot move any.
 * It is derived from the Mua seed, so one backup restores both.
 */
const viewKey = (seed: string) => '0x' + bytesToHex(keccak_256(concatBytes(utf8ToBytes('PQA_MUA_VIEW_V1'), hexToBytes(seed))));
export const viewAddress = (seed: string) => new Wallet(viewKey(seed)).address;

const sessions = new Map<string, ZamaSDK>();

function sdk(seed: string, provider: Provider) {
  let session = sessions.get(seed);
  if (!session) {
    session = new ZamaSDK(createConfig({
      chains: [{ ...bscTestnet, network: TESTNET.rpc }],
      signer: new Wallet(viewKey(seed), provider),
      storage: new MemoryStorage(),
      permitStorage: new MemoryStorage(),
      relayers: { [bscTestnet.id]: web() },
    }));
    sessions.set(seed, session);
  }
  return session;
}

/** Decrypts an encrypted amount this member was given access to. */
export async function decrypt(seed: string, provider: Provider, handle: string, contract: string): Promise<bigint> {
  if (handle === ZeroHash) return 0n;
  const session = sdk(seed, provider);
  await session.permits.grantPermit([contract as `0x${string}`]);
  const value = handle as EncryptedValue;
  const result = await session.decryption.decryptValues([{ encryptedValue: value, contractAddress: contract as `0x${string}` }]);
  return BigInt(result[value] as bigint);
}

export async function deployPrivateVault(signer: Signer, publicKeys: string[], viewers: string[], threshold: number): Promise<string> {
  const factory = new ContractFactory(ABI, BYTECODE, signer);
  const contract = await factory.deploy(publicKeys.map((k) => keyHash(fromBase64(k))), viewers, threshold, CUSDC);
  return contract.deploymentTransaction()!.hash;
}

/** As for open vaults, nothing is trusted until the chain shows this exact contract, members and token. */
export async function readPrivateVault(
  provider: Provider, address: string, members: { publicKey: string; viewer: string | null }[], threshold: number, refs: number[],
) {
  const code = await provider.getCode(address);
  // V3 and later ask for a member signature to create a payment; earlier vaults do not.
  const version = code === RUNTIME ? 4 : code === RUNTIME_V3 ? 3 : code === RUNTIME_V2 ? 2 : code === RUNTIME_V1 ? 1 : 0;
  if (!version) return { genuine: false as const };
  const vault = new Contract(address, ABI, provider);
  const token = new Contract(CUSDC, ['function confidentialBalanceOf(address) view returns (bytes32)'], provider);
  const [hashes, viewers, onChainThreshold, tokenAddress, nonce, balanceHandle, block, payments] = await Promise.all([
    vault.getFunction('members')() as Promise<string[]>,
    vault.getFunction('viewKeyList')() as Promise<string[]>,
    vault.getFunction('threshold')() as Promise<bigint>,
    vault.getFunction('token')() as Promise<string>,
    vault.getFunction('nonce')() as Promise<bigint>,
    token.getFunction('confidentialBalanceOf')(address) as Promise<string>,
    provider.getBlock('latest'),
    Promise.all(refs.map(async (ref) => {
      try {
        const [to, amount, moved] = (await vault.getFunction('payment')(ref)) as [string, string, string];
        return [ref, { to, amount, moved }] as const;
      } catch {
        return [ref, null] as const;
      }
    })),
  ]);
  const genuine = Number(onChainThreshold) === threshold && tokenAddress === CUSDC && hashes.length === viewers.length
    && hashes.every((h, i) => {
      const m = members[i];
      return !!m && h === keyHash(fromBase64(m.publicKey)) && viewers[i]!.toLowerCase() === m.viewer?.toLowerCase();
    });
  if (!genuine) return { genuine: false as const };
  return {
    genuine: true as const, version, size: hashes.length, nonce: Number(nonce), balanceHandle, now: block!.timestamp,
    payments: new Map(payments),
  };
}

/** Mints test USDC, wraps it into the vault as confidential USDC and lets the members read the new balance. */
export async function fundPrivateVault(signer: Signer, address: string, amount: bigint, onStep?: (step: number) => void): Promise<void> {
  const me = await signer.getAddress();
  const usdc = new Contract(USDC, ['function mint(address,uint256)', 'function approve(address,uint256)'], signer);
  const wrapper = new Contract(CUSDC, ['function wrap(address,uint256)'], signer);
  const vault = new Contract(address, ABI, signer);
  const send = async (tx: Promise<{ wait: () => Promise<unknown> }>) => { await (await tx).wait(); };
  onStep?.(1);
  await send(usdc.getFunction('mint')(me, amount));
  onStep?.(2);
  await send(usdc.getFunction('approve')(CUSDC, amount));
  onStep?.(3);
  await send(wrapper.getFunction('wrap')(address, amount));
  onStep?.(4);
  await send(vault.getFunction('shareBalance')());
}

const OLD_PREPARE = ['function prepare(address,bytes32,bytes) returns (uint256)'];

/**
 * Encrypts the amount in the browser and records it on chain. Returns the payment's id and handle.
 * `member` signs for vaults that require it; pass null for older ones.
 */
export async function preparePayment(
  seed: string, provider: Provider, signer: Signer, address: string, to: string, amount: bigint,
  member: { position: number; publicKey: string; sign: (digest: Uint8Array) => Uint8Array } | null,
) {
  const { encryptedValues, inputProof } = await sdk(seed, provider).encrypt({
    values: [{ value: amount, type: 'euint64' }],
    contractAddress: address as `0x${string}`,
    userAddress: (await signer.getAddress()) as `0x${string}`,
  });
  const vault = new Contract(address, ABI, signer);
  const handle0 = encryptedValues[0]!;
  const hex = typeof handle0 === 'string' ? handle0 : '0x' + bytesToHex(handle0 as Uint8Array);
  const tx = member
    ? await vault.getFunction('prepare')(to, hex, inputProof, member.position, fromBase64(member.publicKey), member.sign(prepareDigest(address, to, hex)))
    : await new Contract(address, OLD_PREPARE, signer).getFunction('prepare')(to, hex, inputProof);
  const receipt = await tx.wait();
  for (const log of receipt.logs) {
    const event = vault.interface.parseLog(log);
    if (event?.name === 'Prepared') {
      const ref = Number(event.args[0]);
      const [, handle] = (await vault.getFunction('payment')(ref)) as [string, string, string];
      return { ref, handle };
    }
  }
  throw new Error('Payment was not recorded');
}

export async function sendPrivatePayment(
  signer: Signer, address: string, ref: number,
  approvals: { member: number; publicKey: string; signature: string }[], deadline: number,
): Promise<string> {
  const vault = new Contract(address, ABI, signer);
  const tx = await vault.getFunction('execute')(ref, approvals.map((a) => [a.member, fromBase64(a.publicKey), fromBase64(a.signature)]), deadline);
  return tx.hash as string;
}
