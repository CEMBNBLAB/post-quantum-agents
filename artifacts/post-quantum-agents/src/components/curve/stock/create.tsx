// Launch a token quoted in a test bStock: approve the quote, then create.
import { useState, type FormEvent, type ReactNode } from 'react';
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';
import { Interface, getBytes, parseEther } from 'ethers';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Field } from '@/components/field';
import { launchKeys } from '@/components/launchpad/shared';
import { useLang } from '@/lib/i18n';
import { useKeys } from '@/lib/keys';
import { confirm, testnetProvider } from '@/lib/onchain/account';
import { COLORS, clean, metadataUri, type Color } from '@/lib/onchain/curve';
import type { QuotePair } from '@/lib/onchain/quote-pairs';
import { selectedSigner } from '@/lib/onchain/signer';
import { createStockToken, readQuoteState, stockCreationDigest, type QuoteState } from '@/lib/onchain/stock-curve';
import { ABI } from '@/lib/onchain/stock-curve-contract';
import { STOCK_CURVE } from '@/lib/onchain/stock-curve-deployment';
import { useWalletConnect } from '@/lib/wallet-connect';
import { Connect, tone, useNumbers, useProblem } from '../shared';

const reader = testnetProvider();
const bytes = (s: string) => new TextEncoder().encode(s).length;

