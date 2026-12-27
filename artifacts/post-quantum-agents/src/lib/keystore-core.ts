// Every private key this browser holds, in one passphrase-encrypted record (PBKDF2-SHA-256, 600,000
// iterations, AES-256-GCM: the same scheme as the Hub wallet). No app imports, so it runs under Node too.

export const MIN_PASSPHRASE = 10;
export const ITERATIONS = 600_000;
export const STORE_KEY = 'pqa-keystore';

export interface SealedStore { v: 1; kind: 'pqa-keystore'; salt: string; iv: string; data: string }
export type Secrets = Record<string, string>;
export type KeystoreStatus = 'none' | 'locked' | 'unlocked';
export interface StorageLike {
  readonly length: number;
  key(index: number): string | null;
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/** Where earlier versions kept keys in the clear, and the name each gets in the keystore. */
const legacyName = (key: string): string | null => {
  if (key === 'pqa-mua-seed') return 'mua';
  if (key.startsWith('pqa-mua-seed-')) return `mua:${key.slice('pqa-mua-seed-'.length)}`;
  if (key.startsWith('pqa-mua-next-')) return `mua-next:${key.slice('pqa-mua-next-'.length)}`;
  if (key === 'pqa-bsc-agent') return 'agent';
  return null;
};

const toBase64 = (bytes: Uint8Array) => btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join(''));
const fromBase64 = (text: string) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

export function parseSealed(json: string): SealedStore {
  const s = JSON.parse(json) as SealedStore;
  if (s?.v !== 1 || s.kind !== 'pqa-keystore' || ![s.salt, s.iv, s.data].every((x) => typeof x === 'string')) throw new Error('NOT_A_BACKUP');
  return s;
}

async function derive(passphrase: string, salt: Uint8Array<ArrayBuffer>, iterations: number) {
  const material = await crypto.subtle.importKey('raw', new TextEncoder().encode(passphrase), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, material, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

async function decrypt(key: CryptoKey, sealed: SealedStore): Promise<Secrets> {
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromBase64(sealed.iv) }, key, fromBase64(sealed.data));
  const secrets = JSON.parse(new TextDecoder().decode(plain)) as Secrets;
  if (!secrets || typeof secrets !== 'object' || Object.values(secrets).some((v) => typeof v !== 'string')) throw new Error('NOT_A_BACKUP');
  return secrets;
}

export class Keystore {
  private key: CryptoKey | null = null;
  private salt = '';
  private secrets: Secrets = {};
  private listeners = new Set<() => void>();
  private queue: Promise<unknown> = Promise.resolve();
  /** Changes whenever the status or a secret does, for React to watch. */
  version = 0;

  private storage: StorageLike;
  private iterations: number;

  constructor(storage: StorageLike, iterations = ITERATIONS) {
    this.storage = storage;
    this.iterations = iterations;
  }

  private sealed(): SealedStore | null {
    try {
      const json = this.storage.getItem(STORE_KEY);
      return json ? parseSealed(json) : null;
    } catch {
      return null;
    }
  }

  status(): KeystoreStatus {
    if (this.key) return 'unlocked';
    return this.sealed() ? 'locked' : 'none';
  }

  /** Unencrypted keys left by an earlier version of the site. */
  private legacy(): [string, string][] {
    const found: [string, string][] = [];
    try {
      for (let i = 0; i < this.storage.length; i++) {
        const key = this.storage.key(i)!;
        if (legacyName(key)) found.push([key, legacyName(key)!]);
      }
    } catch {
      // Storage blocked: nothing to move.
    }
    return found;
  }

  hasLegacy = () => this.legacy().length > 0;

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  private changed() {
    this.version++;
    this.listeners.forEach((l) => l());
  }

  private async write(key: CryptoKey, salt: string, secrets: Secrets) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(JSON.stringify(secrets)));
    const sealed: SealedStore = { v: 1, kind: 'pqa-keystore', salt, iv: toBase64(iv), data: toBase64(new Uint8Array(data)) };
    this.storage.setItem(STORE_KEY, JSON.stringify(sealed));
  }

  async create(passphrase: string): Promise<void> {
    if (this.sealed()) throw new Error('EXISTS');
    if (passphrase.length < MIN_PASSPHRASE) throw new Error('SHORT');
    const salt = crypto.getRandomValues(new Uint8Array(16));
    this.key = await derive(passphrase, salt, this.iterations);
    this.salt = toBase64(salt);
    this.secrets = {};
    await this.write(this.key, this.salt, this.secrets);
    await this.migrate();
    this.changed();
  }

  /** Throws if the passphrase is wrong. */
  async unlock(passphrase: string): Promise<void> {
    const sealed = this.sealed();
    if (!sealed) throw new Error('NO_KEYSTORE');
    const key = await derive(passphrase, fromBase64(sealed.salt), this.iterations);
    this.secrets = await decrypt(key, sealed);
    this.key = key;
    this.salt = sealed.salt;
    await this.migrate();
    this.changed();
  }

  lock() {
    this.key = null;
    this.secrets = {};
    this.changed();
  }

  /** Moves plaintext keys inside. Each is removed only after the encrypted copy is stored. */
  private async migrate() {
    const found = this.legacy();
    if (!found.length || !this.key) return;
    for (const [storageKey, name] of found) {
      const value = this.storage.getItem(storageKey);
      if (value === null) continue;
      // Never overwrite a key: a different one under the same name is kept beside it.
      const target = this.secrets[name] === undefined || this.secrets[name] === value ? name : `${storageKey}:${Date.now()}`;
      this.secrets[target] = value;
    }
    await this.write(this.key, this.salt, this.secrets);
    for (const [storageKey] of found) this.storage.removeItem(storageKey);
  }

  get(name: string): string | null {
    return this.key ? this.secrets[name] ?? null : null;
  }

  /** Stores (or with null removes) a secret. Re-reads first, so another tab's keys are not lost. */
  set(name: string, value: string | null): Promise<void> {
    const work = this.queue.then(async () => {
      const sealed = this.sealed();
      if (!this.key || !sealed || sealed.salt !== this.salt) {
        this.lock();
        throw new Error('LOCKED');
      }
      const secrets = await decrypt(this.key, sealed);
      if (value === null) delete secrets[name];
      else secrets[name] = value;
      await this.write(this.key, this.salt, secrets);
      this.secrets = secrets;
      this.changed();
    });
    this.queue = work.catch(() => {});
    return work;
  }

  /** The encrypted record itself: the backup file is as protected as the browser copy. */
  export(): string {
    const sealed = this.sealed();
    if (!sealed) throw new Error('NO_KEYSTORE');
    return JSON.stringify(sealed);
  }

  /**
   * Opens a backup with its passphrase and takes in its keys. In an empty browser it becomes the keystore.
   * Otherwise the keystore must be unlocked; a key that differs from one already here is kept under the
   * backup's value only if `replace` is true. Returns the names that differ and were not replaced.
   */
  async import(json: string, passphrase: string, replace = false): Promise<string[]> {
    const file = parseSealed(json);
    const fileKey = await derive(passphrase, fromBase64(file.salt), this.iterations);
    const incoming = await decrypt(fileKey, file);
    if (!this.sealed()) {
      this.storage.setItem(STORE_KEY, JSON.stringify(file));
      await this.unlock(passphrase);
      return [];
    }
    if (!this.key) throw new Error('LOCKED');
    const kept: string[] = [];
    for (const [name, value] of Object.entries(incoming)) {
      const mine = this.get(name);
      if (mine !== null && mine !== value && !replace) kept.push(name);
      else await this.set(name, value);
    }
    return kept;
  }
}
