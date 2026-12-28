// Finding and naming wallets. Everything a page script announces is untrusted. No app imports: tested under Node.
import { getAddress, isAddress } from 'ethers';

export const PQ_RDNS = 'fun.pqagents.wallet';
const MAX_ICON = 100_000;
const MAX_WALLETS = 30;

export interface Eip1193 {
  request(args: { method: string; params?: unknown[] | object }): Promise<any>;
  on?(event: string, listener: (value: any) => void): unknown;
  removeListener?(event: string, listener: (value: any) => void): unknown;
}

export interface FoundWallet {
  /** Stable across reloads; what is remembered after an explicit connect. */
  id: string;
  uuid: string;
  rdns: string;
  name: string;
  icon: string | null;
  provider: Eip1193;
  pq: boolean;
  /** Found on `window`, not announced through EIP-6963. */
  fallback: boolean;
}

/** A checksummed address, or null for anything else. */
export function validAddress(value: unknown): string | null {
  return typeof value === 'string' && /^0x[0-9a-fA-F]{40}$/.test(value) && isAddress(value) && !/^0x0{40}$/.test(value) ? getAddress(value) : null;
}
export const firstAccount = (accounts: unknown) => (Array.isArray(accounts) ? validAddress(accounts[0]) : null);
export const shortAddress = (address: string) => `${address.slice(0, 6)}…${address.slice(-4)}`;

/** Only inline PNG, SVG or WebP of a modest size; never a remote URL. Shown with <img>, which runs no script. */
export const safeIcon = (icon: unknown) =>
  typeof icon === 'string' && icon.length <= MAX_ICON && /^data:image\/(png|svg\+xml|webp)[;,]/i.test(icon) ? icon : null;
export const safeName = (name: unknown) => (typeof name === 'string' ? name.replace(/\p{C}/gu, '').trim().slice(0, 40) : '') || 'Wallet';

const isProvider = (p: unknown): p is Eip1193 => !!p && typeof (p as Eip1193).request === 'function';

/** Adds one EIP-6963 announcement. The first wallet to claim a uuid, rdns or provider keeps it. */
export function addAnnounced(list: FoundWallet[], detail: unknown): FoundWallet[] {
  const { info, provider } = (detail ?? {}) as { info?: Record<string, unknown>; provider?: unknown };
  const rdns = typeof info?.['rdns'] === 'string' ? info['rdns'] : '';
  const uuid = typeof info?.['uuid'] === 'string' ? info['uuid'] : '';
  if (!isProvider(provider) || !/^[a-zA-Z0-9.-]{1,100}$/.test(rdns)) return list;
  if (list.length >= MAX_WALLETS || list.some((w) => w.rdns === rdns || (uuid && w.uuid === uuid) || w.provider === provider)) return list;
  return [...list, { id: `eip6963:${rdns}`, uuid, rdns, name: safeName(info!['name']), icon: safeIcon(info!['icon']), provider, pq: rdns === PQ_RDNS, fallback: false }];
}

/** For wallets that do not announce themselves. */
export function fallbackWallets(win: { ethereum?: unknown; binancew3w?: { ethereum?: unknown } }): FoundWallet[] {
  const found: FoundWallet[] = [];
  const add = (id: string, name: string, provider: unknown) => {
    if (isProvider(provider) && !found.some((w) => w.provider === provider)) found.push({ id, uuid: id, rdns: id, name, icon: null, provider, pq: false, fallback: true });
  };
  add('injected', 'Browser wallet', win.ethereum);
  add('binance', 'Binance Wallet', win.binancew3w?.ethereum);
  return found;
}

/** The announced wallets, plus every `window` provider that is not the same object as one of them. */
export const withFallbacks = (announced: FoundWallet[], fallbacks: FoundWallet[]) =>
  [...announced, ...fallbacks.filter((f) => !announced.some((a) => a.provider === f.provider))];

/** PQ Safe first, the rest by name. */
export const ordered = (list: FoundWallet[]) => [...list].sort((a, b) => Number(b.pq) - Number(a.pq) || a.name.localeCompare(b.name));
