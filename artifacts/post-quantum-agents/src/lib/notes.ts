// Payment notes that only circle members can read: AES-256-GCM, with the note key wrapped
// for each member by ML-KEM-768 (FIPS 203). The server stores only the sealed text.
import { ml_kem768 } from '@noble/post-quantum/ml-kem.js';
import { keccak_256 } from '@noble/hashes/sha3.js';
import { concatBytes, hexToBytes, utf8ToBytes } from '@noble/hashes/utils.js';
import { fromBase64, toBase64 } from '@workspace/hub-protocol';
import { signKemKey, verifyKemKey } from '@workspace/hub-protocol/circle';
import { memberKeys } from '@/lib/onchain/circle';

const PREFIX = 'enc1:';

const noteKeys = (seed: string) => ml_kem768.keygen(concatBytes(
  keccak_256(concatBytes(utf8ToBytes('PQA_MUA_NOTE_KEY_1'), hexToBytes(seed))),
  keccak_256(concatBytes(utf8ToBytes('PQA_MUA_NOTE_KEY_2'), hexToBytes(seed))),
));

/** What a member publishes so others can write notes to them. */
export function kemFields(seed: string) {
  const { publicKey } = noteKeys(seed);
  return { kemKey: toBase64(publicKey), kemSignature: toBase64(signKemKey(memberKeys(seed).secretKey, publicKey)) };
}

interface Recipient { position: number; publicKey: string; kemKey: string | null; kemSignature: string | null }

/** True only if every member has a note key signed by their own signing key. */
export const canSeal = (members: Recipient[]) => members.length > 0 && members.every((m) =>
  !!m.kemKey && !!m.kemSignature && verifyKemKey(fromBase64(m.publicKey), fromBase64(m.kemSignature), fromBase64(m.kemKey)));

export const isSealed = (note: string) => note.startsWith(PREFIX);

const bytes = (b: Uint8Array) => b as Uint8Array<ArrayBuffer>;

async function aes(key: Uint8Array, mode: 'encrypt' | 'decrypt', iv: Uint8Array, data: Uint8Array, context: string) {
  const cryptoKey = await crypto.subtle.importKey('raw', bytes(key), 'AES-GCM', false, [mode]);
  const params = { name: 'AES-GCM', iv: bytes(iv), additionalData: bytes(utf8ToBytes(context.toLowerCase())) };
  return new Uint8Array(await crypto.subtle[mode](params, cryptoKey, bytes(data)));
}

const wrapKey = (shared: Uint8Array) => keccak_256(concatBytes(utf8ToBytes('PQA_MUA_NOTE_V1'), shared));
const random = (n: number) => crypto.getRandomValues(new Uint8Array(n));

/** `context` ties the note to one payment, so it cannot be moved to another. */
export async function sealNote(note: string, members: Recipient[], context: string): Promise<string> {
  const noteKey = random(32);
  const iv = random(12);
  const keys = await Promise.all(members.map(async (m) => {
    const { cipherText, sharedSecret } = ml_kem768.encapsulate(fromBase64(m.kemKey!));
    const keyIv = random(12);
    return { p: m.position, ct: toBase64(cipherText), iv: toBase64(keyIv), key: toBase64(await aes(wrapKey(sharedSecret), 'encrypt', keyIv, noteKey, context)) };
  }));
  return PREFIX + JSON.stringify({ iv: toBase64(iv), data: toBase64(await aes(noteKey, 'encrypt', iv, utf8ToBytes(note), context)), keys });
}

/** Throws if this key was not one of the recipients or the note was altered. */
export async function openNote(sealed: string, seed: string, position: number, context: string): Promise<string> {
  const body = JSON.parse(sealed.slice(PREFIX.length)) as { iv: string; data: string; keys: { p: number; ct: string; iv: string; key: string }[] };
  const mine = body.keys.find((k) => k.p === position);
  if (!mine) throw new Error('Not a recipient');
  const shared = ml_kem768.decapsulate(fromBase64(mine.ct), noteKeys(seed).secretKey);
  const noteKey = await aes(wrapKey(shared), 'decrypt', fromBase64(mine.iv), fromBase64(mine.key), context);
  return new TextDecoder().decode(await aes(noteKey, 'decrypt', fromBase64(body.iv), fromBase64(body.data), context));
}
