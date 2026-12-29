import { useQuery } from '@tanstack/react-query';
import { Lock, LockOpen } from 'lucide-react';
import type { MuaPayment } from '@workspace/api-client-react';
import { useLang } from '@/lib/i18n';
import { isSealed, openNote } from '@/lib/notes';

export const noteContext = (vault: string, p: { nonce: number; to: string; ref?: number | null }) => `${vault}|${p.nonce}|${p.to}|${p.ref ?? ''}`;

/** A payment's note. Sealed ones open only with a member's key. */
export function Note({ payment, vault, seed, position }: { payment: MuaPayment; vault: string; seed: string | null; position: number | undefined }) {
  const { t } = useLang();
  const sealed = isSealed(payment.note);
  const query = useQuery({
    queryKey: ['mua-note', payment.id, seed, position],
    queryFn: () => openNote(payment.note, seed!, position!, noteContext(vault, payment)),
    enabled: sealed && !!seed && position !== undefined,
    staleTime: Infinity,
    retry: false,
  });
  if (!payment.note) return null;
  if (!sealed) return <p className="mt-1 break-words">{payment.note}</p>;
  const open = position !== undefined && query.data !== undefined;
  return (
    <p className="mt-1 flex items-start gap-2 break-words" data-testid="text-mua-note">
      {open ? <LockOpen className="mt-1 size-4 shrink-0" aria-hidden="true" /> : <Lock className="mt-1 size-4 shrink-0" aria-hidden="true" />}
      <span>{open ? query.data : t('Encrypted note (members only)', 'Şifreli not (yalnızca üyeler)', '加密笔记（仅成员可见）')}</span>
    </p>
  );
}
