// Lets anyone holding the link check a payment's post-quantum signatures in their own browser.
import { useState } from 'react';
import { Check, ShieldCheck, X } from 'lucide-react';
import type { MuaApproval, MuaCircle, MuaPayment } from '@workspace/api-client-react';
import { fromBase64 } from '@workspace/hub-protocol';
import { keyHash } from '@workspace/hub-protocol/circle';
import { useLang } from '@/lib/i18n';

/** A short code for a public key: the start of the hash the vault contract stores for that member. */
export const fingerprint = (publicKey: string) =>
  keyHash(fromBase64(publicKey)).slice(2, 18).toUpperCase().replace(/(.{4})(?!$)/g, '$1 ');

export function PqCheck({ circle, payment, verify }: {
  circle: MuaCircle;
  payment: MuaPayment;
  /** Verifies one signature over this payment's digest. */
  verify: (publicKey: Uint8Array, signature: Uint8Array, approval: MuaApproval) => boolean;
}) {
  const { t, num } = useLang();
  const [open, setOpen] = useState(false);

  const results = open ? payment.approvals.map((a) => {
    const member = circle.members[a.position]!;
    // A signature from before a key was replaced is checked with the key that made it.
    const signer = a.publicKey ?? member.publicKey;
    const key = fromBase64(signer);
    const signature = fromBase64(a.signature);
    const valid = verify(key, signature, a);
    const tampered = signature.slice();
    tampered[0] = tampered[0]! ^ 1;
    return { position: a.position, name: member.name, code: fingerprint(signer), previous: signer !== member.publicKey, bytes: signature.length, valid, rejected: !verify(key, tampered, a) };
  }) : [];

  return (
    <div className="mt-3">
      <button type="button" className="link flex min-h-11 items-center gap-2" aria-expanded={open} onClick={() => setOpen((v) => !v)} data-testid="button-mua-verify">
        <ShieldCheck className="size-4" aria-hidden="true" />
        {open ? t('Hide the signature check', 'İmza kontrolünü gizle', '隐藏签名验证') : t('Verify the post-quantum signatures', 'Post-quantum imzaları doğrula', '验证后量子签名')}
      </button>
      {open && (
        <ul className="border-t border-ink/40" data-testid="list-mua-verify">
          {results.map((r) => (
            <li key={r.position} className="border-b border-ink/40 py-2 text-sm">
              <p className="flex items-center gap-2 font-bold">
                {r.valid ? <Check className="size-4 text-teal" aria-hidden="true" /> : <X className="size-4 text-madder" aria-hidden="true" />}
                <span className="break-all">{r.name}: {r.valid ? t('valid ML-DSA-65 signature', 'geçerli ML-DSA-65 imzası', '有效的 ML-DSA-65 签名') : t('INVALID signature', 'GEÇERSİZ imza', '签名无效')}</span>
              </p>
              <p className="mono mt-1 text-xs">{t('Key', 'Anahtar', '密钥')} {r.code} · {num(r.bytes)} {t('bytes', 'bayt', '字节')}{r.previous && ` · ${t('earlier key', 'önceki anahtar', '较早的密钥')}`}</p>
              {r.valid && r.rejected && <p className="mt-1 text-muted-foreground">{t('Tested: with one bit changed, it is rejected.', 'Denendi: tek biti değişince reddediliyor.', '已测试：更改一位后，签名会被拒绝。')}</p>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
