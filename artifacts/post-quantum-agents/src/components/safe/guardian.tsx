// The guardian's side: ask for a new key on someone's wallet, signed only with a key file the user loads.
import { useState, type FormEvent } from 'react';
import { isAddress } from 'ethers';
import { fromBase64, toBase64 } from '@workspace/hub-protocol';
import { Field } from '@/components/field';
import { useLang } from '@/lib/i18n';
import { Keystore } from '@/lib/keystore-core';
import { confirm, testnetProvider } from '@/lib/onchain/account';
import { hashOfKey, parseSafe, readSafe, requestRotation, safeKeys, type SafeRecord } from '@/lib/onchain/safe';
import { testnetSigner } from '@/lib/onchain/signer';
import { code, useExplain } from '@/lib/safe-ui';

const reader = testnetProvider();

/**
 * Opens a guardian file, or a friend's own wallet backup when their wallet key is the guardian, in
 * memory only. Returns the keys it holds that may act as a guardian.
 */
async function guardianSeeds(json: string, passphrase: string): Promise<string[]> {
  const memory = new Map<string, string>();
  const store = new Keystore({
    get length() { return memory.size; }, key: (i) => [...memory.keys()][i] ?? null,
    getItem: (k) => memory.get(k) ?? null, setItem: (k, v) => { memory.set(k, v); }, removeItem: (k) => { memory.delete(k); },
  });
  await store.import(json, passphrase);
  const wallet = store.get('safe');
  const seeds = [store.get('guardian'), wallet ? parseSafe(wallet).seed : null].filter((s): s is string => !!s);
  if (!seeds.length) throw new Error('NO_GUARDIAN_KEY');
  return seeds;
}

export function GuardianDesk({ own }: { own: SafeRecord | null }) {
  const { t } = useLang();
  const explain = useExplain();
  const [form, setForm] = useState({ wallet: '', key: '', pass: '' });
  const [file, setFile] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const myKey = own ? toBase64(safeKeys(own.seed).publicKey) : null;

  const fail = (text: string) => setMessage({ ok: false, text });

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setMessage(null);
    if (!file) return;
    let newKeyHash: string;
    try {
      const key = fromBase64(form.key.trim());
      if (key.length !== 1952) throw new Error('length');
      newKeyHash = hashOfKey(key);
    } catch {
      return fail(t('Paste the owner’s new ML-DSA-65 public key.', 'Sahibin yeni ML-DSA-65 açık anahtarını yapıştır.'));
    }
    if (!isAddress(form.wallet.trim())) return fail(t('Enter the wallet contract address.', 'Cüzdan sözleşme adresini gir.'));
    setBusy(true);
    try {
      let seeds: string[];
      try {
        seeds = await guardianSeeds(file, form.pass);
      } catch {
        return fail(t('Wrong passphrase, or not a guardian file.', 'Parola yanlış ya da vasi dosyası değil.'));
      }
      const wallet = form.wallet.trim();
      const state = await readSafe(reader, wallet);
      if (!state.genuine) return fail(t('That address is not a current PQ Safe Wallet.', 'Bu adres güncel bir PQ Safe Wallet değil.'));
      const seed = seeds.find((s) => state.guardian === hashOfKey(safeKeys(s).publicKey));
      if (!seed) return fail(t('This key is not that wallet’s guardian.', 'Bu anahtar o cüzdanın vasisi değil.'));
      await confirm(reader, await requestRotation(await testnetSigner(), wallet, state, seed, newKeyHash));
      setMessage({ ok: true, text: t(`Requested. New key ${code(newKeyHash)} takes over after ${state.delay / 3600} h unless the owner cancels.`, `İstek gönderildi. Sahibi iptal etmezse yeni anahtar ${code(newKeyHash)} ${state.delay / 3600} saat sonra devralır.`) });
    } catch (err) {
      fail(explain(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      {myKey && (
        <div>
          <p className="max-w-[60ch]">{t('To be a friend’s guardian, send them your public key. It is safe to share.', 'Bir arkadaşının vasisi olmak için ona açık anahtarını gönder. Paylaşmak güvenlidir.')}</p>
          <button type="button" className="btn btn-line mt-2" onClick={() => void navigator.clipboard.writeText(myKey)} data-testid="button-copy-public-key">{t('Copy my public key', 'Açık anahtarımı kopyala')}</button>
        </div>
      )}
      <form onSubmit={submit} noValidate className="space-y-4">
        <p className="font-bold">{t('As a guardian: help someone who lost their key', 'Vasi olarak: anahtarını kaybedene yardım et')}</p>
        <Field id="g-wallet" label={t('Their wallet address', 'Cüzdan adresi')}><input id="g-wallet" className="field mono !text-sm" placeholder="0x…" value={form.wallet} onChange={set('wallet')} data-testid="input-recover-wallet" /></Field>
        <Field id="g-key" label={t('Their new public key', 'Yeni açık anahtarı')} hint={t('Get it from them directly, and confirm the request is really theirs.', 'Doğrudan ondan al ve isteğin gerçekten ona ait olduğunu doğrula.')}><textarea id="g-key" className="field mono !text-xs" rows={3} spellCheck={false} value={form.key} onChange={set('key')} data-testid="input-recover-key" /></Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block font-bold">{t('Guardian key file (.pqa-wallet.json)', 'Vasi anahtar dosyası (.pqa-wallet.json)')}
            <input type="file" accept="application/json,.json" className="mt-1 block w-full text-sm" data-testid="input-guardian-file" onChange={(e) => { const f = e.target.files?.[0]; if (f) void f.text().then(setFile); else setFile(null); }} />
          </label>
          {file && <Field id="g-pass" label={t('Guardian file passphrase', 'Vasi dosyası parolası')}><input id="g-pass" type="password" className="field" value={form.pass} onChange={set('pass')} data-testid="input-recover-pass" /></Field>}
        </div>
        <button type="submit" className="btn btn-ink" disabled={busy || !file} data-testid="button-request-rotate">{busy ? t('Working…', 'İşleniyor…') : t('Request the new key (needs a wallet for gas)', 'Yeni anahtarı iste (gas için cüzdan gerekir)')}</button>
        {!file && <p className="bg-saffron p-3 font-semibold" data-testid="status-guardian-nofile">{t('Load your guardian key file to sign. If your own wallet key is the guardian, load your encrypted wallet backup.', 'İmzalamak için vasi anahtar dosyanı yükle. Vasi kendi cüzdan anahtarınsa, şifreli cüzdan yedeğini yükle.')}</p>}
        {message && <p role="status" className={message.ok ? 'bg-teal p-3 font-semibold text-paper' : 'bg-madder p-3 font-semibold text-paper'} data-testid="status-guardian">{message.text}</p>}
      </form>
    </div>
  );
}
