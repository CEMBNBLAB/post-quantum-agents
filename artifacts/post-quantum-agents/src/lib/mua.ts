// This browser's Mua key and the circles it has opened. The key is unencrypted: testnet money only.
import { bytesToHex, randomBytes } from '@noble/hashes/utils.js';

const SEED = 'pqa-mua-seed';
const CIRCLES = 'pqa-mua-circles';
const NAME = 'pqa-mua-name';

const read = (key: string) => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};

const isSeed = (x: unknown): x is string => typeof x === 'string' && /^[0-9a-f]{64}$/.test(x);

export const storedSeed = () => {
  const seed = read(SEED);
  return isSeed(seed) ? seed : null;
};

/** Returns this browser's key, creating it on first use. Throws if storage is blocked. */
export function ensureSeed(): string {
  const existing = storedSeed();
  if (existing) return existing;
  const seed = bytesToHex(randomBytes(32));
  localStorage.setItem(SEED, seed);
  return seed;
}

export function downloadKey(): void {
  const seed = storedSeed();
  if (!seed) return;
  const url = URL.createObjectURL(new Blob([JSON.stringify({ v: 1, muaSeed: seed })], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'mua-key.json';
  link.click();
  URL.revokeObjectURL(url);
}

/** Throws if the text is not a Mua key backup. */
export function restoreKey(json: string): string {
  const { muaSeed } = JSON.parse(json) as { muaSeed?: unknown };
  if (!isSeed(muaSeed)) throw new Error('Not a Mua key');
  localStorage.setItem(SEED, muaSeed);
  return muaSeed;
}

export const storedName = () => read(NAME) ?? '';

export function myCircles(): { id: string; name: string }[] {
  try {
    const list = JSON.parse(read(CIRCLES) ?? '[]') as { id: string; name: string }[];
    return Array.isArray(list) ? list.filter((c) => typeof c?.id === 'string' && typeof c.name === 'string') : [];
  } catch {
    return [];
  }
}

export function remember(circle: { id: string; name: string }, memberName?: string): void {
  try {
    const rest = myCircles().filter((c) => c.id !== circle.id);
    localStorage.setItem(CIRCLES, JSON.stringify([{ id: circle.id, name: circle.name }, ...rest].slice(0, 10)));
    if (memberName) localStorage.setItem(NAME, memberName);
  } catch {
    // Only a convenience list; the invite link still works.
  }
}
