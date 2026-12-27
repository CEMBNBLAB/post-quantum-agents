// Create the keys and deploy the wallet in one go, or prepare a new key to recover an existing one.
import { useState, type FormEvent } from 'react';
import { ZeroHash } from 'ethers';
import { bytesToHex, randomBytes } from '@noble/hashes/utils.js';
import { fromBase64 } from '@workspace/hub-protocol';
import { Field } from '@/components/field';
import { useLang } from '@/lib/i18n';
import { downloadJson } from '@/lib/download';
import { Keystore, MIN_PASSPHRASE } from '@/lib/keystore-core';
import { useKeys } from '@/lib/keys';
import { DAY, hashOfKey, safeKeys, type SafeRecord } from '@/lib/onchain/safe';
import { code, toWei } from '@/lib/safe-ui';

const newSeed = () => bytesToHex(randomBytes(32));

/** A guardian key in its own encrypted file, meant to live somewhere other than this device. */
async function createGuardianFile(passphrase: string): Promise<string> {
  const memory = new Map<string, string>();
  const store = new Keystore({
    get length() { return memory.size; }, key: (i) => [...memory.keys()][i] ?? null,
    getItem: (k) => memory.get(k) ?? null, setItem: (k, v) => { memory.set(k, v); }, removeItem: (k) => { memory.delete(k); },
  });
  await store.create(passphrase);
  const seed = newSeed();
  await store.set('guardian', seed);
  downloadJson(store.export(), 'guardian.pqa-wallet.json');
  return hashOfKey(safeKeys(seed).publicKey);
}

