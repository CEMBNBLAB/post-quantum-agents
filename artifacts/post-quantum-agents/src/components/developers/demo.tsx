// A simulated wallet with real local ML-DSA-65 signatures. Nothing is sent to any chain or server.
import { useState } from 'react';
import { encodeSetMaxStrikes, generateMlDsa65KeyPair, publicKeyHash, signAgentContractCall, signAgentPayment, signAgentTokenPayment, signUnfreezeVault, verifyMlDsa65, type Hex, type PqKeyPair, type SignedWalletAction } from '@qpagents/sdk';
import {
  DEMO_POLICY, DEMO_START, DEMO_TOKEN_POLICY, DEMO_UNKNOWN, DEMO_USDT, DEMO_VAULT, DEMO_WALLET, ETH,
  demoDeposit, demoDepositData, demoPay, demoPayToken, demoSelfCall, demoUnfreeze, formatTbnb, parseTbnb, type DemoOutcome, type DemoReason, type DemoState,
} from '@/lib/agent-demo';
import { useLang } from '@/lib/i18n';
import { cn } from '@/lib/utils';

type Entry = { id: number; digest: Hex; verified: boolean; amount: string; unit: 'tBNB' | 'USDT' } & ({ outcome: DemoOutcome } | { outcome: { kind: 'unfrozen' } });

const checked = (action: SignedWalletAction, keys: PqKeyPair) =>
  verifyMlDsa65(keys.publicKey, action.digest, Uint8Array.from(atob(action.relayPayload.signature), (c) => c.charCodeAt(0)));
const newKeys = () => ({ owner: generateMlDsa65KeyPair(), agent: generateMlDsa65KeyPair() });

