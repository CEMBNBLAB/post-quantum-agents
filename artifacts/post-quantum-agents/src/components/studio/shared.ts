// What the Studio's screens share: the wallet, how to send, and how to list an entry in the registry.
import { registerAgent } from '@workspace/api-client-react';
import { toBase64 } from '@workspace/hub-protocol';
import { signRegistration, type RegistryKind } from '@workspace/hub-protocol/registry';
import { confirm, testnetProvider } from '@/lib/onchain/account';
import { readSafe, relayAction, safeKeys, signSafeAction, type SafeRecord, type SafeState } from '@/lib/onchain/safe';
import { submit, type RelayMode } from '@/lib/safe-relay';

export const reader = testnetProvider();

export interface Studio {
  record: SafeRecord;
  state: SafeState;
  mode: RelayMode;
  busy: boolean;
  run: (work: () => Promise<void>) => Promise<void>;
  refresh: () => Promise<void>;
}

/** A public RPC node can lag a block behind, so a signature made from a stale number is tried once more. */
export async function retryStale<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (e) {
    if ((e as { data?: { error?: string } }).data?.error !== 'bad_signature') throw e;
    await new Promise((resolve) => setTimeout(resolve, 4000));
    return work();
  }
}

/** The owner signs a change to the wallet's own policy (adding or revoking an agent) and waits for it. */
export async function ownerCall(studio: Pick<Studio, 'record' | 'mode'>, data: string): Promise<string> {
  const { record, mode } = studio;
  const address = record.address!;
  const hash = await retryStale(async () => {
    const state = await readSafe(reader, address);
    if (!state.genuine) throw new Error('NOT_GENUINE');
    const signed = signSafeAction(record, state, address, 0n, data);
    return submit(mode, { account: address, action: 'execute', target: address, value: '0', data }, signed, (s) => relayAction(s, address, signed));
  });
  await confirm(reader, hash);
  return hash;
}

/** Lists a wallet or agent publicly, signed with the owner's ML-DSA-65 key. */
export async function listInRegistry(record: SafeRecord, agentKeyHash: string, kind: RegistryKind, name: string) {
  const { publicKey, secretKey } = safeKeys(record.seed);
  const block = await reader.getBlock('latest');
  const entry = { account: record.address!.toLowerCase(), agentKeyHash, kind, name: name.trim(), issuedAt: block!.timestamp };
  await registerAgent({ ...entry, publicKey: toBase64(publicKey), signature: toBase64(signRegistration(secretKey, entry)) });
}
