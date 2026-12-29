import { Link } from 'wouter';
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';
import { hexToBytes, bytesToHex, randomBytes } from '@noble/hashes/utils.js';
import { toBase64 } from '@workspace/hub-protocol';
import { useLang } from '@/lib/i18n';
import { keystore } from '@/lib/keys';
import { handToVerify } from '@/lib/verify-handoff';

/** The visitor's launchpad key, kept in the encrypted keystore. The keystore must be unlocked. */
export async function launchKeys() {
  let seed = keystore.get('launchpad');
  if (!seed) {
    seed = bytesToHex(randomBytes(32));
    await keystore.set('launchpad', seed);
  }
  return ml_dsa65.keygen(hexToBytes(seed));
}

export interface Signed { publicKey: Uint8Array; digest: string; signature: Uint8Array }

export function VerifyLink({ signed }: { signed: Signed }) {
  const { t } = useLang();
  return (
    <Link href="/verify" className="btn btn-line" data-testid="link-launch-verify"
      onClick={() => handToVerify({ publicKey: toBase64(signed.publicKey), digest: signed.digest, signature: toBase64(signed.signature) })}>
      {t('Verify this signature on /verify', 'Bu imzayı /verify’da doğrula', '在 /verify 验证此签名')}
    </Link>
  );
}
