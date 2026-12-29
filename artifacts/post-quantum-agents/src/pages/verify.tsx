// Check things yourself: an ML-DSA-65 signature, or whether a testnet contract runs the published code.
import { useEffect, useState, type FormEvent } from 'react';
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';
import { getBytes, isAddress, keccak256, toUtf8Bytes } from 'ethers';
import { Check, X } from 'lucide-react';
import { fromBase64, toBase64 } from '@workspace/hub-protocol';
import { Block } from '@/components/mua-shared';
import { Field } from '@/components/field';
import { AllDocs } from '@/components/all-docs';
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
    t('Verify a signature or contract | Post-Quantum Agents', 'İmza ya da sözleşme doğrula | Post-Quantum Agents', '验证签名或合约 | Post-Quantum Agents'),
    t('Verify an ML-DSA-65 signature and check a BSC Testnet contract’s bytecode against the published source.', 'ML-DSA-65 imzasını doğrula, BSC Testnet sözleşmesinin kodunu yayımlanan kaynakla karşılaştır.', '验证 ML-DSA-65 签名，并将 BSC 测试网合约的字节码与已发布的源代码进行比对。'),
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
        return setSigResult({ ok: false, text: t(`ML-DSA-65 needs a 1952 byte key and a 3309 byte signature; got ${key.length} and ${signature.length}.`, `ML-DSA-65 için 1952 baytlık anahtar ve 3309 baytlık imza gerekir; gelen: ${key.length} ve ${signature.length}.`, `ML-DSA-65 需要 1952 字节的密钥和 3309 字节的签名；实际收到 ${key.length} 和 ${signature.length}。`) });
      }
      const valid = ml_dsa65.verify(signature, message, key);
      setSigResult({ ok: valid, text: valid ? t(`Valid signature. Key hash ${keccak256(key)}`, `Geçerli imza. Anahtar özeti ${keccak256(key)}`, `签名有效。密钥哈希 ${keccak256(key)}`) : t('Invalid: this key did not sign this message.', 'Geçersiz: bu anahtar bu mesajı imzalamamış.', '无效：此密钥未签署此消息。') });
    } catch {
      setSigResult({ ok: false, text: t('Could not read the input. Use hex or base64.', 'Girdi okunamadı. Hex ya da base64 kullan.', '无法读取输入。请使用十六进制或 base64。') });
    }
  };

  const checkCode = async (e?: FormEvent) => {
    e?.preventDefault();
    setCodeResult(null);
    if (!isAddress(address.trim())) return setCodeResult({ ok: false, text: t('Enter a contract address.', 'Bir sözleşme adresi gir.', '请输入合约地址。') });
    setBusy(true);
    try {
      const code = await reader.getCode(address.trim());
      if (code === '0x') return setCodeResult({ ok: false, text: t('No contract at this address on BSC Testnet.', 'BSC Testnet’te bu adreste sözleşme yok.', 'BSC 测试网上此地址没有合约。') });
      const found = await identify(code);
      setCodeResult(found
        ? { ok: true, text: t(`Matches ${found.name} (${found.source}). Code hash ${keccak256(code)}`, `${found.name} ile aynı (${found.source}). Kod özeti ${keccak256(code)}`, `${found.name}（${found.source}）匹配。代码哈希 ${keccak256(code)}`) }
        : { ok: false, text: t(`Does not match any published contract. Code hash ${keccak256(code)}`, `Yayımlanan hiçbir sözleşmeyle eşleşmiyor. Kod özeti ${keccak256(code)}`, `与任何已发布的合约都不匹配。代码哈希 ${keccak256(code)}`) });
    } catch {
      setCodeResult({ ok: false, text: t('BSC Testnet did not answer. Try again.', 'BSC Testnet yanıt vermedi. Yeniden dene.', 'BSC 测试网未响应。请重试。') });
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div className="border-b-2 border-ink bg-rose">
        <div className="wrap py-12">
          <AllDocs />
          <h1 className="display text-4xl sm:text-6xl">{t('Verify it yourself.', 'Kendin doğrula.', '亲自验证。')}</h1>
          <p className="mt-4 max-w-[60ch] leading-relaxed">{t('Everything here runs in your browser. No account, no wallet.', 'Buradaki her şey tarayıcında çalışır. Hesap ve cüzdan gerekmez.', '此处所有操作都在你的浏览器中运行。无需账户或钱包。')} <a className="link" href={REPO} target="_blank" rel="noopener noreferrer">{t('Read the source', 'Kaynağı incele', '查看源代码')}</a></p>
        </div>
      </div>
      <div className="wrap max-w-[56rem] py-6">
        <Block title={t('ML-DSA-65 signature', 'ML-DSA-65 imzası', 'ML-DSA-65 签名')}>
          <form onSubmit={verify} noValidate className="space-y-4">
            <label className="mb-4 block text-sm font-bold">{t('Paste a signed bundle (from the wallet or the extension)', 'İmzalı paketi yapıştır (cüzdandan ya da eklentiden)', '粘贴已签名的数据包（来自钱包或扩展程序）')}
              <textarea className="field mono mt-1 !text-xs" rows={2} spellCheck={false} value="" data-testid="input-verify-bundle"
                onChange={(e) => { const b = parseBundle(e.target.value); if (b) { setSig({ mode: 'hex', key: b.publicKey, message: b.digest, signature: b.signature }); setSigResult(null); } }} />
            </label>
            <Field id="v-key" label={t('Public key (hex or base64)', 'Açık anahtar (hex ya da base64)', '公钥（十六进制或 base64）')}><textarea id="v-key" className="field mono !text-xs" rows={4} spellCheck={false} value={sig.key} onChange={set('key')} data-testid="input-verify-key" /></Field>
            <Field id="v-mode" label={t('The signed message is', 'İmzalanan mesaj', '被签名的消息是')}>
              <select id="v-mode" className="field" value={sig.mode} onChange={set('mode')}>
                <option value="hex">{t('Bytes or a digest (hex or base64)', 'Bayt ya da özet (hex veya base64)', '字节或摘要（十六进制或 base64）')}</option>
                <option value="text">{t('Text (UTF-8)', 'Metin (UTF-8)', '文本（UTF-8）')}</option>
              </select>
            </Field>
            <Field id="v-msg" label={t('Message', 'Mesaj', '消息')} hint={t('Vault and wallet actions sign a 32 byte digest with an empty context.', 'Kasa ve cüzdan işlemleri, boş bağlamla 32 baytlık özet imzalar.', '金库和钱包操作会使用空上下文对 32 字节摘要进行签名。')}><textarea id="v-msg" className="field mono !text-xs" rows={2} spellCheck={false} value={sig.message} onChange={set('message')} data-testid="input-verify-message" /></Field>
            <Field id="v-sig" label={t('Signature (hex or base64)', 'İmza (hex ya da base64)', '签名（十六进制或 base64）')}><textarea id="v-sig" className="field mono !text-xs" rows={5} spellCheck={false} value={sig.signature} onChange={set('signature')} data-testid="input-verify-signature" /></Field>
            <div className="flex flex-wrap gap-4">
              <button type="submit" className="btn btn-ink" data-testid="button-verify-signature">{t('Verify', 'Doğrula', '验证')}</button>
              <button type="button" className="link min-h-11" onClick={sample} data-testid="button-verify-sample">{t('Fill in an example', 'Örnek doldur', '填入示例')}</button>
            </div>
          </form>
          {sigResult && <Result ok={sigResult.ok}>{sigResult.text}</Result>}
        </Block>
        <Block title={t('Contract bytecode', 'Sözleşme kodu', '合约字节码')}>
          <p className="max-w-[60ch]">{t('Compares the code running at a BSC Testnet address with the contracts this site publishes, byte for byte. It says which code runs, not who the members are or whether the code is safe.', 'BSC Testnet adresinde çalışan kodu sitenin yayımladığı sözleşmelerle bayt bayt karşılaştırır. Hangi kodun çalıştığını söyler; üyeleri ya da kodun güvenli olup olmadığını değil.', '逐字节比对 BSC 测试网地址上运行的代码与本站发布的合约。此操作会显示正在运行的代码，但不会显示成员身份，也不会判断代码是否安全。')}</p>
          <form onSubmit={checkCode} noValidate className="mt-4 flex flex-col gap-2 sm:flex-row">
            <label htmlFor="v-address" className="sr-only">{t('Contract address', 'Sözleşme adresi', '合约地址')}</label>
            <input id="v-address" className="field mono min-w-0 flex-1 !text-sm" placeholder="0x…" value={address} onChange={(e) => { setAddress(e.target.value); setCodeResult(null); }} data-testid="input-verify-address" />
            <button type="submit" className="btn btn-ink" disabled={busy} data-testid="button-verify-code">{busy ? t('Checking…', 'Kontrol ediliyor…', '正在检查…') : t('Check the code', 'Kodu kontrol et', '检查代码')}</button>
          </form>
          <button type="button" className="link mt-2 min-h-11 text-left text-sm" onClick={() => { setAddress('0xE3a23153AA3BCFbc8b0f0cd887E5a9819A1fa00C'); setCodeResult(null); }} data-testid="button-verify-fill-v6">
            {t('Fill verified Mua v6 BSC Testnet vault (0xE3a2…a00C)', 'Doğrulanmış Mua v6 BSC Testnet kasasını doldur (0xE3a2…a00C)', '填入已验证的 Mua v6 BSC 测试网金库（0xE3a2…a00C）')}
          </button>
          {codeResult && <Result ok={codeResult.ok}>{codeResult.text}</Result>}
          <p className="mt-3 text-sm"><a className="link" href={TESTNET.explorer} target="_blank" rel="noopener noreferrer">BscScan Testnet</a></p>
        </Block>
      </div>
    </>
  );
}
