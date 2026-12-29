// Tax and holder-rewards parts of a token: badges, the launch form, the breakdown and the claim panels.
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { getAddress, parseUnits } from 'ethers';
import { Field } from '@/components/field';
import { useLang } from '@/lib/i18n';
import { TESTNET, confirm, testnetProvider } from '@/lib/onchain/account';
import { BONDING_CURVE } from '@/lib/onchain/bonding-curve-deployment';
import { MAX_TAX_BPS, TAX_PROTOCOL_BPS, claimCreatorFees, claimDividend, readRewards, readVaultFees, sendCreatorFees, type Tax, type TaxConfig, type Token } from '@/lib/onchain/curve';
import { selectedSigner } from '@/lib/onchain/signer';
import { Connect, useNumbers, useProblem, type WalletState } from './shared';

const reader = testnetProvider();
const pill = 'border-2 border-ink px-1.5 py-0.5 text-xs font-bold';

export function TaxBadges({ tax }: { tax: Tax | null }) {
  const { t } = useLang();
  const { n } = useNumbers();
  if (!tax) return null;
  const taxed = tax.buyBps > 0 || tax.sellBps > 0;
  return (
    <span className="flex flex-wrap gap-1" data-testid="badges-tax">
      <span className={`${pill} bg-rose text-ink`}>{t('Tax', 'Vergi', '税费')} {n(tax.buyBps / 100)}%/{n(tax.sellBps / 100)}%</span>
      {taxed && tax.dividendBps > 0 && <span className={`${pill} bg-paper text-ink`}>{t('BNB Dividends', 'BNB Temettü', 'BNB 分红')}</span>}
      {taxed && tax.creatorBps > 0 && <span className={`${pill} bg-paper text-ink`}>{t('Creator Fee', 'Kurucu Ücreti', '创建者费用')}</span>}
    </span>
  );
}

export const emptyTaxForm = { buy: '3', sell: '3', recipient: '', creator: '40', dividend: '40', burn: '10', lp: '10', minShare: '10000', hours: '0' };
export type TaxForm = typeof emptyTaxForm;

const SPLITS = ['creator', 'dividend', 'burn', 'lp'] as const;
const percent = (text: string) => {
  const value = Number(text.trim().replace(',', '.') || '0');
  return Number.isFinite(value) && value >= 0 && Math.abs(value * 100 - Math.round(value * 100)) < 1e-7 ? Math.round(value * 100) : NaN;
};

/** The settings to launch with, or which rule the form breaks. */
export function taxConfigFrom(f: TaxForm, wallet: string): TaxConfig | 'tax' | 'split' | 'recipient' | 'minShare' | 'duration' {
  const [buyTaxBps, sellTaxBps] = [percent(f.buy), percent(f.sell)];
  if (!(buyTaxBps <= MAX_TAX_BPS && sellTaxBps <= MAX_TAX_BPS)) return 'tax';
  const [creatorBps, dividendBps, burnBps, lpBps] = SPLITS.map((k) => percent(f[k])) as [number, number, number, number];
  if (creatorBps + dividendBps + burnBps + lpBps !== 10_000) return 'split';
  let creatorFeeRecipient: string;
  try {
    creatorFeeRecipient = getAddress(f.recipient.trim() || wallet);
  } catch {
    return 'recipient';
  }
  if (/^0x0{40}$/.test(creatorFeeRecipient)) return 'recipient';
  const share = Number(f.minShare.trim() || '10000');
  if (!(share >= 1 && share <= 10_000_000)) return 'minShare';
  const hours = Number(f.hours.trim().replace(',', '.') || '0');
  if (!(hours >= 0 && hours <= 365 * 24)) return 'duration';
  return { buyTaxBps, sellTaxBps, creatorFeeRecipient, creatorBps, dividendBps, burnBps, lpBps, minimumShareBalance: parseUnits(String(Math.floor(share)), 18), antiFarmerDuration: Math.round(hours * 3600) };
}

