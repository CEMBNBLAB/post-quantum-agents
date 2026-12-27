// A visitor's own PQAgentAccount on BSC Chapel testnet. No browser APIs here, so it also runs under Node.
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';
import { keccak_256 } from '@noble/hashes/sha3.js';
import { bytesToHex, hexToBytes, randomBytes } from '@noble/hashes/utils.js';
import { Contract, ContractFactory, JsonRpcProvider, ZeroHash, type Signer, type Provider } from 'ethers';
import { signAction, type SignedAction } from '../pqa/agent.ts';
import { ABI, BYTECODE } from './contract.ts';

export const TESTNET = {
  chainId: 97,
  rpc: 'https://data-seed-prebsc-1-s1.bnbchain.org:8545',
  explorer: 'https://testnet.bscscan.com',
  faucet: 'https://www.bnbchain.org/en/testnet-faucet',
};

export const testnetProvider = () => new JsonRpcProvider(TESTNET.rpc, TESTNET.chainId, { staticNetwork: true });

/** Everything needed to act for an agent. `seed` is the secret; amounts are wei as decimal strings. */
export interface AgentRecord {
  v: 1;
  name: string;
  seed: string;
  limit: string;
  recipient: string;
  funding: string;
  deployTx?: string;
  address?: string;
}

export const newSeed = () => bytesToHex(randomBytes(32));
export const keysOf = (record: AgentRecord) => ml_dsa65.keygen(hexToBytes(record.seed));

/** Parses a backup file. Throws if it is not one. */
export function parseRecord(json: string): AgentRecord {
  const r = JSON.parse(json) as AgentRecord;
  const hex = (x: unknown, length: number) => typeof x === 'string' && new RegExp(`^(0x)?[0-9a-fA-F]{${length}}$`).test(x);
  const wei = (x: unknown) => typeof x === 'string' && /^\d+$/.test(x);
  if (
    r?.v !== 1 || typeof r.name !== 'string' || !hex(r.seed, 64) || !hex(r.recipient, 40) || !wei(r.limit) || !wei(r.funding)
    || (r.address !== undefined && !hex(r.address, 40)) || (r.deployTx !== undefined && !hex(r.deployTx, 64))
  ) throw new Error('Not an agent backup');
  return r;
}

export async function deployAgent(signer: Signer, record: AgentRecord): Promise<string> {
  const factory = new ContractFactory(ABI, BYTECODE, signer);
  const contract = await factory.deploy(
    '0x' + bytesToHex(keccak_256(keysOf(record).publicKey)), BigInt(record.limit), record.recipient,
    // An agent keeps its single recipient: no period cap and no guardian.
    0n, 0n, ZeroHash, 0n,
    { value: BigInt(record.funding) },
  );
  return contract.deploymentTransaction()!.hash;
}

/** Waits for a transaction and returns the new contract address, if it created one. Throws if it reverted. */
export async function confirm(provider: Provider, hash: string): Promise<string | null> {
  const receipt = await provider.waitForTransaction(hash, 1, 180_000);
  if (!receipt || receipt.status !== 1) throw new Error('Transaction failed');
  return receipt.contractAddress;
}

export async function readAgent(provider: Provider, record: AgentRecord) {
  const account = new Contract(record.address!, ABI, provider);
  const [balance, nonce, limit, keyHash] = await Promise.all([
    provider.getBalance(record.address!),
    account.getFunction('nonce')() as Promise<bigint>,
    account.getFunction('limit')() as Promise<bigint>,
    account.getFunction('publicKeyHash')() as Promise<string>,
  ]);
  return { balance, nonce, limit, keyMatches: keyHash === '0x' + bytesToHex(keccak_256(keysOf(record).publicKey)) };
}

/** The agent signs a transfer of `amount` wei to its allowed recipient. */
export async function signTransfer(provider: Provider, record: AgentRecord, amount: bigint): Promise<SignedAction> {
  const [{ nonce }, block] = await Promise.all([readAgent(provider, record), provider.getBlock('latest')]);
  const { publicKey, secretKey } = keysOf(record);
  return signAction(
    {
      id: record.address!, name: record.name, chain: 'bnb', publicKey, secretKey, account: record.address!,
      limit: BigInt(record.limit), allowedRecipient: record.recipient, nonce: Number(nonce),
    },
    // Chain time, so a wrong clock on this device cannot expire the signature.
    { recipient: record.recipient, amount, now: block!.timestamp, ttlSeconds: 900 },
  );
}

const executeArgs = (record: AgentRecord, { action, signature }: SignedAction) =>
  [keysOf(record).publicKey, signature, action.recipient, action.amount, '0x', action.deadline] as const;

/** Relays a signed action; the signer pays the gas. */
export async function sendTransfer(signer: Signer, record: AgentRecord, signed: SignedAction): Promise<string> {
  const account = new Contract(record.address!, ABI, signer);
  const tx = await account.getFunction('execute')(...executeArgs(record, signed));
  return tx.hash as string;
}

/** Simulates a call without sending it. Returns the contract's error name, or null if it would succeed. */
export async function simulate(provider: Provider, record: AgentRecord, signed: SignedAction): Promise<string | null> {
  const account = new Contract(record.address!, ABI, provider);
  try {
    await account.getFunction('execute').staticCall(...executeArgs(record, signed));
    return null;
  } catch (error) {
    const data = (error as { data?: string }).data;
    const parsed = data ? account.interface.parseError(data) : null;
    if (parsed) return parsed.name;
    throw error;
  }
}