export function StockCreateDialog({ open, pair, quoteState, selector, onClose, onCreated }: { open: boolean; pair: QuotePair; quoteState: QuoteState | undefined; selector: ReactNode; onClose: () => void; onCreated: (token: string) => void }) {
  const { t } = useLang();
  const { unlock } = useKeys();
  const { bnb: units } = useNumbers();
  const { isConnected, isPqSafe, openConnectModal } = useWalletConnect();
  const canSign = isConnected && !isPqSafe;
  const problem = useProblem();
  const [form, setForm] = useState({ name: '', symbol: '', description: '', buy: '' });
  const [color, setColor] = useState<Color>('teal');
  const [pq, setPq] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const curve = STOCK_CURVE.address;
  const deployed = !!curve && !!pair.chapelTestnet;
  const paused = !!quoteState && (quoteState.paused || !quoteState.enabled);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!deployed || paused) return;
    if (!canSign) return openConnectModal();
    const name = clean(form.name);
    const symbol = clean(form.symbol).toUpperCase();
    const uri = metadataUri(clean(form.description), color);
    let initial = 0n;
    try {
      initial = form.buy.trim() ? parseEther(form.buy.trim().replace(',', '.')) : 0n;
    } catch {
      return setError(t('Enter the first buy as a number, or leave it empty.', 'İlk alımı sayı olarak gir ya da boş bırak.', '输入首笔买入数量，或留空。'));
    }
    if (!name || bytes(name) > 32) return setError(t('Give a name of up to 32 bytes.', 'En fazla 32 baytlık bir ad gir.', '名称最多可占 32 字节。'));
    if (!/^[A-Z0-9]{2,10}$/.test(symbol)) return setError(t('The ticker is 2 to 10 letters or digits.', 'Kısaltma 2-10 harf ya da rakam olmalı.', '代号须为 2 至 10 个字母或数字。'));
    if (bytes(uri) > 1024 || initial < 0n) return setError(t('The description is too long.', 'Açıklama çok uzun.', '描述过长。'));
    setBusy(true);
    try {
      const signer = await selectedSigner();
      const me = await signer.getAddress();
      const quoteToken = pair.chapelTestnet!;
      let publicKey: Uint8Array | '0x' = '0x';
      let signature: Uint8Array | '0x' = '0x';
      if (pq) {
        if (!(await unlock())) return;
        const keys = await launchKeys();
        publicKey = keys.publicKey;
        signature = ml_dsa65.sign(getBytes(stockCreationDigest(curve, me, quoteToken, name, symbol, uri)), keys.secretKey);
      }
      const { creationFee } = await readQuoteState(reader, curve, quoteToken);
      const hash = await createStockToken(signer, curve, { quoteToken, name, symbol, uri, publicKey, signature, initial, creationFee });
      await confirm(reader, hash);
      const receipt = await reader.getTransactionReceipt(hash);
      const iface = new Interface(ABI);
      const made = receipt!.logs.filter((l) => l.address.toLowerCase() === curve.toLowerCase()).map((l) => iface.parseLog(l)).find((l) => l?.name === 'TokenCreated');
      setForm({ name: '', symbol: '', description: '', buy: '' });
      onClose();
      if (made) onCreated(made.args.token as string);
    } catch (err) {
      setError(problem(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next && !busy) onClose(); }}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto border-2 border-ink bg-paper text-ink">
        <DialogTitle className="display text-2xl">{t(`Launch a ${pair.symbol} pair`, `${pair.symbol} paritesi başlat`, `${pair.symbol} 交易对发射`)}</DialogTitle>
        <DialogDescription className="text-ink">{t('1 billion fixed supply on BSC Testnet, priced in a test bStock. Standard token, no creator tax. Everything you write here is public and permanent.', 'BSC Testnet’te 1 milyar sabit arz, test bStock ile fiyatlanır. Standart token, kurucu vergisi yok. Buraya yazdığın her şey herkese açık ve kalıcıdır.', '在 BSC 测试网 上固定发行 10 亿枚，以测试版 bStock 计价。标准代币，无创建者税费。你在此填写的所有内容都是公开且永久的。')}</DialogDescription>
        {selector}
        {!deployed && <p className="bg-saffron p-3 text-sm font-semibold" data-testid="notice-not-deployed">{t('bStock pairs are not deployed on BSC Chapel yet.', 'bStock pariteleri henüz BSC Chapel’a kurulmadı.', 'bStock 交易对尚未部署到 BSC Chapel。')}</p>}
        {paused && <p className="bg-saffron p-3 text-sm font-semibold">{t(`${pair.symbol} is paused: no new launches.`, `${pair.symbol} duraklatıldı: yeni lansman yok.`, `${pair.symbol} 已暂停：无法发射新代币。`)}</p>}
        <form onSubmit={submit} noValidate className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-[2fr_1fr]">
            <Field id="s-name" label={t('Name', 'Ad', '名称')}><input id="s-name" className="field" maxLength={32} value={form.name} onChange={set('name')} data-testid="input-create-name" /></Field>
            <Field id="s-symbol" label={t('Ticker', 'Kısaltma', '代号')}><input id="s-symbol" className="field mono uppercase" maxLength={10} value={form.symbol} onChange={set('symbol')} data-testid="input-create-symbol" /></Field>
          </div>
          <Field id="s-desc" label={t('Description', 'Açıklama', '描述')}><textarea id="s-desc" className="field" rows={3} maxLength={280} value={form.description} onChange={set('description')} /></Field>
          <fieldset>
            <legend className="mb-1.5 font-bold">{t('Accent colour', 'Vurgu rengi', '强调色')}</legend>
            <div className="flex gap-2">{COLORS.map((c) => <button key={c} type="button" aria-label={c} aria-pressed={color === c} onClick={() => setColor(c)} className={`size-11 border-2 border-ink ${tone[c]} ${color === c ? 'outline-4 outline-offset-2 outline-ink' : ''}`} />)}</div>
          </fieldset>
          <Field id="s-first" label={t(`First buy (${pair.symbol}, optional)`, `İlk alım (${pair.symbol}, isteğe bağlı)`, `首笔买入（${pair.symbol}，可选）`)}><input id="s-first" className="field mono" inputMode="decimal" placeholder="1" value={form.buy} onChange={set('buy')} data-testid="input-create-buy" /></Field>
          <label className="flex min-h-11 cursor-pointer items-start gap-3 border-2 border-ink p-3">
            <input type="checkbox" className="mt-1 size-5 accent-[hsl(179_76%_22%)]" checked={pq} onChange={(e) => setPq(e.target.checked)} data-testid="toggle-pq" />
            <span><span className="block font-bold">{t('ML-DSA-65 creator attestation', 'ML-DSA-65 kurucu onayı', 'ML-DSA-65 创建者证明')}</span><span className="text-sm">{t('Sign with your post-quantum key; the chain checks it and the token shows PQ-Verified. It proves you hold the key, not who you are.', 'Post-quantum anahtarınla imzala; zincir doğrular ve token PQ-Verified görünür. Kim olduğunu değil, anahtarın sende olduğunu gösterir.', '使用你的后量子密钥签名；链上会验证，代币将显示“PQ-Verified”。这证明你持有该密钥，但不证明你的身份。')}</span></span>
          </label>
          {quoteState && <p className="text-sm">{t('Creation fee', 'Oluşturma ücreti', '创建费用')}: <span className="mono">{units(quoteState.creationFee)} {pair.symbol}</span> · {t('Graduates at', 'Mezuniyet', '毕业门槛')} <span className="mono">{units(quoteState.threshold)} {pair.symbol}</span></p>}
          {error && <p role="alert" className="bg-madder p-3 text-sm font-semibold text-paper" data-testid="status-create-error">{error}</p>}
          {isPqSafe && <p className="bg-rose p-3 text-sm font-semibold">{t('PQ Safe Wallet cannot call contracts, so it cannot launch. Connect a standard wallet.', 'PQ Safe Wallet sözleşme çağıramaz, token açamaz. Standart bir cüzdan bağla.', 'PQ Safe Wallet 无法调用合约，因此不能发射代币。请连接标准钱包。')}</p>}
          {canSign
            ? <button type="submit" className="btn btn-ink w-full" disabled={busy || !deployed || paused} data-testid="button-create">{busy ? t('Waiting for your wallet and the chain…', 'Cüzdanın ve zincir bekleniyor…', '正在等待你的钱包和区块链…') : t('Approve and launch on BSC Testnet', 'Onayla ve BSC Testnet’te başlat', '批准并在 BSC 测试网 上发射')}</button>
            : <Connect />}
        </form>
      </DialogContent>
    </Dialog>
  );
}