export function TaxFields({ form, onChange, wallet }: { form: TaxForm; onChange: (next: TaxForm) => void; wallet: string | null }) {
  const { t } = useLang();
  const { n } = useNumbers();
  const set = (k: keyof TaxForm) => (e: { target: { value: string } }) => onChange({ ...form, [k]: e.target.value });
  const labels = { creator: t('Creator Fee', 'Kurucu Ücreti', '创建者费用'), dividend: t('Holder BNB Dividends', 'Sahiplere BNB Temettü', '持有者 BNB 分红'), burn: t('Auto-Burn', 'Otomatik Yakım', '自动销毁'), lp: t('Auto-LP', 'Otomatik Likidite', '自动添加流动性') };
  const total = SPLITS.reduce((sum, k) => sum + (percent(form[k]) || 0), 0);
  return (
    <div className="space-y-4 border-2 border-ink p-3" data-testid="fields-tax">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field id="x-buy" label={t('Buy Tax % (0–10)', 'Alım Vergisi % (0–10)', '买入税率 %（0–10）')}><input id="x-buy" className="field mono" inputMode="decimal" value={form.buy} onChange={set('buy')} data-testid="input-tax-buy" /></Field>
        <Field id="x-sell" label={t('Sell Tax % (0–10)', 'Satış Vergisi % (0–10)', '卖出税率 %（0–10）')}><input id="x-sell" className="field mono" inputMode="decimal" value={form.sell} onChange={set('sell')} data-testid="input-tax-sell" /></Field>
      </div>
      <Field id="x-to" label={t('Creator Fee Recipient', 'Kurucu Ücreti Alıcısı', '创建者费用收款人')}>
        <input id="x-to" className="field mono" placeholder={wallet ?? t('Your connected wallet', 'Bağlı cüzdanın', '你连接的钱包')} value={form.recipient} onChange={set('recipient')} data-testid="input-tax-recipient" />
        <p className="mt-1 text-xs">{t('Where your share of the tax goes. Empty means your own wallet. A Mua vault address also works: anyone can then send it its fees.', 'Vergiden sana düşen payın gideceği adres. Boş bırakırsan kendi cüzdanın. Mua kasası adresi de olur: ücretleri kasaya herkes gönderebilir.', '接收你所分税费份额的地址。留空则使用你自己的钱包。也可以填写 Mua 金库地址：任何人都能向其发送费用。')}</p>
      </Field>
      <fieldset className="space-y-2">
        <legend className="font-bold">{t('Where the tax goes (must total 100%)', 'Vergi nereye gider (toplam %100 olmalı)', '税费去向（总计必须为 100%）')}</legend>
        {SPLITS.map((k) => (
          <div key={k} className="grid grid-cols-[1fr_auto_5rem] items-center gap-2 text-sm">
            <label htmlFor={`x-${k}`} className="col-span-3 sm:col-span-1">{labels[k]} %</label>
            <input type="range" min={0} max={100} step={1} className="col-span-2 min-h-11 w-full sm:col-span-1 sm:w-40" aria-label={labels[k]} value={(percent(form[k]) || 0) / 100} onChange={set(k)} />
            <input id={`x-${k}`} className="field mono" inputMode="decimal" value={form[k]} onChange={set(k)} data-testid={`input-split-${k}`} />
          </div>
        ))}
        <p className={`text-sm font-bold ${total === 10_000 ? 'text-teal' : 'text-madder'}`} data-testid="text-split-total">{t('Total', 'Toplam', '总计')}: {n(total / 100)}%</p>
      </fieldset>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field id="x-min" label={t('Minimum holding for dividends (tokens)', 'Temettü için en az bakiye (token)', '领取分红的最低持仓量（代币）')}><input id="x-min" className="field mono" inputMode="numeric" value={form.minShare} onChange={set('minShare')} data-testid="input-tax-minshare" /></Field>
        <Field id="x-hours" label={t('Anti-farmer holding time (hours)', 'Anti-farmer bekleme süresi (saat)', '反农场持有时间（小时）')}><input id="x-hours" className="field mono" inputMode="decimal" value={form.hours} onChange={set('hours')} data-testid="input-tax-hours" /></Field>
      </div>
      <p className="text-xs">{t('With a holding time, rewards unlock only after the tokens have been held that long. Selling or sending any sooner gives up the locked rewards.', 'Bekleme süresi varsa ödüller ancak tokenlar o kadar tutulunca açılır. Erken satan ya da gönderen kilitli ödüllerini kaybeder.', '如设置持有时间，只有持有代币达到该时长后才能解锁奖励。提前卖出或转出会失去锁定奖励。')}</p>
    </div>
  );
}

