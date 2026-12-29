// Price along the curve, against how much has been raised.
import { useLang } from '@/lib/i18n';
import { priceAt, spotPrice, type Params, type Token } from '@/lib/onchain/curve';
import { useNumbers } from './shared';

const W = 600;
const H = 260;

export function CurveChart({ params, token, unit = 'tBNB' }: { params: Params; token: Token; unit?: string }) {
  const { t } = useLang();
  const { n, bnb } = useNumbers();
  const top = priceAt(params, params.target) * 1.12;
  const x = (raised: bigint) => (Number((raised * 1000n) / params.target) / 1000) * (W - 60);
  const y = (price: number) => H - (price / top) * H;
  const raised = token.graduated ? params.target : token.bnbReserve;
  const points = (end: bigint) => Array.from({ length: 41 }, (_, i) => { const r = (end * BigInt(i)) / 40n; return `${x(r).toFixed(1)},${y(priceAt(params, r)).toFixed(1)}`; }).join(' ');
  const price = spotPrice(params, token);
  return (
    <figure className="border-2 border-ink bg-card p-3">
      <svg viewBox={`0 0 ${W} ${H + 8}`} className="block w-full" role="img" data-testid="chart-curve"
        aria-label={t(`Bonding curve: ${bnb(raised)} of ${bnb(params.target)} ${unit} raised`, `Bağlanma eğrisi: ${bnb(params.target)} ${unit} hedefin ${bnb(raised)} kadarı toplandı`, `联合曲线：已筹集 ${bnb(raised)}，目标为 ${bnb(params.target)} ${unit}`)}>
        {[0.25, 0.5, 0.75].map((f) => <line key={f} x1="0" x2={W} y1={H * f} y2={H * f} className="stroke-ink/15" />)}
        <polygon points={`0,${H} ${points(raised)} ${x(raised)},${H}`} className="fill-rose" />
        <polyline points={points(params.target)} fill="none" strokeWidth="3" className="stroke-ink" />
        <line x1={x(params.target)} x2={x(params.target)} y1="0" y2={H} strokeWidth="2" strokeDasharray="7 5" className="stroke-madder" />
        <text x={x(params.target) - 8} y="16" textAnchor="end" className="fill-madder text-[13px] font-bold">{t('Graduation', 'Mezuniyet', '毕业')}</text>
        <rect x={x(raised) - 7} y={y(priceAt(params, raised)) - 7} width="14" height="14" strokeWidth="3" className="fill-madder stroke-ink" />
        <line x1="0" x2={W} y1={H} y2={H} strokeWidth="2" className="stroke-ink" />
      </svg>
      <figcaption className="mono mt-2 flex flex-wrap justify-between gap-2 text-xs">
        <span>{t('Price', 'Fiyat', '价格')} {n(price * 1e6)} {unit} / 1M</span>
        <span>{bnb(raised)} / {bnb(params.target)} {unit}</span>
      </figcaption>
    </figure>
  );
}
