// Balance, receive, send, limits, pending guardian changes and activity of a deployed wallet.
import { useEffect, useState, type FormEvent } from 'react';
import { getAddress, hexlify, isAddress } from 'ethers';
import { handToVerify, type Handoff } from '@/lib/verify-handoff';
import QRCode from 'qrcode';
import { Link } from 'wouter';
import { ArrowUpRight, Check, Copy } from 'lucide-react';
import { Field } from '@/components/field';
import { useGetRelayStatus } from '@workspace/api-client-react';
import { Breaker } from '@/components/safe/breaker';
import { Tokens } from '@/components/safe/tokens';
import { useLang } from '@/lib/i18n';
import { submit, type RelayMode } from '@/lib/safe-relay';
import { exportBackup } from '@/lib/keys';
import { kemFields, openNote, sealNote } from '@/lib/notes';
import { TESTNET, confirm, testnetProvider } from '@/lib/onchain/account';
import {
  actionDigest, encodeSelfCall, hashOfKey, relayAction, relayCancel, relaySimple, safeKeys, signCancel, signSafeAction,
  type SafeRecord, type SafeState,
} from '@/lib/onchain/safe';
import { testnetSigner } from '@/lib/onchain/signer';
import { bnb, code, short, toWei } from '@/lib/safe-ui';
import { toBase64 } from '@workspace/hub-protocol';

const reader = testnetProvider();

