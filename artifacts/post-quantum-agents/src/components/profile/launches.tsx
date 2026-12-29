// The tokens this address launched, with its creator fees and tax controls.
import { useState } from 'react';
import { Link } from 'wouter';
import { PqBadge, Progress, useNumbers } from '@/components/curve/shared';
import { TaxBadges } from '@/components/curve/tax';
import { useLang } from '@/lib/i18n';
import { BONDING_CURVE } from '@/lib/onchain/bonding-curve-deployment';
import { claimCreatorFees, lowerTax, progress, renounceTax, type Params, type Token } from '@/lib/onchain/curve';
import { selectedSigner } from '@/lib/onchain/signer';
import type { Profile } from '@/lib/profile-data';
import { useWalletConnect } from '@/lib/wallet-connect';
import { tradeLink } from '@/lib/profile-stock';
import type { StockToken } from '@/lib/onchain/stock-curve';
import { shortAddress } from '@/lib/wallet-discovery';
import { Amount, TransactionLog, useTransactions } from './common';
import { PairBadge } from './pair';

function TaxControls({ token, disabled, onSubmit }: { token: Token; disabled: boolean; onSubmit: (work: () => Promise<string>) => void }) {
  const { t } = useLang();
  const tax = token.tax!;
  const [buy, setBuy] = useState(String(tax.buyBps / 100));
  const [sell, setSell] = useState(String(tax.sellBps / 100));
  const bps = (text: string) => (/^\d{1,2}([.,]\d{1,2})?$/.test(text.trim()) ? Math.round(Number(text.trim().replace(',', '.')) * 100) : NaN);
  const [b, s] = [bps(buy), bps(sell)];
  const valid = b >= 0 && s >= 0 && b <= tax.buyBps && s <= tax.sellBps && (b !== tax.buyBps || s !== tax.sellBps);
  return (
    <div className="mt-3 border-2 border-ink p-3" data-testid="controls-tax">
      <p className="text-sm font-bold">{t('Creator controls: the tax can only go down', 'Kurucu kontrolleri: vergi yalnızca düşürülebilir', '创建者控制项：税率只能下调')}</p>
      <div className="mt-2 flex flex-wrap items-end gap-2">
        <label className="text-sm font-bold">{t('Buy %', 'Alım %', '买入 %')}<input className="field mono mt-1 !w-24" inputMode="decimal" value={buy} onChange={(e) => setBuy(e.target.value)} /></label>
        <label className="text-sm font-bold">{t('Sell %', 'Satış %', '卖出 %')}<input className="field mono mt-1 !w-24" inputMode="decimal" value={sell} onChange={(e) => setSell(e.target.value)} /></label>
        <button type="button" className="btn btn-ink" disabled={disabled || !valid} onClick={() => onSubmit(async () => lowerTax(await selectedSigner(), token.address, b, s))}>{t('Lower tax', 'Vergiyi düşür', '降低税率')}</button>
        <button type="button" className="btn btn-line" disabled={disabled} onClick={() => {
          if (window.confirm(t('Renounce the tax? Both taxes become 0 for good and nobody can set them again.', 'Vergi bırakılsın mı? İki vergi de kalıcı olarak 0 olur ve kimse yeniden koyamaz.', '要放弃税率设置吗？两项税率都会永久归零，且无人能再次设置。'))) onSubmit(async () => renounceTax(await selectedSigner(), token.address));
        }}>{t('Renounce tax', 'Vergiyi bırak', '放弃税率设置')}</button>
      </div>
    </div>
  );
}

