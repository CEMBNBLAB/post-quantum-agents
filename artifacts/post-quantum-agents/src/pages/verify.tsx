// Check things yourself: an ML-DSA-65 signature, or whether a testnet contract runs the published code.
import { useEffect, useState, type FormEvent } from 'react';
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';
import { getBytes, isAddress, keccak256, toUtf8Bytes } from 'ethers';
import { Check, X } from 'lucide-react';
import { fromBase64, toBase64 } from '@workspace/hub-protocol';
import { Block } from '@/components/mua-shared';
import { Field } from '@/components/field';
import { useLang, usePageMeta } from '@/lib/i18n';
import { TESTNET, testnetProvider } from '@/lib/onchain/account';
import { identify } from '@/lib/onchain/published';
import { parseBundle, takeHandoff } from '@/lib/verify-handoff';
import { cn } from '@/lib/utils';

const reader = testnetProvider();
export const REPO = 'https://github.com/CEMBNBLAB/post-quantum-agents';

/** Accepts hex (with or without 0x) or base64. */
function decode(text: string): Uint8Array {
  const clean = text.replace(/\s+/g, '');
  const hex = clean.startsWith('0x') ? clean.slice(2) : clean;
  if (/^[0-9a-fA-F]+$/.test(hex) && hex.length % 2 === 0) return getBytes('0x' + hex);
  return fromBase64(clean);
}

function Result({ ok, children }: { ok: boolean; children: string }) {
  return (
    <p role="status" className={cn('mt-4 flex items-start gap-3 p-4 font-bold text-paper', ok ? 'bg-teal' : 'bg-madder')} data-testid="status-verify">
      {ok ? <Check className="size-5 shrink-0" /> : <X className="size-5 shrink-0" />}<span className="break-all">{children}</span>
    </p>
  );
}

