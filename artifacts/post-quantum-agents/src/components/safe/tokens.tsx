// BEP-20 tokens held by a wallet: balances, per-token limits and ML-DSA-65 signed transfers.
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { formatUnits, getAddress, isAddress, parseUnits } from 'ethers';
import { Field } from '@/components/field';
import { useLang } from '@/lib/i18n';
import { TESTNET, testnetProvider } from '@/lib/onchain/account';
import { encodeSelfCall, readToken, relayTransfer, signTokenTransfer, type SafeRecord, type SafeState, type TokenState } from '@/lib/onchain/safe';
import { submit, type RelayMode } from '@/lib/safe-relay';
import { short } from '@/lib/safe-ui';

const reader = testnetProvider();

/** Common BSC Testnet tokens. Anything else can be added by its contract address. */
const PRESETS = [
  '0x337610d27c682E347C9cD60BD4b3b107C9d34dDd', // USDT
  '0x64544969ed7EBf5f083679233325356EbE738930', // USDC
  '0xF468c93b4F9c5Fc72698d0674B7C5c61ceD124DC', // USDCMock, used by the private vaults
];

const storageKey = (address: string) => `pqa-safe-tokens-${address}`;
function loadCustom(address: string): string[] {
  try {
    const list = JSON.parse(localStorage.getItem(storageKey(address)) ?? '[]') as unknown;
    return Array.isArray(list) ? list.filter((a): a is string => typeof a === 'string' && isAddress(a)).slice(0, 20) : [];
  } catch {
    return [];
  }
}

function units(text: string, decimals: number): bigint | null {
  try {
    const value = parseUnits(text.trim().replace(',', '.'), decimals);
    return value >= 0n ? value : null;
  } catch {
    return null;
  }
}

