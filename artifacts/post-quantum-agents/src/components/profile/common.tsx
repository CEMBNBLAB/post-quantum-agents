// Sending one transaction with feedback, shared by the profile tabs.
import { useState } from 'react';
import { useNumbers, useProblem } from '@/components/curve/shared';
import { useLang } from '@/lib/i18n';
import { TESTNET, confirm, testnetProvider } from '@/lib/onchain/account';

export const reader = testnetProvider();

export function useTransactions(onDone: () => Promise<unknown>) {
  const problem = useProblem();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hashes, setHashes] = useState<string[]>([]);
  const send = async (work: () => Promise<string>) => {
    const hash = await work();
    setHashes((h) => [...h, hash]);
    await confirm(reader, hash);
  };
  const run = async (work: (send_: typeof send) => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    setHashes([]);
    try {
      await work(send);
    } catch (e) {
      setError(problem(e));
    } finally {
      await onDone();
      setBusy(false);
    }
  };
  return { busy, error, setError, hashes, run, one: (work: () => Promise<string>) => run((s) => s(work)) };
}

export function TransactionLog({ state }: { state: { busy: boolean; error: string | null; hashes: string[] } }) {
  const { t } = useLang();
  return (
    <div aria-live="polite" className="space-y-2">
      {state.busy && <p role="status" className="text-sm font-bold">{t('Waiting for your wallet and the chain…', 'Cüzdanın ve zincir bekleniyor…', '正在等待你的钱包和区块链…')}</p>}
      {state.error && <p role="alert" className="bg-madder p-3 text-sm font-semibold text-paper">{state.error}</p>}
      {state.hashes.map((h) => <p key={h} className="text-sm">{t('Transaction', 'İşlem', '交易')}: <a className="link mono" href={`${TESTNET.explorer}/tx/${h}`} target="_blank" rel="noopener noreferrer">{h.slice(0, 12)}…</a></p>)}
    </div>
  );
}

export function Amount({ wei }: { wei: bigint | null | undefined }) {
  const { bnb } = useNumbers();
  return <span className="mono font-bold">{wei === null || wei === undefined ? '—' : `${bnb(wei)} tBNB`}</span>;
}