export function FeeSummary({ taxed }: { taxed: boolean }) {
  const { t } = useLang();
  const { n } = useNumbers();
  const rows: [string, string][] = [
    [t('Launch Fee', 'Başlatma ücreti', '发射费用'), '0 BNB'],
    [t('Curve Platform Fee', 'Eğri platform ücreti', '曲线平台费用'), `${n(1)}%`],
    ...(taxed ? [[t('Tax Protocol Cut', 'Vergi protokol payı', '税费协议分成'), `${n(TAX_PROTOCOL_BPS / 100)}%`] as [string, string]] : []),
    [t('Graduation Fee', 'Mezuniyet ücreti', '毕业费用'), '0%'],
  ];
  return (
    <div className="border-2 border-ink bg-card p-3 text-sm" data-testid="card-fee-summary">
      <dl className="space-y-1">{rows.map(([k, v]) => <div key={k} className="flex justify-between gap-3"><dt>{k}</dt><dd className="mono font-bold">{v}</dd></div>)}</dl>
      {taxed && <p className="mt-2 border-t-2 border-ink pt-2 font-semibold">{t('Tax ceiling is immutable after launch (can only be lowered or renounced). The 0.3% applies only while a tax is charged.', 'Vergi tavanı lansmandan sonra değiştirilemez (yalnızca düşürülebilir ya da bırakılabilir). %0,3 yalnızca vergi alınırken uygulanır.', '发射后税率上限不可更改（只能降低或放弃）。仅在收取税费时适用 0.3%。')}</p>}
    </div>
  );
}

export function TaxCard({ tax }: { tax: Tax }) {
  const { t } = useLang();
  const { n, bnb, amount } = useNumbers();
  const share = (bps: number) => `${n(bps / 100)}%`;
  const rows: [string, string][] = [
    [t('Buy tax', 'Alım vergisi', '买入税费'), `${share(tax.buyBps)} (${t('ceiling', 'tavan', '上限')} ${share(tax.maxBuyBps)})`],
    [t('Sell tax', 'Satış vergisi', '卖出税费'), `${share(tax.sellBps)} (${t('ceiling', 'tavan', '上限')} ${share(tax.maxSellBps)})`],
    [t('Creator fee', 'Kurucu ücreti', '创建者费用'), share(tax.creatorBps)],
    [t('Holder BNB dividends', 'Sahip BNB temettüsü', '持有者 BNB 分红'), share(tax.dividendBps)],
    [t('Auto-burn', 'Otomatik yakım', '自动销毁'), share(tax.burnBps)],
    [t('Auto-LP', 'Otomatik likidite', '自动添加流动性'), share(tax.lpBps)],
    [t('Minimum for dividends', 'Temettü için en az', '分红最低门槛'), amount(tax.minimumShare)],
    [t('Holding time', 'Bekleme süresi', '持有时间'), tax.antiFarmer ? `${n(tax.antiFarmer / 3600)} ${t('hours', 'saat', '小时')}` : t('none', 'yok', '无')],
    [t('Waiting for the pool', 'Havuz için biriken', '等待进入资金池'), `${bnb(tax.extraLpBnb)} tBNB`],
  ];
  const renounced = /^0x0{40}$/.test(tax.admin);
  return (
    <section className="border-2 border-ink bg-card" data-testid="card-tax">
      <h3 className="display border-b-2 border-ink bg-rose px-4 py-3 text-xl">{t('Tax & Fee Breakdown', 'Vergi ve Ücret Dağılımı', '税费与费用明细')}</h3>
      <dl className="grid gap-x-6 gap-y-1 p-4 text-sm sm:grid-cols-2">{rows.map(([k, v]) => <div key={k} className="flex justify-between gap-3"><dt>{k}</dt><dd className="mono font-bold">{v}</dd></div>)}</dl>
      <p className="px-4 pb-2 text-sm">{renounced ? t('Tax renounced: nobody can set it again.', 'Vergi bırakıldı: kimse yeniden koyamaz.', '税费已放弃：任何人都无法再次设置。') : t('The tax can only be lowered or renounced, never raised.', 'Vergi yalnızca düşürülebilir ya da bırakılabilir, artırılamaz.', '税费只能降低或放弃，不能提高。')}</p>
      <p className="break-all px-4 pb-4 text-sm">{t('Creator fee recipient', 'Kurucu ücreti alıcısı', '创建者费用收款人')}: <a className="link mono" href={`${TESTNET.explorer}/address/${tax.creatorRecipient}`} target="_blank" rel="noopener noreferrer">{tax.creatorRecipient}</a></p>
      <p className="border-t-2 border-ink px-4 py-3 text-xs">{t('On PancakeSwap the tax applies only to the pool opened at graduation. Other pools and wallet transfers are untaxed.', 'PancakeSwap’te vergi yalnızca mezuniyette açılan havuzda uygulanır. Diğer havuzlar ve cüzdan transferleri vergisizdir.', '在 PancakeSwap 上，税费仅适用于毕业时创建的资金池。其他资金池和钱包转账均不收税。')}</p>
    </section>
  );
}

