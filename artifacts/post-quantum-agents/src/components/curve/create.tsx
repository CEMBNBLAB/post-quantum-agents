// Launch a token: name, ticker, look, optional first buy and optional post-quantum creator signature.
import { useState, type FormEvent, type ReactNode } from 'react';
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';
import { Interface, getBytes, parseEther } from 'ethers';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Field } from '@/components/field';
import { launchKeys } from '@/components/launchpad/shared';
import { useLang } from '@/lib/i18n';
import { useKeys } from '@/lib/keys';
import { confirm, testnetProvider } from '@/lib/onchain/account';
import { ABI } from '@/lib/onchain/bonding-curve-contract';
import { BONDING_CURVE } from '@/lib/onchain/bonding-curve-deployment';
import { COLORS, clean, createTaxToken, createToken, creationDigest, metadataUri, taxCreationDigest, type Color, type TaxConfig } from '@/lib/onchain/curve';
import { selectedSigner } from '@/lib/onchain/signer';
import { useWalletConnect } from '@/lib/wallet-connect';
import { Connect, tone, useProblem } from './shared';
import { FeeSummary, TaxFields, emptyTaxForm, taxConfigFrom } from './tax';

const reader = testnetProvider();
const bytes = (s: string) => new TextEncoder().encode(s).length;

