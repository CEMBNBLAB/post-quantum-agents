// Treasury agent: pays listed recipients within its caps, and sends anything bigger to Mua for M-of-N approval.
import { useState } from 'react';
import { formatEther } from 'ethers';
import { Link } from 'wouter';
import { ArrowUpRight, Plus, X } from 'lucide-react';
import { reader, retryStale, type Studio } from '@/components/studio/shared';
import { useLang } from '@/lib/i18n';
import { TESTNET, confirm } from '@/lib/onchain/account';
import { agentKeyHash, paymentViolation, readSession, relayAgentPayment, signAgentPayment, simulatePayment, type Session, type SessionAgent } from '@/lib/onchain/session';
import { submit } from '@/lib/safe-relay';
import { bnb, short, toWei, useExplain } from '@/lib/safe-ui';

interface Row { id: number; to: string; amount: string; result?: { kind: 'sent'; hash: string } | { kind: 'mua' } | { kind: 'failed'; reason: string } }

export function TreasuryPanel({ studio, agent, session, reload }: { studio: Studio; agent: SessionAgent; session: Session; reload: () => Promise<void> }) {
  const { t } = useLang();
  const explain = useExplain();
  const { record, state, mode, busy, run } = studio;
  const account = record.address!;
  const [rows, setRows] = useState<Row[]>(() => [
    { id: 1, to: agent.targets[0], amount: '0.0001' },
    { id: 2, to: agent.targets[agent.targets.length - 1], amount: '0.0001' },
    { id: 3, to: agent.targets[0], amount: formatEther(session.perTx * 3n) },
  ]);
  const change = (id: number, patch: Partial<Row>) => setRows((list) => list.map((r) => (r.id === id ? { ...r, ...patch, result: undefined } : r)));

  const pay = () => run(async () => {
    const keyHash = agentKeyHash(agent.seed);
    for (const row of rows.slice(0, 10)) {
      if (row.result?.kind === 'sent') continue;
      const value = toWei(row.amount);
      const mark = (result: Row['result']) => setRows((list) => list.map((r) => (r.id === row.id ? { ...r, result } : r)));
      if (!value) {
        mark({ kind: 'failed', reason: t('Enter an amount above zero.', 'Sıfırdan büyük bir tutar gir.', '请输入大于零的金额。') });
        continue;
      }
      const fresh = await readSession(reader, account, keyHash);
      // Above any cap: the agent does not even sign it.
      if (value > fresh.perTx || value > state.limit || fresh.spent + value > fresh.daily) {
        mark({ kind: 'mua' });
        continue;
      }
      try {
        let refused: string | null = null;
        const hash = await retryStale(async () => {
          const [now, block] = [await readSession(reader, account, keyHash), await reader.getBlock('latest')];
          const signed = signAgentPayment(account, agent.seed, now.nonce, block!.timestamp, row.to, value);
          // Asked first, so that pressing the button cannot earn a strike by accident.
          refused = await simulatePayment(reader, account, signed, state.version);
          if (refused) return null;
          return submit(mode, { account, action: 'agent', target: row.to, value: value.toString() }, signed, (s) => relayAgentPayment(s, account, signed, state.version));
        });
        if (!hash) {
          mark({ kind: 'failed', reason: t(`The contract would refuse it (${refused}). Nothing was sent.`, `Sözleşme reddederdi (${refused}). Hiçbir şey gönderilmedi.`, `合约会拒绝此操作（${refused}）。未发送任何内容。`) });
          continue;
        }
        await confirm(reader, hash);
        const violation = await paymentViolation(reader, account, hash, keyHash, { target: row.to, value });
        mark(violation
          ? { kind: 'failed', reason: t(`Not paid: recorded as a strike (${violation}).`, `Ödenmedi: ihlal olarak kaydedildi (${violation}).`, `未付款：已记录一次违规记次（${violation}）。`) }
          : { kind: 'sent', hash });
      } catch (e) {
        mark({ kind: 'failed', reason: explain(e) });
      }
      await reload();
    }
    await studio.refresh();
  });

  return (
    <section data-testid="section-payouts">
      <h4 className="font-bold">{t('Routine payouts', 'Rutin ödemeler', '常规付款')}</h4>
      <p className="text-sm text-muted-foreground">{t('The agent signs and sends everything within its caps, one after another, while this page is open. A bot with the key bundle can do the same on its own.', 'Ajan, sınırları içindeki her ödemeyi bu sayfa açıkken sırayla imzalayıp gönderir. Anahtar paketine sahip bir bot bunu kendi başına da yapabilir.', '只要此页面保持打开，代理就会逐笔签署并发送所有限额内的付款。持有密钥包的机器人也可以独立完成相同操作。')}</p>
      <ul className="mt-2 space-y-2">
        {rows.map((row, i) => (
          <li key={row.id} className="border-b border-ink/30 pb-2" data-testid={`row-payout-${i}`}>
            <div className="flex flex-wrap items-center gap-2">
              <select className="field mono !w-auto !text-sm" aria-label={t('Recipient', 'Alıcı', '收款人')} value={row.to} onChange={(e) => change(row.id, { to: e.target.value })}>
                {agent.targets.map((a) => <option key={a} value={a}>{short(a)}</option>)}
              </select>
              <input className="field mono !w-36" inputMode="decimal" aria-label={t('Amount (tBNB)', 'Tutar (tBNB)', '金额（tBNB）')} value={row.amount} onChange={(e) => change(row.id, { amount: e.target.value })} data-testid={`input-payout-${i}`} />
              <span className="text-sm">tBNB</span>
              <button type="button" className="grid size-11 place-items-center" aria-label={t('Remove payout', 'Ödemeyi sil', '移除付款')} onClick={() => setRows((list) => list.filter((r) => r.id !== row.id))}><X className="size-4" /></button>
              {row.result?.kind === 'sent' && <a className="link mono inline-flex items-center gap-1 text-sm" href={`${TESTNET.explorer}/tx/${row.result.hash}`} target="_blank" rel="noopener noreferrer" data-testid={`status-payout-${i}`}>{t('Paid', 'Ödendi', '已支付')} {short(row.result.hash)}<ArrowUpRight className="size-4" /></a>}
              {row.result?.kind === 'failed' && <span role="alert" className="bg-madder px-2 py-1 text-sm font-semibold text-paper" data-testid={`status-payout-${i}`}>{row.result.reason}</span>}
            </div>
            {row.result?.kind === 'mua' && (
              <p role="status" className="mt-2 bg-saffron p-3 text-sm font-semibold" data-testid={`status-payout-${i}`}>
                {t(`Above the agent’s cap: needs Mua M-of-N approval. Not signed, not sent. Propose ${row.amount} tBNB to ${row.to} in your shared vault.`, `Ajanın sınırının üstünde: Mua M-of-N onayı gerekiyor. İmzalanmadı, gönderilmedi. Ortak kasanda ${row.to} adresine ${row.amount} tBNB öner.`, `超过代理限额：需要 Mua M-of-N 批准。未签名，未发送。在你的共享金库中，提议向 ${row.to} 支付 ${row.amount} tBNB。`)}{' '}
                <Link href="/mua" className="link">{t('Open Mua', 'Mua’yı aç', '打开 Mua')}</Link>
              </p>
            )}
          </li>
        ))}
      </ul>
      <div className="mt-3 flex flex-wrap gap-3">
        <button type="button" className="btn btn-ink" disabled={busy || !rows.length} onClick={pay} data-testid="button-run-payouts">{t('Run payouts', 'Ödemeleri çalıştır', '执行付款')}</button>
        <button type="button" className="btn btn-line" disabled={rows.length >= 10} onClick={() => setRows((list) => [...list, { id: Date.now(), to: agent.targets[0], amount: '0.0001' }])}><Plus className="size-5" />{t('Add payout', 'Ödeme ekle', '添加付款')}</button>
      </div>
      <p className="mt-2 text-sm">{t('Per payment cap', 'İşlem sınırı', '单笔限额')}: <span className="mono">{bnb(session.perTx)}</span> · {t('wallet balance', 'cüzdan bakiyesi', '钱包余额')}: <span className="mono">{bnb(state.balance)}</span></p>
    </section>
  );
}
