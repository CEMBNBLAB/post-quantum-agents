// Takes a signature the wallet just made to /verify, without putting 7 KB in the address bar.
export interface Handoff { publicKey: string; digest: string; signature: string }
const KEY = 'pqa-verify';

export function handToVerify(h: Handoff) {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(h));
  } catch {
    // Storage blocked: /verify just opens empty.
  }
}

/** Reads a signed bundle: from the wallet on this site, or pasted from the extension. */
export function parseBundle(json: string | null): Handoff | null {
  try {
    const b = JSON.parse(json ?? '') as Partial<Handoff>;
    return [b.publicKey, b.digest, b.signature].every((x) => typeof x === 'string') ? (b as Handoff) : null;
  } catch {
    return null;
  }
}

export const takeHandoff = () => {
  try {
    return parseBundle(sessionStorage.getItem(KEY));
  } catch {
    return null;
  }
};