export function Launches({ profile, params, address, refresh }: { profile: Profile; params: Params; address: string; refresh: () => Promise<unknown> }) {
  const { t } = useLang();
  const { n, bnb: units } = useNumbers();
  const { isPqSafe } = useWalletConnect();
  const tx = useTransactions(refresh);
  const me = address.toLowerCase();
  const shown = profile.positions.filter((p) => p.launched || p.token.tax?.creatorRecipient.toLowerCase() === me);

  return (
    <div className="space-y-4">
      <Link href="/launchpad" className="btn btn-ink" data-testid="link-launch-new">+ {t('Launch New Token', 'Yeni Token Başlat', '发行新代币')}</Link>
      {!!profile.curveFees && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-2 border-ink bg-rose p-4">
          <p className="text-sm">{t('Creator fees from curve trades', 'Eğri işlemlerinden kurucu ücreti', '联合曲线交易产生的创建者手续费')}: <Amount wei={profile.curveFees} /></p>
          {!isPqSafe && <button type="button" className="btn btn-ink" disabled={tx.busy} onClick={() => tx.one(async () => claimCreatorFees(await selectedSigner(), BONDING_CURVE.address, true))}>{t('Claim curve fees', 'Eğri ücretlerini al', '领取曲线费用')}</button>}
        </div>
      )}
      <TransactionLog state={tx} />
      {!shown.length && <p className="border-2 border-dashed border-ink p-6 text-center">{t('No token was launched from this address on the current curves.', 'Güncel eğrilerde bu adresten açılmış token yok.', '当前联合曲线上没有从此地址发行的代币。')}</p>}
      <ul className="grid gap-4 lg:grid-cols-2">
        {shown.map(({ token, rewards, launched, quote }) => {
          // A bStock token carries the curve settings it launched with.
          const curve = quote ? (token as StockToken).params : params;
          return (
          <li key={token.address} className="border-2 border-ink bg-card p-4" data-testid={`launch-${token.symbol}`}>
            <div className="flex flex-wrap items-center gap-2">
              <Link href={tradeLink(token.address, quote)} className="link display break-words text-xl">{token.name}</Link>
              <span className="mono text-sm">${token.symbol}</span>
              <PairBadge quote={quote} />
              <span className={`border-2 border-ink px-1.5 py-0.5 text-xs font-bold ${token.graduated ? 'bg-teal text-paper' : ''}`}>{token.graduated ? t('Graduated', 'Mezun', '已毕业') : t('Live', 'Canlı', '进行中')}</span>
              <PqBadge verified={token.pqVerified} />
              <TaxBadges tax={token.tax} />
              {!launched && <span className="text-xs">{t('You receive its creator fee', 'Kurucu ücreti sana geliyor', '你会收到该代币的创建者手续费')}</span>}
            </div>
            <p className="mb-1 mt-3 flex justify-between text-sm font-bold"><span>{t('Bonding curve', 'Bağlanma eğrisi', '联合曲线')}</span><span className="mono">{n(progress(curve, token))}%</span></p>
            <Progress value={progress(curve, token)} label={`${token.name} ${t('progress', 'ilerleme', '进度')}`} />
            {quote && <p className="mt-2 text-sm">{t('Reserve', 'Rezerv', '储备')}: <span className="mono font-bold">{units(token.bnbReserve)} / {units(curve.target)} {quote}</span></p>}
            {token.tax && (
              <div className="mt-3 space-y-1 text-sm">
                <p>{t('Buy / sell tax', 'Alım / satış vergisi', '买入 / 卖出税率')}: <span className="mono font-bold">{n(token.tax.buyBps / 100)}% / {n(token.tax.sellBps / 100)}%</span></p>
                <p>{t('Creator fee recipient', 'Kurucu ücreti alıcısı', '创建者费用收款人')}: <span className="mono">{shortAddress(token.tax.creatorRecipient)}</span></p>
                <p>{t('DEX creator fees you can claim', 'Alabileceğin DEX kurucu ücreti', '可领取的 DEX 创建者手续费')}: <Amount wei={rewards ? rewards.creatorOnToken : null} /></p>
                {!!rewards?.creatorOnToken && !isPqSafe && <button type="button" className="btn btn-line" disabled={tx.busy} onClick={() => tx.one(async () => claimCreatorFees(await selectedSigner(), token.address, false))}>{t('Claim DEX fees', 'DEX ücretlerini al', '领取 DEX 费用')}</button>}
                {!isPqSafe && token.tax.admin.toLowerCase() === me && <TaxControls key={`${token.tax.buyBps}-${token.tax.sellBps}`} token={token} disabled={tx.busy} onSubmit={(work) => void tx.one(work)} />}
              </div>
            )}
          </li>
          );
        })}
      </ul>
    </div>
  );
}