export function CreateSafe({ busy, onCreate }: { busy: boolean; onCreate: (record: SafeRecord | { recoverySeed: string }) => Promise<void> }) {
  const { t } = useLang();
  const { unlock } = useKeys();
  const [form, setForm] = useState({ funding: '0.003', limit: '0.001', daily: '0.002', delay: 2 * DAY, guardian: 'none', guardianKey: '', guardianPass: '' });
  const [guardianHash, setGuardianHash] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const set = (key: keyof typeof form) => (e: { target: { value: string } }) => { setForm((f) => ({ ...f, [key]: e.target.value })); if (key.startsWith('guardian')) setGuardianHash(null); };

  const makeGuardian = async () => {
    setError(null);
    if (form.guardianPass.length < MIN_PASSPHRASE) return setError(t(`The guardian passphrase needs at least ${MIN_PASSPHRASE} characters.`, `Vasi parolası en az ${MIN_PASSPHRASE} karakter olmalı.`));
    setGuardianHash(await createGuardianFile(form.guardianPass));
    setForm((f) => ({ ...f, guardianPass: '' }));
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const funding = toWei(form.funding);
    const limit = toWei(form.limit);
    const daily = toWei(form.daily);
    if (!funding || !limit || !daily || limit > daily) return setError(t('Enter amounts above zero, with the per-payment limit no larger than the 24 hour cap.', 'Sıfırdan büyük tutarlar gir; işlem limiti 24 saatlik tavandan büyük olmasın.'));
    let guardianKeyHash = ZeroHash;
    if (form.guardian === 'file') {
      if (!guardianHash) return setError(t('Download the guardian file first.', 'Önce vasi dosyasını indir.'));
      guardianKeyHash = guardianHash;
    } else if (form.guardian === 'key') {
      try {
        const key = fromBase64(form.guardianKey.trim());
        if (key.length !== 1952) throw new Error('length');
        guardianKeyHash = hashOfKey(key);
      } catch {
        return setError(t('That is not an ML-DSA-65 public key.', 'Bu bir ML-DSA-65 açık anahtarı değil.'));
      }
    }
    if (!(await unlock())) return;
    await onCreate({ v: 1, seed: newSeed(), limit: limit.toString(), periodLimit: daily.toString(), delay: Number(form.delay), guardianKeyHash, funding: funding.toString() });
  };

  return (
    <form onSubmit={submit} noValidate className="space-y-5">
      <p className="max-w-[60ch]">{t('This makes an ML-DSA-65 signing key and an ML-KEM-768 memo key in your browser, encrypts them with your passphrase, and deploys your own wallet contract on BSC Testnet. Your connected wallet pays gas and the starting balance.', 'Tarayıcında bir ML-DSA-65 imza anahtarı ve ML-KEM-768 not anahtarı üretilir, parolanla şifrelenir ve BSC Testnet’e kendi cüzdan sözleşmen kurulur. Gas ücretini ve başlangıç bakiyesini bağlı cüzdanın öder.')}</p>
      <div className="grid gap-5 sm:grid-cols-3">
        <Field id="s-funding" label={t('Move in (tBNB)', 'Aktarılacak (tBNB)')}><input id="s-funding" className="field mono" inputMode="decimal" value={form.funding} onChange={set('funding')} data-testid="input-safe-funding" /></Field>
        <Field id="s-limit" label={t('Limit per payment', 'İşlem başı limit')}><input id="s-limit" className="field mono" inputMode="decimal" value={form.limit} onChange={set('limit')} data-testid="input-safe-limit" /></Field>
        <Field id="s-daily" label={t('Cap per 24 hours', '24 saatlik tavan')}><input id="s-daily" className="field mono" inputMode="decimal" value={form.daily} onChange={set('daily')} data-testid="input-safe-daily" /></Field>
      </div>
      <div className="grid gap-5 sm:grid-cols-2">
        <Field id="s-guardian" label={t('Guardian recovery (optional)', 'Vasi ile kurtarma (isteğe bağlı)')} hint={t('A guardian can only ask for a new key. It can never spend.', 'Vasi yalnızca yeni anahtar isteyebilir. Asla harcayamaz.')}>
          <select id="s-guardian" className="field" value={form.guardian} onChange={set('guardian')} data-testid="select-safe-guardian">
            <option value="none">{t('No guardian', 'Vasi yok')}</option>
            <option value="file">{t('Make a guardian file', 'Vasi dosyası oluştur')}</option>
            <option value="key">{t('Use someone’s public key', 'Birinin açık anahtarını kullan')}</option>
          </select>
        </Field>
        <Field id="s-delay" label={t('Waiting period', 'Bekleme süresi')} hint={t('For guardian changes and for raising limits.', 'Vasi değişiklikleri ve limit artırma için.')}>
          <select id="s-delay" className="field" value={form.delay} onChange={set('delay')} data-testid="select-safe-delay">
            <option value={3600}>{t('1 hour (for trying it out)', '1 saat (denemek için)')}</option>
            <option value={DAY}>{t('24 hours', '24 saat')}</option>
            <option value={2 * DAY}>{t('48 hours', '48 saat')}</option>
            <option value={7 * DAY}>{t('7 days', '7 gün')}</option>
          </select>
        </Field>
      </div>
      {form.guardian === 'file' && (
        <div className="border-2 border-ink p-4">
          <Field id="s-gpass" label={t('Passphrase for the guardian file', 'Vasi dosyasının parolası')} hint={t('Give the file to a person you trust, or keep it offline. Not on this device.', 'Dosyayı güvendiğin birine ver ya da çevrimdışı sakla. Bu cihazda tutma.')}>
            <input id="s-gpass" type="password" autoComplete="new-password" className="field" value={form.guardianPass} onChange={set('guardianPass')} data-testid="input-guardian-pass" />
          </Field>
          <button type="button" className="btn btn-line mt-3" onClick={makeGuardian} data-testid="button-guardian-file">{t('Download the guardian file', 'Vasi dosyasını indir')}</button>
          {guardianHash && <p className="mono mt-2 text-sm">{t('Guardian key', 'Vasi anahtarı')} {code(guardianHash)}</p>}
        </div>
      )}
      {form.guardian === 'key' && (
        <Field id="s-gkey" label={t('Guardian’s ML-DSA-65 public key', 'Vasinin ML-DSA-65 açık anahtarı')}><textarea id="s-gkey" className="field mono !text-xs" rows={4} spellCheck={false} value={form.guardianKey} onChange={set('guardianKey')} data-testid="input-guardian-key" /></Field>
      )}
      {error && <p role="alert" className="bg-madder p-3 font-semibold text-paper">{error}</p>}
      <div className="flex flex-wrap items-center gap-4">
        <button type="submit" className="btn btn-ink" disabled={busy} data-testid="button-safe-create">{t('Create & deploy my PQ Safe Wallet', 'PQ Safe Wallet’ımı oluştur ve kur')}</button>
        <button type="button" className="link min-h-11" disabled={busy} data-testid="button-safe-recover"
          onClick={async () => { if (await unlock()) await onCreate({ recoverySeed: newSeed() }); }}>
          {t('Recover a wallet whose key I lost', 'Anahtarını kaybettiğim cüzdanı kurtar')}
        </button>
      </div>
    </form>
  );
}