export default function VerifyPage() {
  const { t } = useLang();
  usePageMeta(
    t('Verify a signature or contract | Post-Quantum Agents', 'İmza ya da sözleşme doğrula | Post-Quantum Agents'),
    t('Verify an ML-DSA-65 signature and check a BSC Testnet contract’s bytecode against the published source.', 'ML-DSA-65 imzasını doğrula, BSC Testnet sözleşmesinin kodunu yayımlanan kaynakla karşılaştır.'),
  );
  const [sig, setSig] = useState(() => {
    const handed = takeHandoff();
    return { key: handed?.publicKey ?? '', message: handed?.digest ?? '', signature: handed?.signature ?? '', mode: 'hex' as 'hex' | 'text' };
  });
  const [sigResult, setSigResult] = useState<{ ok: boolean; text: string } | null>(null);
  // A registry entry links here with the address to check.
  const [address, setAddress] = useState(() => new URLSearchParams(window.location.search).get('address') ?? '');
  const [codeResult, setCodeResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: 'key' | 'message' | 'signature' | 'mode') => (e: { target: { value: string } }) => { setSig((s) => ({ ...s, [k]: e.target.value })); setSigResult(null); };

  useEffect(() => {
    if (address) void checkCode();
    // Only for the address in the link.
  }, []);

  const sample = () => {
    const keys = ml_dsa65.keygen();
    const message = 'Pay 0.001 tBNB to Mua';
    setSig({ mode: 'text', message, key: toBase64(keys.publicKey), signature: toBase64(ml_dsa65.sign(toUtf8Bytes(message), keys.secretKey)) });
    setSigResult(null);
  };

  const verify = (e: FormEvent) => {
    e.preventDefault();
    try {
      const key = decode(sig.key);
      const signature = decode(sig.signature);
      const message = sig.mode === 'text' ? toUtf8Bytes(sig.message) : decode(sig.message);
      if (key.length !== 1952 || signature.length !== 3309) {
        return setSigResult({ ok: false, text: t(`ML-DSA-65 needs a 1952 byte key and a 3309 byte signature; got ${key.length} and ${signature.length}.`, `ML-DSA-65 için 1952 baytlık anahtar ve 3309 baytlık imza gerekir; gelen: ${key.length} ve ${signature.length}.`) });
      }
      const valid = ml_dsa65.verify(signature, message, key);
      setSigResult({ ok: valid, text: valid ? t(`Valid signature. Key hash ${keccak256(key)}`, `Geçerli imza. Anahtar özeti ${keccak256(key)}`) : t('Invalid: this key did not sign this message.', 'Geçersiz: bu anahtar bu mesajı imzalamamış.') });
    } catch {
      setSigResult({ ok: false, text: t('Could not read the input. Use hex or base64.', 'Girdi okunamadı. Hex ya da base64 kullan.') });
    }
  };

  const checkCode = async (e?: FormEvent) => {
    e?.preventDefault();
    setCodeResult(null);
    if (!isAddress(address.trim())) return setCodeResult({ ok: false, text: t('Enter a contract address.', 'Bir sözleşme adresi gir.') });
    setBusy(true);
    try {
      const code = await reader.getCode(address.trim());
      if (code === '0x') return setCodeResult({ ok: false, text: t('No contract at this address on BSC Testnet.', 'BSC Testnet’te bu adreste sözleşme yok.') });
      const found = await identify(code);
      setCodeResult(found
        ? { ok: true, text: t(`Matches ${found.name} (${found.source}). Code hash ${keccak256(code)}`, `${found.name} ile aynı (${found.source}). Kod özeti ${keccak256(code)}`) }
        : { ok: false, text: t(`Does not match any published contract. Code hash ${keccak256(code)}`, `Yayımlanan hiçbir sözleşmeyle eşleşmiyor. Kod özeti ${keccak256(code)}`) });
    } catch {
      setCodeResult({ ok: false, text: t('BSC Testnet did not answer. Try again.', 'BSC Testnet yanıt vermedi. Yeniden dene.') });
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div className="border-b-2 border-ink bg-rose">
        <div className="wrap py-12">
          <h1 className="display text-4xl sm:text-6xl">{t('Verify it yourself.', 'Kendin doğrula.')}</h1>
          <p className="mt-4 max-w-[60ch] leading-relaxed">{t('Everything here runs in your browser. No account, no wallet.', 'Buradaki her şey tarayıcında çalışır. Hesap ve cüzdan gerekmez.')} <a className="link" href={REPO} target="_blank" rel="noopener noreferrer">{t('Read the source', 'Kaynağı incele')}</a></p>
        </div>
      </div>
      <div className="wrap max-w-[56rem] py-6">
        <Block title={t('ML-DSA-65 signature', 'ML-DSA-65 imzası')}>
          <form onSubmit={verify} noValidate className="space-y-4">
            <label className="mb-4 block text-sm font-bold">{t('Paste a signed bundle (from the wallet or the extension)', 'İmzalı paketi yapıştır (cüzdandan ya da eklentiden)')}
              <textarea className="field mono mt-1 !text-xs" rows={2} spellCheck={false} value="" data-testid="input-verify-bundle"
                onChange={(e) => { const b = parseBundle(e.target.value); if (b) { setSig({ mode: 'hex', key: b.publicKey, message: b.digest, signature: b.signature }); setSigResult(null); } }} />
            </label>
            <Field id="v-key" label={t('Public key (hex or base64)', 'Açık anahtar (hex ya da base64)')}><textarea id="v-key" className="field mono !text-xs" rows={4} spellCheck={false} value={sig.key} onChange={set('key')} data-testid="input-verify-key" /></Field>
            <Field id="v-mode" label={t('The signed message is', 'İmzalanan mesaj')}>
              <select id="v-mode" className="field" value={sig.mode} onChange={set('mode')}>
                <option value="hex">{t('Bytes or a digest (hex or base64)', 'Bayt ya da özet (hex veya base64)')}</option>
                <option value="text">{t('Text (UTF-8)', 'Metin (UTF-8)')}</option>
              </select>
            </Field>
            <Field id="v-msg" label={t('Message', 'Mesaj')} hint={t('Vault and wallet actions sign a 32 byte digest with an empty context.', 'Kasa ve cüzdan işlemleri, boş bağlamla 32 baytlık özet imzalar.')}><textarea id="v-msg" className="field mono !text-xs" rows={2} spellCheck={false} value={sig.message} onChange={set('message')} data-testid="input-verify-message" /></Field>
            <Field id="v-sig" label={t('Signature (hex or base64)', 'İmza (hex ya da base64)')}><textarea id="v-sig" className="field mono !text-xs" rows={5} spellCheck={false} value={sig.signature} onChange={set('signature')} data-testid="input-verify-signature" /></Field>
            <div className="flex flex-wrap gap-4">
              <button type="submit" className="btn btn-ink" data-testid="button-verify-signature">{t('Verify', 'Doğrula')}</button>
              <button type="button" className="link min-h-11" onClick={sample} data-testid="button-verify-sample">{t('Fill in an example', 'Örnek doldur')}</button>
            </div>
          </form>
          {sigResult && <Result ok={sigResult.ok}>{sigResult.text}</Result>}
        </Block>
        <Block title={t('Contract bytecode', 'Sözleşme kodu')}>
          <p className="max-w-[60ch]">{t('Compares the code running at a BSC Testnet address with the contracts this site publishes, byte for byte. It says which code runs, not who the members are or whether the code is safe.', 'BSC Testnet adresinde çalışan kodu sitenin yayımladığı sözleşmelerle bayt bayt karşılaştırır. Hangi kodun çalıştığını söyler; üyeleri ya da kodun güvenli olup olmadığını değil.')}</p>
          <form onSubmit={checkCode} noValidate className="mt-4 flex flex-col gap-2 sm:flex-row">
            <label htmlFor="v-address" className="sr-only">{t('Contract address', 'Sözleşme adresi')}</label>
            <input id="v-address" className="field mono min-w-0 flex-1 !text-sm" placeholder="0x…" value={address} onChange={(e) => { setAddress(e.target.value); setCodeResult(null); }} data-testid="input-verify-address" />
            <button type="submit" className="btn btn-ink" disabled={busy} data-testid="button-verify-code">{busy ? t('Checking…', 'Kontrol ediliyor…') : t('Check the code', 'Kodu kontrol et')}</button>
          </form>
          {codeResult && <Result ok={codeResult.ok}>{codeResult.text}</Result>}
          <p className="mt-3 text-sm"><a className="link" href={TESTNET.explorer} target="_blank" rel="noopener noreferrer">BscScan Testnet</a></p>
        </Block>
      </div>
    </>
  );
}
