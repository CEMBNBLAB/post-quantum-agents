// The browser's side of the PQ Safe rewards registry.
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';
import { hexToBytes } from '@noble/hashes/utils.js';
import { toUtf8Bytes } from 'ethers';
import { toBase64 } from '@workspace/hub-protocol';

export class RegistryError extends Error {
  status: number;
  constructor(code: string, status: number) {
    super(code);
    this.status = status;
  }
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`/api/wallet-registry${path}`, init);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new RegistryError((body as { error?: string }).error ?? 'failed', res.status);
  return body as T;
}
const post = (body: unknown): RequestInit => ({ method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

export type Proof = { signature: string; publicKey?: string };
export const getNonce = (address: string, purpose: 'checkin' | 'admin') => call<{ nonce: string; message: string }>(`/nonce?address=${address}&purpose=${purpose}`);
export const checkin = (address: string, walletType: 'pq-extension' | 'pq-web', nonce: string, proof: Proof) =>
  call<{ adopterNumber: number; verified: boolean }>('/checkin', post({ address, walletType, nonce, ...proof }));
export const myStatus = (address: string) => call<{ registered: boolean; adopterNumber?: number; verified?: boolean }>(`/me?address=${address}`);
export const adminSession = (address: string, nonce: string, proof: Proof) => call<{ token: string; expiresAt: number }>('/admin/session', post({ address, nonce, ...proof }));

/** Signs the challenge text with a PQ Safe wallet seed. The seed stays in the browser. */
export function pqProof(seed: string, message: string): Proof {
  const keys = ml_dsa65.keygen(hexToBytes(seed.replace(/^0x/, '')));
  return { signature: toBase64(ml_dsa65.sign(toUtf8Bytes(message), keys.secretKey)), publicKey: toBase64(keys.publicKey) };
}

export interface AdopterRow {
  adopterNumber: number; address: string; walletType: string; verified: boolean; pqPubkeyHash: string | null;
  connectCount: number; firstSeenAt: string; lastSeenAt: string;
}
export interface AdminList { stats: { totalVerified: number; extension: number; web: number; activeLast7Days: number }; rows: AdopterRow[] }
const auth = (token: string): RequestInit => ({ headers: { authorization: `Bearer ${token}` } });
export const adminList = (token: string) => call<AdminList>('/list', auth(token));
export async function adminExport(token: string, query: string): Promise<{ blob: Blob; name: string }> {
  const res = await fetch(`/api/wallet-registry/export?${query}`, auth(token));
  if (!res.ok) throw new RegistryError(((await res.json().catch(() => ({}))) as { error?: string }).error ?? 'failed', res.status);
  return { blob: await res.blob(), name: /filename="([\w.-]+)"/.exec(res.headers.get('content-disposition') ?? '')?.[1] ?? 'pq-adopters.csv' };
}
