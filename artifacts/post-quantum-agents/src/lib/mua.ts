// This browser's Mua keys (encrypted, see keystore-core) and the circles it has opened.
import { bytesToHex, randomBytes } from '@noble/hashes/utils.js';
import { keystore } from '@/lib/keys';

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
const seedAt = (name: string) => {
  const seed = keystore.get(name);
  return isSeed(seed) ? seed : null;
};
const newSeed = () => bytesToHex(randomBytes(32));

// Seeds live in the encrypted keystore; all of these return null while it is locked.
// A replaced key belongs to one circle, so it is kept beside the browser's usual key.
export const storedSeed = (circleId?: string) => (circleId ? seedAt(`mua:${circleId}`) : null) ?? seedAt('mua');
export const nextSeed = (circleId: string) => seedAt(`mua-next:${circleId}`);

/** Returns this browser's key, creating it on first use. The keystore must be unlocked. */
export async function ensureSeed(circleId?: string): Promise<string> {
  const existing = storedSeed(circleId);
  if (existing) return existing;
  const seed = newSeed();
  await keystore.set('mua', seed);
  return seed;
}

/** The key waiting to replace this circle's one. Asking twice gives the same key. */
export async function createNextSeed(circleId: string): Promise<string> {
  const seed = nextSeed(circleId) ?? newSeed();
  await keystore.set(`mua-next:${circleId}`, seed);
  return seed;
}

/** Call once the vault holds the waiting key. */
export async function adoptNextSeed(circleId: string): Promise<void> {
  const seed = nextSeed(circleId);
  if (!seed) return;
  await keystore.set(`mua:${circleId}`, seed);
  await keystore.set(`mua-next:${circleId}`, null);
}

/** Restores a plaintext key file from an earlier version, for this circle. Throws if it is not one. */
export async function restoreKey(json: string, circleId: string): Promise<void> {
  const { muaSeed } = JSON.parse(json) as { muaSeed?: unknown };
  if (!isSeed(muaSeed)) throw new Error('Not a Mua key');
  await keystore.set(`mua:${circleId}`, muaSeed);
  if (!seedAt('mua')) await keystore.set('mua', muaSeed);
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