export function RewardsPanel({ token, state }: { token: Token; state: WalletState }) {
  const { t } = useLang();
  const { bnb, date } = useNumbers();
  const problem = useProblem();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const user = state.wallet?.address ?? null;
  const tax = token.tax!;
  const rewards = useQuery({ queryKey: ['rewards', token.address, user], queryFn: () => readRewards(reader, BONDING_CURVE.address, token.address, tax.tracker, user), refetchInterval: 15_000 });
  const data = rewards.data;
  const vault = useQuery({ queryKey: ['vault-fees', token.address], queryFn: () => readVaultFees(reader, BONDING_CURVE.address, token.address, tax.creatorRecipient), refetchInterval: 30_000 });
  const vaultOwed = tax.creatorRecipient.toLowerCase() === user?.toLowerCase() ? 0n : (vault.data?.onCurve ?? 0n) + (vault.data?.onToken ?? 0n);
  const creatorOwed = data ? data.creatorOnCurve + data.creatorOnToken : 0n;
  const canSign = state.wallet?.kind === 'browser';

  const run = (work: () => Promise<string>) => async () => {
    setBusy(true);
    setError(null);
    try {
      await confirm(reader, await work());
      await Promise.all([rewards.refetch(), vault.refetch()]);
    } catch (e) {
      setError(problem(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      <section className="border-2 border-ink bg-card p-4" data-testid="panel-dividends">
        <h3 className="display text-xl">{t('Claim BNB Dividends', 'BNB Temettünü Al', '领取 BNB 分红')}</h3>
        <dl className="my-3 space-y-1 text-sm">
          <div className="flex justify-between gap-3"><dt>{t('Claimable now', 'Şimdi alınabilir', '当前可领取')}</dt><dd className="mono font-bold" data-testid="text-claimable">{user && data ? `${bnb(data.claimable)} tBNB` : '—'}</dd></div>
          {!!data?.locked && <div className="flex justify-between gap-3"><dt>{t('Locked until', 'Kilitli, açılış', '锁定至')} {date(data.eligibleAt)}</dt><dd className="mono">{bnb(data.locked)} tBNB</dd></div>}
          <div className="flex justify-between gap-3"><dt>{t('You have claimed', 'Aldığın', '你已领取')}</dt><dd className="mono">{user && data ? `${bnb(data.withdrawn)} tBNB` : '—'}</dd></div>
          <div className="flex justify-between gap-3"><dt>{t('Shared with all holders', 'Tüm sahiplere dağıtılan', '已与所有持有者分享')}</dt><dd className="mono">{data ? `${bnb(data.distributed)} tBNB` : '—'}</dd></div>
        </dl>
        {rewards.isError && <p role="status" className="mb-2 text-sm">{t('Rewards could not be read just now.', 'Ödüller şu an okunamadı.', '暂时无法读取奖励。')}</p>}
        {canSign
          ? <button type="button" className="btn btn-ink w-full" disabled={busy || !data?.claimable} onClick={run(async () => claimDividend(await selectedSigner(), tax.tracker))} data-testid="button-claim-bnb">{busy ? t('Waiting for the chain…', 'Zincir bekleniyor…', '正在等待区块链…') : t('Claim BNB', 'BNB al', '领取 BNB')}</button>
          : <Connect />}
        {state.wallet?.kind === 'pqsafe' && <p className="mt-3 bg-rose p-3 text-sm font-semibold">{t('PQ Safe Wallet cannot call contracts, so it cannot claim here. Connect a standard wallet.', 'PQ Safe Wallet sözleşme çağıramaz, buradan claim yapamaz. Standart bir cüzdan bağla.', 'PQ Safe Wallet 无法调用合约，因此无法在此领取。请连接标准钱包。')}</p>}
        {error && <p role="alert" className="mt-3 bg-madder p-3 text-sm font-semibold text-paper">{error}</p>}
      </section>
      {vaultOwed > 0n && canSign && (
        <section className="border-2 border-ink bg-card p-4" data-testid="panel-vault-fees">
          <h3 className="display text-xl">{t('Send Creator Fees', 'Kurucu Ücretlerini Gönder', '发送创建者费用')}</h3>
          <p className="my-2 text-sm">{t('The recipient is a contract, such as a Mua vault. Anyone can send it its fees; you only pay the gas.', 'Alıcı bir sözleşme (örneğin Mua kasası). Ücretlerini herkes ona gönderebilir; sen yalnızca gas ödersin.', '收款方是合约，例如 Mua 金库。任何人都可以向其发送费用；你只需支付 Gas。')} <span className="mono">{bnb(vaultOwed)} tBNB</span></p>
          <div className="flex flex-wrap gap-2">
            {vault.data!.onCurve > 0n && <button type="button" className="btn btn-ink" disabled={busy} onClick={run(async () => sendCreatorFees(await selectedSigner(), BONDING_CURVE.address, true, tax.creatorRecipient))}>{t('Send curve fees', 'Eğri ücretlerini gönder', '发送曲线费用')}</button>}
            {vault.data!.onToken > 0n && <button type="button" className="btn btn-line" disabled={busy} onClick={run(async () => sendCreatorFees(await selectedSigner(), token.address, false, tax.creatorRecipient))}>{t('Send DEX fees', 'DEX ücretlerini gönder', '发送 DEX 费用')}</button>}
          </div>
        </section>
      )}
      {creatorOwed > 0n && (
        <section className="border-2 border-ink bg-card p-4" data-testid="panel-creator-fees">
          <h3 className="display text-xl">{t('Claim Creator Fees', 'Kurucu Ücretlerini Al', '领取创建者费用')}</h3>
          <p className="my-2 text-sm">{t('Curve trades (all your tokens)', 'Eğri işlemleri (tüm tokenların)', '曲线交易（你的全部代币）')}: <span className="mono">{bnb(data!.creatorOnCurve)} tBNB</span><br />{t('PancakeSwap trades (this token)', 'PancakeSwap işlemleri (bu token)', 'PancakeSwap 交易（此代币）')}: <span className="mono">{bnb(data!.creatorOnToken)} tBNB</span></p>
          {canSign && (
            <div className="flex flex-wrap gap-2">
              {data!.creatorOnCurve > 0n && <button type="button" className="btn btn-ink" disabled={busy} onClick={run(async () => claimCreatorFees(await selectedSigner(), BONDING_CURVE.address, true))} data-testid="button-claim-curve-fees">{t('Claim curve fees', 'Eğri ücretlerini al', '领取曲线费用')}</button>}
              {data!.creatorOnToken > 0n && <button type="button" className="btn btn-line" disabled={busy} onClick={run(async () => claimCreatorFees(await selectedSigner(), token.address, false))} data-testid="button-claim-token-fees">{t('Claim DEX fees', 'DEX ücretlerini al', '领取 DEX 费用')}</button>}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