export function Tokens({ record, state, busy, run, mode, keyMatches, onSent, onPolicy, onApply }: {
  record: SafeRecord;
  state: SafeState;
  busy: boolean;
  run: (work: () => Promise<void>) => Promise<void>;
  mode: RelayMode;
  keyMatches: boolean;
  onSent: (hash: string, to: string, label: string) => Promise<void>;
  onPolicy: (data: string) => Promise<void>;
  onApply: (token: string) => Promise<void>;
}) {
  const { t } = useLang();
  const address = record.address!;
  const [custom, setCustom] = useState(() => loadCustom(address));
  const [tokens, setTokens] = useState<TokenState[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [adding, setAdding] = useState('');
  const [form, setForm] = useState({ limit: '', daily: '', to: '', amount: '' });
  const [error, setError] = useState<string | null>(null);
  const set = (key: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [key]: e.target.value }));

  const load = useCallback(async () => {
    const found = await Promise.all([...PRESETS, ...custom].map((token) => readToken(reader, address, token, state.version).catch(() => null)));
    const ok = found.filter((x): x is TokenState => !!x);
    // Keep what is on screen if the network did not answer.
    if (ok.length) setTokens(ok);
  }, [address, custom, state.version]);
  // `state` is read again every few seconds; the tokens follow it.
  useEffect(() => { void load(); }, [load, state]);

  const token = tokens.find((x) => x.token === selected) ?? null;
  const amount = (value: bigint, x: TokenState) => `${formatUnits(value, x.decimals)} ${x.symbol}`;

  const add = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!isAddress(adding.trim())) return setError(t('Enter a token contract address.', 'Bir token sözleşme adresi gir.', '请输入代币合约地址。'));
    const next = getAddress(adding.trim());
    try {
      await readToken(reader, address, next, state.version);
    } catch {
      return setError(t('No BEP-20 token at that address on BSC Testnet.', 'BSC Testnet’te bu adreste BEP-20 token yok.', 'BSC 测试网上该地址没有 BEP-20 代币。'));
    }
    if (![...PRESETS, ...custom].includes(next)) {
      const list = [...custom, next];
      setCustom(list);
      try {
        localStorage.setItem(storageKey(address), JSON.stringify(list));
      } catch {
        // The list is a convenience; the token can be added again.
      }
    }
    setSelected(next);
    setAdding('');
  };

  const setLimits = (e: FormEvent) => {
    e.preventDefault();
    if (!token) return;
    setError(null);
    const limit = units(form.limit, token.decimals);
    const daily = units(form.daily, token.decimals);
    if (limit === null || daily === null || (limit > 0n && (daily === 0n || limit > daily))) {
      return setError(t('Enter both limits; per payment cannot exceed the 24 hour cap. A per payment limit of 0 blocks the token.', 'İki limiti de gir; işlem limiti 24 saatlik tavanı aşamaz. İşlem limiti 0 token’ı kapatır.', '请输入两个限额；单笔限额不得高于 24 小时上限。单笔限额设为 0 会禁止该代币。'));
    }
    void onPolicy(encodeSelfCall('setTokenLimits', [token.token, limit, daily]));
  };

  const send = (e: FormEvent) => {
    e.preventDefault();
    if (!token) return;
    setError(null);
    const value = units(form.amount, token.decimals);
    if (!isAddress(form.to.trim()) || !value) return setError(t('Enter a valid address and an amount above zero.', 'Geçerli bir adres ve sıfırdan büyük bir tutar gir.', '请输入有效地址和大于零的金额。'));
    if (!token.limit) return setError(t('Set a limit for this token first.', 'Önce bu token için limit belirle.', '请先为此代币设置限额。'));
    if (value > token.limit) return setError(t('Over this token’s per-payment limit. The contract would reject it.', 'Bu token’ın işlem limitinin üstünde. Sözleşme reddederdi.', '超过此代币的单笔限额。合约会拒绝此操作。'));
    if (token.periodLimit && value + token.periodSpent > token.periodLimit) return setError(t('This would pass the token’s 24 hour cap. The contract would reject it.', 'Token’ın 24 saatlik tavanı aşılır. Sözleşme reddederdi.', '这会超过该代币的 24 小时上限。合约会拒绝此操作。'));
    if (value > token.balance) return setError(t('The wallet does not hold that much.', 'Cüzdanda bu kadar bakiye yok.', '钱包余额不足。'));
    void run(async () => {
      const to = getAddress(form.to.trim());
      const signed = signTokenTransfer(record, state, token.token, to, value);
      if (!signed.valid) throw new Error('BAD_SIGNATURE');
      const hash = await submit(mode, { account: address, action: 'token', token: token.token, to, amount: value.toString() }, signed, (s) => relayTransfer(s, address, signed));
      setForm((f) => ({ ...f, amount: '' }));
      await onSent(hash, to, amount(value, token));
    });
  };

  return (
    <section data-testid="section-tokens">
      <h3 className="display text-2xl">{t('Tokens (BEP-20)', 'Tokenlar (BEP-20)', '代币（BEP-20）')}</h3>
      {state.version < 3 && (
        <p role="alert" className="mt-3 bg-saffron p-4 font-semibold" data-testid="status-tokens-old">{t('This wallet was deployed before token support. It cannot limit or send tokens here: do not send tokens to it. To use tokens, create a new wallet.', 'Bu cüzdan token desteğinden önce kuruldu. Token’ları burada sınırlayamaz ve gönderemez: ona token gönderme. Token kullanmak için yeni bir cüzdan oluştur.', '此钱包在支持代币之前部署，无法在此处限制或发送代币：请勿向其发送代币。要使用代币，请创建新钱包。')}</p>
      )}
      <ul className="mt-3 border-t border-ink/40" data-testid="list-tokens">
        {tokens.map((x) => (
          <li key={x.token} className="border-b border-ink/40">
            <button type="button" aria-pressed={selected === x.token} className={`flex min-h-11 w-full flex-wrap items-center justify-between gap-2 px-2 py-2 text-left ${selected === x.token ? 'bg-rose' : ''}`}
              onClick={() => { setSelected(selected === x.token ? null : x.token); setError(null); setForm((f) => ({ ...f, limit: '', daily: '', amount: '' })); }} data-testid={`button-token-${x.token}`}>
              <span><b>{x.symbol}</b> <span className="mono text-xs">{short(x.token)}</span></span>
              <span className="mono font-semibold">{formatUnits(x.balance, x.decimals)}</span>
            </button>
          </li>
        ))}
      </ul>
      {tokens.length === 0 && <p role="status" className="mt-2">{t('Reading tokens…', 'Tokenlar okunuyor…', '正在读取代币…')}</p>}

      {token && state.version >= 3 && (
        <div className="mt-4 space-y-4 border-2 border-ink p-4" data-testid="card-token">
          <p className="mono break-all text-sm"><a className="link" href={`${TESTNET.explorer}/token/${token.token}`} target="_blank" rel="noopener noreferrer">{token.token}</a></p>
          <p data-testid="text-token-limits">
            {token.limit
              ? t(`Per payment ${amount(token.limit, token)}. Used in 24 h ${amount(token.periodSpent, token)} of ${amount(token.periodLimit, token)}.`, `İşlem başı ${amount(token.limit, token)}. 24 saatte ${amount(token.periodLimit, token)} tavanından ${amount(token.periodSpent, token)} kullanıldı.`, `单笔限额 ${amount(token.limit, token)}。24 小时内已使用 ${amount(token.periodSpent, token)}，上限为 ${amount(token.periodLimit, token)}。`)
              : t('No limit yet, so this token cannot be sent.', 'Henüz limit yok; bu token gönderilemez.', '尚未设置限额，因此无法发送此代币。')}
          </p>
          {token.readyAt > 0 && (
            <div className="bg-rose p-3" data-testid="card-token-pending">
              <p>{t(`Queued: ${amount(token.pendingLimit, token)} per payment, ${amount(token.pendingPeriodLimit, token)} per day, possible after ${new Date(token.readyAt * 1000).toLocaleString()}. If you did not ask for this, set the per payment limit to 0 to cancel it.`, `Sırada: işlem başı ${amount(token.pendingLimit, token)}, günlük ${amount(token.pendingPeriodLimit, token)}; ${new Date(token.readyAt * 1000).toLocaleString()} sonrasında uygulanabilir. Bunu sen istemediysen iptal için işlem limitini 0 yap.`, `排队中：单笔限额 ${amount(token.pendingLimit, token)}，每日上限 ${amount(token.pendingPeriodLimit, token)}，可在 ${new Date(token.readyAt * 1000).toLocaleString('zh-CN')} 后生效。如果这不是你发起的，请将单笔限额设为 0 以取消。`)}</p>
              {state.now >= token.readyAt && <button type="button" className="btn btn-ink mt-2" disabled={busy} onClick={() => onApply(token.token)}>{t('Apply (needs a wallet for gas)', 'Uygula (gas için cüzdan gerekir)', '应用（需要钱包支付 Gas）')}</button>}
            </div>
          )}
          <form onSubmit={setLimits} noValidate className="flex flex-wrap items-end gap-3">
            <Field id="tk-limit" label={t(`Per payment (${token.symbol})`, `İşlem başı (${token.symbol})`, `单笔限额（${token.symbol}）`)}><input id="tk-limit" className="field mono" inputMode="decimal" value={form.limit} onChange={set('limit')} data-testid="input-token-limit" /></Field>
            <Field id="tk-daily" label={t('24 h cap', '24 saat tavanı', '24 小时上限')}><input id="tk-daily" className="field mono" inputMode="decimal" value={form.daily} onChange={set('daily')} data-testid="input-token-daily" /></Field>
            <button type="submit" className="btn btn-line" disabled={busy || !keyMatches} data-testid="button-token-limits">{t('Set limits', 'Limitleri belirle', '设置限额')}</button>
          </form>
          <p className="text-sm text-muted-foreground">{t(`The first limit applies at once only while the wallet holds none of this token, so set it before depositing. Otherwise, and for every raise, it waits ${state.delay ? state.delay / 3600 : 24} h. Lowering is immediate.`, `İlk limit yalnızca cüzdanda bu token’dan hiç yokken hemen geçerli olur; bu yüzden para yatırmadan önce belirle. Aksi halde ve her artışta ${state.delay ? state.delay / 3600 : 24} saat bekler. Düşürmek hemen geçerlidir.`, `只有在钱包尚未持有此代币时，首个限额才会立即生效，因此请在存入前设置。否则以及每次提高限额时，都需要等待 ${state.delay ? state.delay / 3600 : 24} 小时。降低限额会立即生效。`)}</p>
          <form onSubmit={send} noValidate className="space-y-3">
            <Field id="tk-to" label={t('To', 'Alıcı', '收款地址')}><input id="tk-to" className="field mono !text-sm" placeholder="0x…" spellCheck={false} value={form.to} onChange={set('to')} data-testid="input-token-to" /></Field>
            <Field id="tk-amount" label={t(`Amount (${token.symbol})`, `Tutar (${token.symbol})`, `金额（${token.symbol}）`)}><input id="tk-amount" className="field mono" inputMode="decimal" value={form.amount} onChange={set('amount')} data-testid="input-token-amount" /></Field>
            <button type="submit" className="btn btn-ink" disabled={busy || !keyMatches} data-testid="button-token-send">{t('Sign with ML-DSA-65 and send', 'ML-DSA-65 ile imzala ve gönder', '使用 ML-DSA-65 签名并发送')}</button>
          </form>
        </div>
      )}

      <form onSubmit={add} noValidate className="mt-4 flex flex-wrap items-end gap-3">
        <Field id="tk-add" label={t('Add a token by contract address', 'Sözleşme adresiyle token ekle', '通过合约地址添加代币')}><input id="tk-add" className="field mono !text-sm" placeholder="0x…" spellCheck={false} value={adding} onChange={(e) => setAdding(e.target.value)} data-testid="input-token-add" /></Field>
        <button type="submit" className="btn btn-line" data-testid="button-token-add">{t('Add token', 'Token ekle', '添加代币')}</button>
      </form>
      {error && <p role="alert" className="mt-3 bg-madder p-3 font-semibold text-paper" data-testid="status-token-error">{error}</p>}
    </section>
  );
}