export function AgentPaymentDemo() {
  const { t } = useLang();
  const [keys, setKeys] = useState(newKeys);
  const [state, setState] = useState(DEMO_START);
  const [feed, setFeed] = useState<Entry[]>([]);
  const [amount, setAmount] = useState('0.08');
  const [recipient, setRecipient] = useState<string>(DEMO_POLICY.shop);
  const [error, setError] = useState<'amount' | 'address' | null>(null);
  const next = (feed[0]?.id ?? 0) + 1;

  function record(action: SignedWalletAction, signer: PqKeyPair, next_: DemoState, entry: Pick<Entry, 'amount' | 'unit' | 'outcome'>) {
    setState(next_);
    setFeed([{ id: next, digest: action.digest, verified: checked(action, signer), ...entry } as Entry, ...feed].slice(0, 12));
  }
  const agentContext = () => ({ account: DEMO_WALLET, keys: keys.agent, agentNonce: state.nonce });

  function pay(target: string, value: bigint) {
    const action = signAgentPayment({ ...agentContext(), target, value });
    const result = demoPay(state, target, value);
    record(action, keys.agent, result.state, { amount: formatTbnb(value), unit: 'tBNB', outcome: result.outcome });
  }

  function payToken(amount: bigint) {
    const action = signAgentTokenPayment({ ...agentContext(), token: DEMO_USDT, to: DEMO_POLICY.shop, amount });
    const result = demoPayToken(state, DEMO_POLICY.shop, amount);
    record(action, keys.agent, result.state, { amount: formatTbnb(amount), unit: 'USDT', outcome: result.outcome });
  }

  function deposit(amount: bigint) {
    const action = signAgentContractCall({ ...agentContext(), target: DEMO_VAULT, data: demoDepositData(amount), approvalAmount: amount });
    const result = demoDeposit(state, amount);
    record(action, keys.agent, result.state, { amount: formatTbnb(amount), unit: 'USDT', outcome: result.outcome });
  }

  /** A compromised agent trying to switch off the circuit breaker. */
  function selfCall() {
    const action = signAgentContractCall({ ...agentContext(), target: DEMO_WALLET, data: encodeSetMaxStrikes(0) });
    const result = demoSelfCall(state);
    record(action, keys.agent, result.state, { amount: '', unit: 'tBNB', outcome: result.outcome });
  }

  function unfreeze() {
    const action = signUnfreezeVault({ account: DEMO_WALLET, keys: keys.owner, recoveryNonce: state.recoveryNonce });
    record(action, keys.owner, demoUnfreeze(state), { amount: '', unit: 'tBNB', outcome: { kind: 'unfrozen' } });
  }

  function reset() {
    setKeys(newKeys());
    setState(DEMO_START);
    setFeed([]);
    setError(null);
  }

  function custom(event: React.FormEvent) {
    event.preventDefault();
    const value = parseTbnb(amount);
    if (value === null) return setError('amount');
    if (!/^0x[0-9a-fA-F]{40}$/.test(recipient.trim())) return setError('address');
    setError(null);
    pay(recipient.trim(), value);
  }

  const reason: Record<DemoReason, string> = {
    TARGET_NOT_ALLOWED: t('recipient not allowed', 'alıcı izinli değil', '收款地址不在允许范围内'),
    OVER_LIMIT: t('over the per-payment limit', 'işlem başı limitin üstünde', '超过单笔限额'),
    OVER_PERIOD_LIMIT: t('over the 24 hour cap', '24 saatlik tavanın üstünde', '超过 24 小时上限'),
    CALL_NOT_ALLOWED: t('that call is not on the list; an agent can never call the wallet itself', 'bu çağrı listede yok; ajan cüzdanın kendisini asla çağıramaz', '该调用不在允许列表中；代理永远不能调用钱包本身'),
  };
  const describe = (e: Entry): { title: string; body: string; tone: string } => {
    const o = e.outcome;
    if (o.kind === 'unfrozen') return { title: t('Vault unfrozen', 'Kasa dondurması kaldırıldı', '金库已解冻'), body: t('The owner key signed the unfreeze. Strikes are cleared.', 'Sahip anahtarı dondurmayı kaldırmayı imzaladı. İhlaller sıfırlandı.', '所有者密钥签署了解冻操作。违规记次已清零。'), tone: 'border-teal' };
    if (o.kind === 'paid') return { title: t(`Paid ${e.amount} ${e.unit}`, `${e.amount} ${e.unit} ödendi`, `已支付 ${e.amount} ${e.unit}`), body: t('Within the limits, to an allowed recipient.', 'Limitler içinde, izinli bir alıcıya.', '在限额内，且收款地址在允许范围内。'), tone: 'border-teal' };
    if (o.kind === 'deposited') return { title: t(`deposit() of ${e.amount} USDT`, `${e.amount} USDT için deposit()`, `调用 deposit() 存入 ${e.amount} USDT`), body: t('Approved exactly that amount, the contract took it, and the approval was set back to 0.', 'Tam bu tutar kadar izin verildi, sözleşme tutarı aldı ve izin tekrar 0 yapıldı.', '仅授权该金额，合约取走后，授权额度重置为 0。'), tone: 'border-teal' };
    if (o.kind === 'refused') return { title: t('Refused: vault is frozen', 'Reddedildi: kasa donduruldu', '已拒绝：金库处于冻结状态'), body: t('A frozen vault pays nothing until it is unfrozen.', 'Dondurulmuş kasa, dondurma kaldırılana kadar ödeme yapmaz.', '冻结的金库在解冻前不会支付任何款项。'), tone: 'border-madder' };
    return o.frozeNow
      ? { title: t('Alert: vault auto-frozen', 'Uyarı: kasa otomatik donduruldu', '警报：金库已自动冻结'), body: t(`Strike ${DEMO_POLICY.maxStrikes} of ${DEMO_POLICY.maxStrikes}: ${reason[o.reason]}. Nothing was paid.`, `${DEMO_POLICY.maxStrikes}/${DEMO_POLICY.maxStrikes}. ihlal: ${reason[o.reason]}. Hiçbir şey ödenmedi.`, `第 ${DEMO_POLICY.maxStrikes}/${DEMO_POLICY.maxStrikes} 次违规：${reason[o.reason]}。未支付任何款项。`), tone: 'border-madder bg-madder text-paper' }
      : { title: t('Policy violation', 'Kural ihlali', '策略违规'), body: t(`Strike 1 of ${DEMO_POLICY.maxStrikes}: ${reason[o.reason]}. Nothing was paid.`, `1/${DEMO_POLICY.maxStrikes}. ihlal: ${reason[o.reason]}. Hiçbir şey ödenmedi.`, `第 1/${DEMO_POLICY.maxStrikes} 次违规：${reason[o.reason]}。未支付任何款项。`), tone: 'border-madder' };
  };

  const button = 'min-h-11 border-2 border-ink px-3 py-2 text-left text-sm font-bold hover:bg-ink hover:text-paper';
  const stats: [string, string, string][] = [
    ['balance', t('Demo balance', 'Demo bakiyesi', '演示余额'), `${formatTbnb(state.balance)} tBNB`],
    ['spent', t('Spent / 24 h cap', 'Harcanan / 24 saat tavanı', '已用 / 24 小时上限'), `${formatTbnb(state.spent)} / ${formatTbnb(DEMO_POLICY.daily)}`],
    ['limit', t('Per payment', 'İşlem başı', '单笔限额'), `${formatTbnb(DEMO_POLICY.perPayment)} tBNB`],
    ['usdt', t('Test USDT balance', 'Test USDT bakiyesi', '测试 USDT 余额'), `${formatTbnb(state.usdt)} USDT`],
    ['usdt-spent', t('USDT used / 24 h cap', 'Harcanan USDT / 24 saat tavanı', 'USDT 已用 / 24 小时上限'), `${formatTbnb(state.usdtSpent)} / ${formatTbnb(DEMO_TOKEN_POLICY.daily)}`],
    ['deposited', t('In the vault contract', 'Vault sözleşmesinde', '金库合约内'), `${formatTbnb(state.deposited)} USDT`],
    ['allowance', t('Open approval', 'Açık izin', '当前授权额度'), `${formatTbnb(state.allowance)} USDT`],
    ['strikes', t('Strikes', 'İhlal', '违规记次'), `${state.strikes}/${DEMO_POLICY.maxStrikes}`],
  ];

  return (
    <section className="border-2 border-ink bg-card" aria-labelledby="demo-title" data-testid="section-demo">
      <div className="border-b-2 border-ink bg-rose px-4 py-3">
        <h2 id="demo-title" className="display text-2xl">{t('Agent payment demo', 'Ajan ödeme demosu', '代理支付演示')}</h2>
        <p className="mt-1 text-sm">{t('Simulation in your browser. The ML-DSA-65 signatures are real; the wallet is not, and nothing is sent to a chain.', 'Tarayıcında çalışan bir simülasyon. ML-DSA-65 imzaları gerçek; cüzdan değil ve zincire hiçbir şey gönderilmez.', '这是在浏览器中运行的模拟。ML-DSA-65 签名是真实的；钱包并非真实钱包，也不会向任何链发送内容。')}</p>
      </div>
      <div className="grid gap-5 p-4 lg:grid-cols-2">
        <div className="min-w-0 space-y-4">
          <p className={cn('border-2 border-ink px-3 py-2 font-bold', state.frozen ? 'bg-madder text-paper' : 'bg-teal text-paper')} role="status" data-testid="status-vault">
            {state.frozen ? t('Vault: FROZEN', 'Kasa: DONDURULDU', '金库：已冻结') : t('Vault: active', 'Kasa: etkin', '金库：正常')}
          </p>
          <dl className="grid grid-cols-2 gap-px border-2 border-ink bg-ink">
            {stats.map(([id, label, value]) => (
              <div key={id} className="bg-paper p-2"><dt className="text-xs font-bold">{label}</dt><dd className="mono break-words text-sm font-bold" data-testid={`demo-${id}`}>{value}</dd></div>
            ))}
          </dl>
          <p className="mono break-all text-xs">{t('Agent key hash', 'Ajan anahtar özeti', '代理密钥哈希')}: {publicKeyHash(keys.agent.publicKey).slice(0, 18)}…</p>
          <div className="grid gap-2">
            <button type="button" className={button} onClick={() => pay(DEMO_POLICY.shop, ETH / 20n)} data-testid="button-demo-pay">{t('1. Pay 0.05 tBNB to the allowed shop', '1. İzinli mağazaya 0,05 tBNB öde', '1. 向允许的商户支付 0.05 tBNB')}</button>
            <button type="button" className={button} onClick={() => pay(DEMO_POLICY.shop, ETH / 5n)} data-testid="button-demo-over">{t('2. Try 0.20 tBNB, over the limit', '2. Limitin üstünde 0,20 tBNB dene', '2. 尝试超限支付 0.20 tBNB')}</button>
            <button type="button" className={button} onClick={() => pay(DEMO_UNKNOWN, ETH / 20n)} data-testid="button-demo-unknown">{t('3. Try an unknown recipient', '3. Tanınmayan bir alıcı dene', '3. 尝试向未知地址支付')}</button>
            <button type="button" className={button} onClick={() => payToken(5n * ETH)} data-testid="button-demo-token">{t('4. Pay 5 USDT (BEP-20) to the shop', '4. Mağazaya 5 USDT (BEP-20) öde', '4. 向商户支付 5 USDT（BEP-20）')}</button>
            <button type="button" className={button} onClick={() => deposit(8n * ETH)} data-testid="button-demo-deposit">{t('5. Call the allowed deposit() with 8 USDT', '5. İzinli deposit() çağrısını 8 USDT ile yap', '5. 用 8 USDT 调用允许的 deposit()')}</button>
            <button type="button" className={button} onClick={selfCall} data-testid="button-demo-self">{t('6. Try to make the wallet call itself', '6. Cüzdana kendini çağırtmayı dene', '6. 尝试让钱包调用自身')}</button>
          </div>
          <form onSubmit={custom} className="space-y-2 border-2 border-ink p-3">
            <p className="text-sm font-bold">{t('Your own payment', 'Kendi ödemen', '自定义支付')}</p>
            <label className="block text-sm">{t('Amount (tBNB)', 'Tutar (tBNB)', '金额（tBNB）')}
              <input className="field mono mt-1" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} data-testid="input-demo-amount" />
            </label>
            <label className="block text-sm">{t('Recipient', 'Alıcı', '收款地址')}
              <input className="field mono mt-1 !text-xs" spellCheck={false} value={recipient} onChange={(e) => setRecipient(e.target.value)} data-testid="input-demo-recipient" />
            </label>
            {error && <p role="alert" className="text-sm font-bold text-madder">{error === 'amount' ? t('Enter an amount such as 0.05.', '0,05 gibi bir tutar gir.', '请输入金额，例如 0.05。') : t('Enter a 0x address (40 hex characters).', '0x ile başlayan bir adres gir (40 onaltılık karakter).', '请输入以 0x 开头的地址（40 个十六进制字符）。')}</p>}
            <button type="submit" className="btn btn-ink w-full" data-testid="button-demo-custom">{t('Sign and try', 'İmzala ve dene', '签名并尝试')}</button>
          </form>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn btn-line disabled:opacity-50" disabled={!state.frozen && state.strikes === 0} onClick={unfreeze} data-testid="button-demo-unfreeze">{t('Unfreeze (owner signs)', 'Dondurmayı kaldır (sahip imzalar)', '解冻（所有者签名）')}</button>
            <button type="button" className="btn btn-line" onClick={reset} data-testid="button-demo-reset">{t('Reset demo', 'Demoyu sıfırla', '重置演示')}</button>
          </div>
        </div>
        <div className="min-w-0">
          <h3 className="display text-xl">{t('Events and alerts', 'Olaylar ve uyarılar', '事件与警报')}</h3>
          <ol className="mt-2 space-y-2" aria-live="polite" data-testid="demo-feed">
            {feed.length === 0 && <li className="border-2 border-dashed border-ink p-4 text-sm">{t('No events yet. Try the first button.', 'Henüz olay yok. İlk düğmeyi dene.', '暂无事件。请尝试第一个按钮。')}</li>}
            {feed.map((e) => {
              const view = describe(e);
              return (
                <li key={e.id} className={cn('border-2 p-3', view.tone)}>
                  <p className="font-bold">{view.title}</p>
                  <p className="text-sm">{view.body}</p>
                  <p className="mono mt-1 break-all text-xs">{e.verified ? t('ML-DSA-65 signature verified', 'ML-DSA-65 imzası doğrulandı', 'ML-DSA-65 签名已验证') : t('Signature did not verify', 'İmza doğrulanamadı', '签名验证失败')} · {e.digest.slice(0, 18)}…</p>
                </li>
              );
            })}
          </ol>
        </div>
      </div>
    </section>
  );
}