export function CreateDialog({ open, onClose, onCreated, wallet, selector }: { open: boolean; onClose: () => void; onCreated: (token: string) => void; wallet: string | null; selector: ReactNode }) {
  const { t } = useLang();
  const { unlock } = useKeys();
  const { isConnected, isPqSafe, openConnectModal } = useWalletConnect();
  const canSign = isConnected && !isPqSafe;
  const problem = useProblem();
  const [form, setForm] = useState({ name: '', symbol: '', description: '', buy: '' });
  const [color, setColor] = useState<Color>('madder');
  const [pq, setPq] = useState(true);
  const [taxed, setTaxed] = useState(false);
  const [tax, setTax] = useState(emptyTaxForm);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!canSign) return openConnectModal();
    const name = clean(form.name);
    const symbol = clean(form.symbol).toUpperCase();
    const uri = metadataUri(clean(form.description), color);
    let value = 0n;
    try {
      value = form.buy.trim() ? parseEther(form.buy.trim().replace(',', '.')) : 0n;
    } catch {
      return setError(t('Enter the first buy as a number, or leave it empty.', 'İlk alımı sayı olarak gir ya da boş bırak.'));
    }
    if (!name || bytes(name) > 32) return setError(t('Give a name of up to 32 bytes.', 'En fazla 32 baytlık bir ad gir.'));
    if (!/^[A-Z0-9]{2,10}$/.test(symbol)) return setError(t('The ticker is 2 to 10 letters or digits.', 'Kısaltma 2-10 harf ya da rakam olmalı.'));
    if (bytes(uri) > 1024 || value < 0n) return setError(t('The description is too long.', 'Açıklama çok uzun.'));
    const rules = {
      tax: t('Each tax is between 0% and 10%, with at most two decimals.', 'Her vergi %0 ile %10 arasında olmalı, en fazla iki ondalık.'),
      split: t('The four shares must add up to exactly 100%.', 'Dört pay toplamı tam %100 olmalı.'),
      recipient: t('Enter a valid creator fee recipient address.', 'Geçerli bir kurucu ücreti alıcı adresi gir.'),
      minShare: t('The minimum holding is between 1 and 10,000,000 tokens.', 'En az bakiye 1 ile 10.000.000 token arasında olmalı.'),
      duration: t('The holding time is at most 8,760 hours.', 'Bekleme süresi en fazla 8.760 saat.'),
    };
    // Checked with a stand-in address first, so a mistake shows before the wallet opens.
    const early = taxed ? taxConfigFrom(tax, wallet ?? BONDING_CURVE.address) : null;
    if (typeof early === 'string') return setError(rules[early]);
    setBusy(true);
    try {
      const signer = await selectedSigner();
      const me = await signer.getAddress();
      const config = taxed ? (taxConfigFrom(tax, me) as TaxConfig) : null;
      let publicKey: Uint8Array | '0x' = '0x';
      let signature: Uint8Array | '0x' = '0x';
      if (pq) {
        if (!(await unlock())) return;
        const keys = await launchKeys();
        publicKey = keys.publicKey;
        const digest = config ? taxCreationDigest(BONDING_CURVE.address, me, name, symbol, uri, config) : creationDigest(BONDING_CURVE.address, me, name, symbol, uri);
        signature = ml_dsa65.sign(getBytes(digest), keys.secretKey);
      }
      // A first buy on a fresh curve cannot be front-run inside its own transaction.
      const hash = config
        ? await createTaxToken(signer, BONDING_CURVE.address, { name, symbol, uri, config, publicKey, signature, value })
        : await createToken(signer, BONDING_CURVE.address, { name, symbol, uri, publicKey, signature, min: 0n, value });
      await confirm(reader, hash);
      const receipt = await reader.getTransactionReceipt(hash);
      const iface = new Interface(ABI);
      const made = receipt!.logs.map((l) => iface.parseLog(l)).find((l) => l?.name === 'TokenCreated');
      setForm({ name: '', symbol: '', description: '', buy: '' });
      setTax(emptyTaxForm);
      setTaxed(false);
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
        <DialogTitle className="display text-2xl">{t('Launch Quantum Token', 'Kuantum Token Başlat')}</DialogTitle>
        <DialogDescription className="text-ink">{t('1 billion fixed supply on BSC Testnet. No owner can mint or freeze it. Everything you write here is public and permanent.', 'BSC Testnet’te 1 milyar sabit arz. Kimse yeni basamaz ya da donduramaz. Buraya yazdığın her şey herkese açık ve kalıcıdır.')}</DialogDescription>
        {selector}
        <form onSubmit={submit} noValidate className="space-y-4">
          <div className="grid grid-cols-2 border-2 border-ink" role="group" aria-label={t('Token type', 'Token türü')}>
            {[false, true].map((mode) => <button key={String(mode)} type="button" aria-pressed={taxed === mode} onClick={() => setTaxed(mode)} data-testid={mode ? 'mode-tax' : 'mode-standard'} className={`min-h-12 px-2 text-sm font-bold ${taxed === mode ? 'bg-ink text-paper' : ''}`}>{mode ? t('Creator Fee & Holder Rewards (Tax + Dividend)', 'Kurucu Ücreti ve Sahip Ödülleri (Vergi + Temettü)') : t('Standard (0% Tax)', 'Standart (%0 Vergi)')}</button>)}
          </div>
          <div className="grid gap-3 sm:grid-cols-[2fr_1fr]">
            <Field id="c-name" label={t('Name', 'Ad')}><input id="c-name" className="field" maxLength={32} value={form.name} onChange={set('name')} data-testid="input-create-name" /></Field>
            <Field id="c-symbol" label={t('Ticker', 'Kısaltma')}><input id="c-symbol" className="field mono uppercase" maxLength={10} value={form.symbol} onChange={set('symbol')} data-testid="input-create-symbol" /></Field>
          </div>
          <Field id="c-desc" label={t('Description', 'Açıklama')}><textarea id="c-desc" className="field" rows={3} maxLength={280} value={form.description} onChange={set('description')} data-testid="input-create-description" /></Field>
          <fieldset>
            <legend className="mb-1.5 font-bold">{t('Accent colour', 'Vurgu rengi')}</legend>
            <div className="flex gap-2">{COLORS.map((c) => <button key={c} type="button" aria-label={c} aria-pressed={color === c} onClick={() => setColor(c)} className={`size-11 border-2 border-ink ${tone[c]} ${color === c ? 'outline-4 outline-offset-2 outline-ink' : ''}`} />)}</div>
          </fieldset>
          {taxed && <TaxFields form={tax} onChange={setTax} wallet={wallet} />}
          <Field id="c-buy" label={t('First buy (tBNB, optional)', 'İlk alım (tBNB, isteğe bağlı)')}><input id="c-buy" className="field mono" inputMode="decimal" placeholder="0.05" value={form.buy} onChange={set('buy')} data-testid="input-create-buy" /></Field>
          <label className="flex min-h-11 cursor-pointer items-start gap-3 border-2 border-ink p-3">
            <input type="checkbox" className="mt-1 size-5 accent-[hsl(179_76%_22%)]" checked={pq} onChange={(e) => setPq(e.target.checked)} data-testid="toggle-pq" />
            <span><span className="block font-bold">{t('ML-DSA-65 creator attestation', 'ML-DSA-65 kurucu onayı')}</span><span className="text-sm">{t('Sign with your post-quantum key; the chain checks it and the token shows PQ-Verified. It proves you hold the key, not who you are.', 'Post-quantum anahtarınla imzala; zincir doğrular ve token PQ-Verified görünür. Kim olduğunu değil, anahtarın sende olduğunu gösterir.')}</span></span>
          </label>
          <FeeSummary taxed={taxed} />
          {error && <p role="alert" className="bg-madder p-3 text-sm font-semibold text-paper" data-testid="status-create-error">{error}</p>}
          {isPqSafe && <p className="bg-rose p-3 text-sm font-semibold">{t('PQ Safe cannot call contracts, so it cannot launch. Connect a standard wallet.', 'PQ Safe sözleşme çağıramaz, token açamaz. Standart bir cüzdan bağla.')}</p>}
          {canSign
            ? <button type="submit" className="btn btn-ink w-full" disabled={busy} data-testid="button-create">{busy ? t('Waiting for the chain…', 'Zincir bekleniyor…') : t('Launch on BSC Testnet', 'BSC Testnet’te başlat')}</button>
            : <Connect />}
        </form>
      </DialogContent>
    </Dialog>
  );
}