interface Activity { hash: string; kind: 'send' | 'token' | 'topup' | 'policy' | 'guardian'; to?: string; value?: string; label?: string; memo?: string; at: number; status: 'pending' | 'done' | 'failed' }
const activityKey = (address: string) => `pqa-safe-activity-${address}`;
function loadActivity(address: string): Activity[] {
  try {
    const list = JSON.parse(localStorage.getItem(activityKey(address)) ?? '[]') as Activity[];
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

/** A memo is sealed to this wallet's own ML-KEM key and stays in this browser. */
const self = (seed: string) => ({ position: 0, publicKey: toBase64(safeKeys(seed).publicKey), ...kemFields(seed) });

function Memo({ activity, seed, address }: { activity: Activity; seed: string; address: string }) {
  const [text, setText] = useState<string | null>(null);
  const { t } = useLang();
  useEffect(() => {
    openNote(activity.memo!, seed, 0, address).then(setText, () => setText(''));
  }, [activity.memo, seed, address]);
  return <p className="text-sm">{text === '' ? t('Memo sealed with an earlier key', 'Not eski bir anahtarla mühürlü') : text}</p>;
}

function Receive({ address }: { address: string }) {
  const { t } = useLang();
  const [qr, setQr] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  useEffect(() => { void QRCode.toDataURL(address, { margin: 1, width: 220, color: { dark: '#320c1c', light: '#faeff2' } }).then(setQr); }, [address]);
  return (
    <div className="flex flex-wrap items-center gap-5">
      {qr && <img src={qr} width={180} height={180} alt={t('QR code of your wallet address', 'Cüzdan adresinin QR kodu')} data-testid="img-safe-qr" />}
      <div className="min-w-0 flex-1">
        <p className="font-bold">{t('Receive (BSC Testnet only)', 'Al (yalnızca BSC Testnet)')}</p>
        <p className="mono mt-1 select-all break-all text-sm" data-testid="text-safe-address">{address}</p>
        <button type="button" className="btn btn-line mt-3" onClick={() => navigator.clipboard.writeText(address).then(() => setCopied(true), () => {})}>
          <Copy className="size-5" />{copied ? t('Copied', 'Kopyalandı') : t('Copy address', 'Adresi kopyala')}
        </button>
      </div>
    </div>
  );
}

export function Dashboard({ record, state, busy, run, refresh, onForget }: {
  record: SafeRecord;
  state: SafeState;
  busy: boolean;
  run: (work: () => Promise<void>) => Promise<void>;
  refresh: () => Promise<void>;
  onForget: () => void;
}) {
  const { t } = useLang();
  const address = record.address!;
  const [activity, setActivity] = useState(() => loadActivity(address));
  const [form, setForm] = useState({ to: '', amount: '0.0005', memo: '', topup: '0.002', limit: '', daily: '' });
  const set = (key: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [key]: e.target.value }));
  const [proof, setProof] = useState<{ bytes: number; valid: boolean; hash?: string; handoff?: Handoff } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const relay = useGetRelayStatus();
  const sponsored = !!relay.data?.configured;
  const [choice, setChoice] = useState<RelayMode | null>(null);
  const mode: RelayMode = sponsored ? choice ?? (relay.data?.low ? 'wallet' : 'relayer') : 'wallet';

  const keyMatches = state.keyHash === hashOfKey(safeKeys(record.seed).publicKey);
  const left = state.periodLimit > state.periodSpent ? state.periodLimit - state.periodSpent : 0n;

  const save = (list: Activity[]) => {
    setActivity(list);
    try {
      localStorage.setItem(activityKey(address), JSON.stringify(list.slice(0, 30)));
    } catch {
      // History is a convenience; the chain is the record.
    }
  };

  /** Records a transaction, waits for it and refreshes. */
  const track = async (entry: Omit<Activity, 'at' | 'status'>) => {
    const item: Activity = { ...entry, at: Date.now(), status: 'pending' };
    const list = [item, ...loadActivity(address)];
    save(list);
    try {
      await confirm(reader, entry.hash);
      save(list.map((a) => (a.hash === entry.hash ? { ...a, status: 'done' } : a)));
    } catch (e) {
      save(list.map((a) => (a.hash === entry.hash ? { ...a, status: 'failed' } : a)));
      throw e;
    }
    await refresh();
  };

  const send = (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setProof(null);
    const amount = toWei(form.amount);
    if (!isAddress(form.to.trim()) || !amount) return setError(t('Enter a valid address and an amount above zero.', 'Geçerli bir adres ve sıfırdan büyük bir tutar gir.'));
    if (amount > state.limit) return setError(t('Over the per-payment limit. The contract would reject it.', 'İşlem başı limitin üstünde. Sözleşme reddederdi.'));
    if (state.periodLimit && amount > left) return setError(t('This would pass the 24 hour cap. The contract would reject it.', '24 saatlik tavan aşılır. Sözleşme reddederdi.'));
    if (amount > state.balance) return setError(t('The wallet does not hold that much.', 'Cüzdanda bu kadar bakiye yok.'));
    void run(async () => {
      const to = getAddress(form.to.trim());
      const signed = signSafeAction(record, state, to, amount);
      const handoff = { publicKey: toBase64(signed.publicKey), digest: hexlify(actionDigest(address, state.nonce, to, amount, '0x', signed.deadline)), signature: toBase64(signed.signature) };
      setProof({ bytes: signed.signature.length, valid: signed.valid, handoff });
      if (!signed.valid) throw new Error('BAD_SIGNATURE');
      const memo = form.memo.trim() ? await sealNote(form.memo.trim(), [self(record.seed)], address) : undefined;
      const hash = await submit(mode, { account: address, action: 'execute', target: to, value: amount.toString(), data: '0x' }, signed, (s) => relayAction(s, address, signed));
      setProof({ bytes: signed.signature.length, valid: true, hash, handoff });
      setForm((f) => ({ ...f, memo: '' }));
      await track({ hash, kind: 'send', to, value: amount.toString(), memo });
    });
  };

  const topUp = () => run(async () => {
    const amount = toWei(form.topup);
    if (!amount) return;
    const tx = await (await testnetSigner()).sendTransaction({ to: address, value: amount });
    await track({ hash: tx.hash, kind: 'topup', value: amount.toString() });
  });

  const selfCall = (data: string) => run(async () => {
    const signed = signSafeAction(record, state, address, 0n, data);
    const hash = await submit(mode, { account: address, action: 'execute', target: address, value: '0', data }, signed, (s) => relayAction(s, address, signed));
    await track({ hash, kind: 'policy' });
  });

  const changeLimits = (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const limit = toWei(form.limit);
    const daily = toWei(form.daily);
    if (!limit || !daily || limit > daily) return setError(t('Enter both limits; per payment cannot exceed the 24 hour cap.', 'İki limiti de gir; işlem limiti 24 saatlik tavanı aşamaz.'));
    void selfCall(encodeSelfCall('setLimits', [limit, daily]));
  };

  const simple = (name: 'executeRotate' | 'applyLimits', kind: Activity['kind']) => run(async () => {
    await track({ hash: await relaySimple(await testnetSigner(), address, name), kind });
  });

  const cancel = () => run(async () => {
    const signed = signCancel(address, state, record.seed);
    await track({ hash: await submit(mode, { account: address, action: 'cancelRotate' }, signed, (s) => relayCancel(s, address, signed)), kind: 'guardian' });
  });

  const kinds = { send: t('Sent', 'Gönderim'), token: t('Token sent', 'Token gönderimi'), topup: t('Top up', 'Bakiye ekleme'), policy: t('Policy change', 'Kural değişikliği'), guardian: t('Recovery', 'Kurtarma') };
  const statuses = { pending: t('waiting', 'bekliyor'), done: t('confirmed', 'onaylandı'), failed: t('failed', 'başarısız') };
  const when = (at: number) => new Date(at * 1000).toLocaleString();

  return (
    <div className="space-y-8" data-testid="card-safe-dashboard">
      {!keyMatches && (
        <p role="alert" className="bg-madder p-4 font-semibold text-paper">{t('The wallet on chain no longer uses the key in this browser. If you did not request this, move nothing and check with your guardian.', 'Zincirdeki cüzdan artık bu tarayıcıdaki anahtarı kullanmıyor. Bunu sen istemediysen vasinle görüş.')}</p>
      )}
      {state.pendingKey && (
        <div role="alert" className="border-2 border-ink bg-saffron p-4" data-testid="card-pending-rotation">
          <p className="display text-xl">{t('A guardian asked to replace your key', 'Vasi, anahtarını değiştirmek istiyor')}</p>
          <p className="mt-2">{t(`New key ${code(state.pendingKey)}. It takes over after ${when(state.pendingKeyReadyAt)} unless you cancel.`, `Yeni anahtar ${code(state.pendingKey)}. İptal etmezsen ${when(state.pendingKeyReadyAt)} sonrasında devralır.`)}</p>
          <div className="mt-3 flex flex-wrap gap-3">
            {keyMatches && <button type="button" className="btn btn-ink" disabled={busy} onClick={cancel} data-testid="button-cancel-rotate">{t('Cancel it', 'İptal et')}</button>}
            {state.now >= state.pendingKeyReadyAt && <button type="button" className="btn btn-line" disabled={busy} onClick={() => simple('executeRotate', 'guardian')} data-testid="button-execute-rotate">{t('Complete the change', 'Değişikliği tamamla')}</button>}
          </div>
        </div>
      )}

      <dl className="grid gap-4 sm:grid-cols-4">
        <div className="border-2 border-ink p-4 sm:col-span-2"><dt className="text-sm text-muted-foreground">{t('Balance (BSC Testnet)', 'Bakiye (BSC Testnet)')}</dt><dd className="display text-3xl" data-testid="text-safe-balance">{bnb(state.balance)}</dd></div>
        <div className="border-2 border-ink p-4"><dt className="text-sm text-muted-foreground">{t('Per payment', 'İşlem başı')}</dt><dd className="mono font-semibold">{bnb(state.limit)}</dd></div>
        <div className="border-2 border-ink p-4"><dt className="text-sm text-muted-foreground">{t('Used in 24 h', '24 saatte kullanılan')}</dt><dd className="mono font-semibold" data-testid="text-safe-used">{bnb(state.periodSpent)} / {bnb(state.periodLimit)}</dd></div>
      </dl>
      <p className="mono text-sm">{t('Your key', 'Anahtarın')} {code(state.keyHash)} · {state.guardian ? `${t('guardian', 'vasi')} ${code(state.guardian)} · ${state.delay / 3600} h` : t('no guardian', 'vasi yok')} · <a className="link" href={`${TESTNET.explorer}/address/${address}`} target="_blank" rel="noopener noreferrer">BscScan</a></p>

      <Receive address={address} />

      <div className="flex flex-wrap items-center justify-between gap-3 bg-rose p-4" data-testid="card-studio-link">
        <p className="max-w-[55ch]">{state.version >= 4
          ? t('Let a bot pay within limits you set, with its own post-quantum key and a kill switch.', 'Bir bot, kendi post-quantum anahtarıyla senin sınırların içinde ödesin; istediğinde tek tuşla durdur.')
          : t('This wallet predates agents. Agent Studio can deploy a second wallet with the same key, leaving this one as it is.', 'Bu cüzdan ajanlardan önce kuruldu. Ajan Stüdyosu, buna dokunmadan aynı anahtarla ikinci bir cüzdan kurabilir.')}</p>
        <Link href="/agent" className="btn btn-ink" data-testid="link-wallet-studio">{t('Open Agent Studio', 'Ajan Stüdyosu’nu aç')}</Link>
      </div>

      <fieldset className="border-2 border-ink p-4" data-testid="card-relay-mode">
        <legend className="px-2 font-bold">{t('Who pays the gas?', 'Gas ücretini kim öder?')}</legend>
        <div className="flex flex-wrap gap-2">
          {([['relayer', t('Gasless Relayer (No MetaMask)', 'Gazsız Aktarıcı (MetaMask yok)')], ['wallet', t('Self-Relay (MetaMask)', 'Kendin Aktar (MetaMask)')]] as const).map(([value, label]) => (
            <label key={value} className={`flex min-h-11 cursor-pointer items-center gap-2 border-2 border-ink px-3 font-bold has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-50 ${mode === value ? 'bg-ink text-paper' : ''}`}>
              <input type="radio" name="relay-mode" checked={mode === value} disabled={value === 'relayer' && !sponsored} onChange={() => setChoice(value)} data-testid={`radio-relay-${value}`} />{label}
            </label>
          ))}
        </div>
        <p className="mt-2 text-sm" data-testid="text-relay-status">
          {sponsored ? t('The relayer pays testnet gas for your signed actions, within daily limits. It cannot change what you signed.', 'Aktarıcı, günlük sınırlar içinde imzaladığın işlemlerin testnet gas ücretini öder. İmzaladığını değiştiremez.')
            : relay.isPending ? t('Checking the relayer…', 'Aktarıcı kontrol ediliyor…')
              : t('Gasless relaying is not set up on this server yet, so your browser wallet relays and pays gas.', 'Gazsız aktarım bu sunucuda henüz kurulu değil; işlemi tarayıcı cüzdanın iletir ve gas öder.')}
        </p>
      </fieldset>

      <section>
        <h3 className="display text-2xl">{t('Send tBNB', 'tBNB gönder')}</h3>
        <form onSubmit={send} noValidate className="mt-4 space-y-4">
          <Field id="d-to" label={t('To', 'Alıcı')}><input id="d-to" className="field mono !text-sm" placeholder="0x…" spellCheck={false} value={form.to} onChange={set('to')} data-testid="input-safe-to" /></Field>
          <div className="grid gap-4 sm:grid-cols-[1fr_2fr]">
            <Field id="d-amount" label={t('Amount (tBNB)', 'Tutar (tBNB)')}><input id="d-amount" className="field mono" inputMode="decimal" value={form.amount} onChange={set('amount')} data-testid="input-safe-amount" /></Field>
            <Field id="d-memo" label={t('Private memo (encrypted, this browser only)', 'Özel not (şifreli, yalnızca bu tarayıcıda)')}><input id="d-memo" className="field" maxLength={120} value={form.memo} onChange={set('memo')} data-testid="input-safe-memo" /></Field>
          </div>
          <button type="submit" className="btn btn-ink" disabled={busy || !keyMatches} data-testid="button-safe-send">{t('Sign with ML-DSA-65 and send', 'ML-DSA-65 ile imzala ve gönder')}</button>
        </form>
        {error && <p role="alert" className="mt-3 bg-madder p-3 font-semibold text-paper" data-testid="status-safe-send-error">{error}</p>}
        {proof && (
          <p role="status" className="mt-3 flex flex-wrap items-center gap-2 border-2 border-ink p-3" data-testid="status-safe-proof">
            <Check className="size-5 text-teal" aria-hidden="true" />
            {t(`ML-DSA-65 signature, ${proof.bytes} bytes, ${proof.valid ? 'verified in your browser' : 'INVALID'}.`, `ML-DSA-65 imzası, ${proof.bytes} bayt, ${proof.valid ? 'tarayıcında doğrulandı' : 'GEÇERSİZ'}.`)}
            {proof.hash && <a className="link inline-flex items-center gap-1" href={`${TESTNET.explorer}/tx/${proof.hash}`} target="_blank" rel="noopener noreferrer">{short(proof.hash)}<ArrowUpRight className="size-4" /></a>}
            {proof.handoff && <Link href="/verify" className="btn btn-line" onClick={() => handToVerify(proof.handoff!)} data-testid="link-verify-signature">{t('Verify this signature on /verify', 'Bu imzayı /verify’da doğrula')}</Link>}
          </p>
        )}
      </section>

      <Tokens record={record} state={state} busy={busy} run={run} mode={mode} keyMatches={keyMatches}
        onSent={(hash, to, label) => track({ hash, kind: 'token', to, label })}
        onPolicy={(data) => selfCall(data)}
        onApply={(token) => run(async () => { await track({ hash: await relaySimple(await testnetSigner(), address, 'applyTokenLimits', [token]), kind: 'policy' }); })} />

      <Breaker record={record} state={state} mode={mode} busy={busy} run={run} keyMatches={keyMatches} selfCall={selfCall} onSent={(hash) => track({ hash, kind: 'policy' })} />

      <section>
        <h3 className="display text-2xl">{t('Recent activity', 'Son hareketler')}</h3>
        <p className="text-sm text-muted-foreground">{t('What this browser sent. BscScan shows everything, including incoming transfers.', 'Bu tarayıcıdan gönderilenler. Gelenler dahil tümü BscScan’de görünür.')}</p>
        {activity.length === 0 ? <p className="mt-2">{t('Nothing yet.', 'Henüz yok.')}</p> : (
          <ul className="mt-3 border-t border-ink/40" data-testid="list-safe-activity">
            {activity.map((a) => (
              <li key={a.hash} className="border-b border-ink/40 py-2">
                <p className="flex flex-wrap items-center justify-between gap-2">
                  <span><b>{kinds[a.kind]}</b> {a.value && <span className="mono text-sm">{bnb(BigInt(a.value))}</span>}{a.label && <span className="mono text-sm">{a.label}</span>} {a.to && <span className="mono text-sm">→ {short(a.to)}</span>} · {statuses[a.status]}</span>
                  <a className="link mono inline-flex min-h-11 items-center gap-1 text-sm" href={`${TESTNET.explorer}/tx/${a.hash}`} target="_blank" rel="noopener noreferrer">{short(a.hash)}<ArrowUpRight className="size-4" /></a>
                </p>
                {a.memo && <Memo activity={a} seed={record.seed} address={address} />}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="space-y-4">
        <h3 className="display text-2xl">{t('Limits and backup', 'Limitler ve yedek')}</h3>
        <form onSubmit={changeLimits} noValidate className="flex flex-wrap items-end gap-4">
          <Field id="d-limit" label={t('New per payment', 'Yeni işlem limiti')}><input id="d-limit" className="field mono" inputMode="decimal" value={form.limit} onChange={set('limit')} data-testid="input-new-limit" /></Field>
          <Field id="d-daily" label={t('New 24 h cap', 'Yeni 24 saat tavanı')}><input id="d-daily" className="field mono" inputMode="decimal" value={form.daily} onChange={set('daily')} data-testid="input-new-daily" /></Field>
          <button type="submit" className="btn btn-line" disabled={busy || !keyMatches} data-testid="button-set-limits">{t('Change limits', 'Limitleri değiştir')}</button>
        </form>
        <p className="text-sm text-muted-foreground">{t('Lowering applies at once. Raising waits for your waiting period.', 'Düşürmek hemen geçerli olur. Yükseltmek bekleme süresine tabidir.')}</p>
        {state.limitsReadyAt > 0 && (
          <div className="bg-rose p-4" data-testid="card-pending-limits">
            <p>{t(`Raise to ${bnb(state.pendingLimit)} per payment, ${bnb(state.pendingPeriodLimit)} per day, possible after ${when(state.limitsReadyAt)}. If you did not ask for this, lower your limits now to cancel it.`, `İşlem başı ${bnb(state.pendingLimit)}, günlük ${bnb(state.pendingPeriodLimit)} artışı ${when(state.limitsReadyAt)} sonrasında uygulanabilir. Bunu sen istemediysen iptal için limitlerini düşür.`)}</p>
            {state.now >= state.limitsReadyAt && <button type="button" className="btn btn-ink mt-3" disabled={busy} onClick={() => simple('applyLimits', 'policy')}>{t('Apply the new limits', 'Yeni limitleri uygula')}</button>}
          </div>
        )}
        <div className="flex flex-wrap items-end gap-4">
          <Field id="d-topup" label={t('Top up (tBNB)', 'Bakiye ekle (tBNB)')}><input id="d-topup" className="field mono" inputMode="decimal" value={form.topup} onChange={set('topup')} data-testid="input-safe-topup" /></Field>
          <button type="button" className="btn btn-line" disabled={busy} onClick={topUp} data-testid="button-safe-topup">{t('Add from my wallet', 'Cüzdanımdan ekle')}</button>
          <button type="button" className="btn btn-line" onClick={exportBackup} data-testid="button-safe-backup">{t('Download encrypted backup', 'Şifreli yedeği indir')}</button>
        </div>
        <div className="flex flex-wrap gap-4">
          {state.guardian && keyMatches && <button type="button" className="link min-h-11" disabled={busy} onClick={() => { if (window.confirm(t('Remove the guardian? A lost key could then never be recovered.', 'Vasi kaldırılsın mı? Kaybedilen anahtar bir daha kurtarılamaz.'))) void selfCall(encodeSelfCall('removeGuardian')); }} data-testid="button-remove-guardian">{t('Remove guardian', 'Vasiyi kaldır')}</button>}
          <button type="button" className="link min-h-11" disabled={busy} onClick={onForget}>{t('Remove from this browser', 'Bu tarayıcıdan sil')}</button>
        </div>
      </section>
    </div>
  );
}


