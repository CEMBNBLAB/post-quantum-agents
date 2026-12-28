// Dual post-quantum keys (ML-DSA-65 and an optional SLH-DSA cold key) and the agent strike circuit breaker.
// The cold key's secret never comes here: its holder signs a shown digest offline and pastes the signature.
import { useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { getBytes, hexlify, ZeroHash, type Signer } from 'ethers';
import { ShieldAlert, ShieldCheck } from 'lucide-react';
import { Field } from '@/components/field';
import { useLang } from '@/lib/i18n';
import { testnetProvider } from '@/lib/onchain/account';
import {
  cancelUnfreezeDigest, coldProofDigest, encodeSelfCall, readBreaker, relayColdAction, relayRequestUnfreeze, relaySimple, relayUnfreeze, signRequestUnfreeze, signUnfreeze,
  slhMaxStrikesDigest, slhRotateKeyDigest, unfreezeDigest, type SafeRecord, type SafeState, type SignedBreaker,
} from '@/lib/onchain/safe';
import { testnetSigner } from '@/lib/onchain/signer';
import { submit, type RelayMode } from '@/lib/safe-relay';
import { code } from '@/lib/safe-ui';

const reader = testnetProvider();

/** Hex or base64 of a signature made somewhere else; null if it is neither. */
function bytesFrom(text: string): Uint8Array | null {
  const s = text.replace(/\s+/g, '');
  try {
    if (/^0x([0-9a-f]{2})+$/i.test(s)) return getBytes(s);
    return Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}

/** Shows what the cold key must sign, checks the pasted signature in the browser, then hands it on. */
function ColdSign({ id, slhKey, now, busy, digestFor, send }: {
  id: string;
  slhKey: string;
  now: number;
  busy: boolean;
  digestFor: (deadline: number) => Uint8Array;
  send: (signed: SignedBreaker) => Promise<void>;
}) {
  const { t, lang } = useLang();
  const [offline, setOffline] = useState<{ deadline: number; digest: string } | null>(null);
  const [cold, setCold] = useState({ publicKey: '', signature: '' });
  const [error, setError] = useState<string | null>(null);

  const submitCold = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const publicKey = bytesFrom(cold.publicKey);
    const signature = bytesFrom(cold.signature);
    if (publicKey?.length !== 32 || signature?.length !== 7856) return setError(t('Paste the 32-byte public key and the 7,856-byte signature, as hex or base64.', '32 baytlık açık anahtarı ve 7.856 baytlık imzayı onaltılık ya da base64 olarak yapıştır.'));
    if (hexlify(publicKey) !== slhKey) return setError(t('That is not the cold key set on this wallet.', 'Bu, cüzdanda ayarlı soğuk anahtar değil.'));
    const { slh_dsa_sha2_128s } = await import('@noble/post-quantum/slh-dsa.js');
    if (!slh_dsa_sha2_128s.verify(signature, getBytes(offline!.digest), publicKey)) return setError(t('The signature does not verify for this digest.', 'İmza bu özet için doğrulanmıyor.'));
    await send({ publicKey, signature, deadline: offline!.deadline });
  };

  return (
    <div className="mt-3" data-testid={`cold-sign-${id}`}>
      <button type="button" className="btn btn-line" onClick={() => { setError(null); setOffline({ deadline: now + 3600, digest: hexlify(digestFor(now + 3600)) }); }} data-testid={`button-digest-${id}`}>{t('Show the digest to sign', 'İmzalanacak özeti göster')}</button>
      {offline && (
        <form onSubmit={submitCold} noValidate className="mt-3 space-y-3">
          <p className="text-sm">{t(`Sign these 32 bytes with the cold key, offline, before ${new Date(offline.deadline * 1000).toLocaleString('en-US')}:`, `Bu 32 baytı soğuk anahtarla, çevrimdışı, ${new Date(offline.deadline * 1000).toLocaleString(lang === 'tr' ? 'tr-TR' : 'en-US')} öncesinde imzala:`)}<span className="mono mt-1 block select-all break-all" data-testid={`text-digest-${id}`}>{offline.digest}</span></p>
          <Field id={`${id}-pk`} label={t('Cold public key', 'Soğuk açık anahtar')}><input id={`${id}-pk`} className="field mono !text-sm" spellCheck={false} value={cold.publicKey} onChange={(e) => setCold((c) => ({ ...c, publicKey: e.target.value }))} /></Field>
          <Field id={`${id}-sig`} label={t('SLH-DSA signature', 'SLH-DSA imzası')}><textarea id={`${id}-sig`} className="field mono !text-sm" rows={4} spellCheck={false} value={cold.signature} onChange={(e) => setCold((c) => ({ ...c, signature: e.target.value }))} /></Field>
          <button type="submit" className="btn btn-ink" disabled={busy} data-testid={`button-submit-${id}`}>{t('Check and send', 'Kontrol et ve gönder')}</button>
        </form>
      )}
      {error && <p role="alert" className="mt-3 bg-madder p-3 font-semibold text-paper">{error}</p>}
    </div>
  );
}

export function Breaker({ record, state, mode, busy, run, keyMatches, selfCall, onSent }: {
  record: SafeRecord;
  state: SafeState;
  mode: RelayMode;
  busy: boolean;
  run: (work: () => Promise<void>) => Promise<void>;
  keyMatches: boolean;
  selfCall: (data: string) => Promise<unknown>;
  onSent: (hash: string) => Promise<void>;
}) {
  const { t, lang } = useLang();
  const address = record.address!;
  const query = useQuery({ queryKey: ['breaker', address, state.version, state.initialV6], queryFn: () => readBreaker(reader, address, state.version, state.initialV6), enabled: state.version >= 6, refetchInterval: 10_000 });
  const [slhKey, setSlhKey] = useState('');
  const [nextKey, setNextKey] = useState('');
  const [max, setMax] = useState('');
  const [error, setError] = useState<string | null>(null);
  const b = query.data;
  // The first v6 build: the owner key alone controls the cold key, the breaker and unfreezing.
  const initial = state.initialV6;

  const heading = <h3 className="display text-2xl">{t('Dual post-quantum keys and circuit breaker', 'Çift post-quantum anahtar ve devre kesici')}</h3>;
  if (state.version < 6) {
    return (
      <section data-testid="panel-breaker">
        {heading}
        <p className="mt-2 border-2 border-dashed border-ink p-4" data-testid="text-breaker-needs-v6">{t(`This is a v${state.version} wallet. The SLH-DSA cold key and the auto-freeze breaker need a v6 wallet. This wallet keeps working as before.`, `Bu bir v${state.version} cüzdan. SLH-DSA soğuk anahtar ve otomatik dondurma için v6 cüzdan gerekir. Bu cüzdan eskisi gibi çalışmaya devam eder.`)}</p>
      </section>
    );
  }
  if (!b) {
    return (
      <section data-testid="panel-breaker">
        {heading}
        <p role="status" className="mt-2">{query.isError ? t('The breaker status could not be read. Retrying…', 'Devre kesici durumu okunamadı. Yeniden deneniyor…') : t('Reading the breaker status…', 'Devre kesici durumu okunuyor…')}</p>
      </section>
    );
  }

  const act = async (work: () => Promise<unknown>) => {
    setError(null);
    await work();
    await query.refetch();
  };
  /** Sent by the browser wallet, which pays the gas. */
  const viaWallet = (send: (signer: Signer) => Promise<string>) => act(() => run(async () => {
    await onSent(await send(await testnetSigner()));
  }));

  const unfreeze = () => act(() => run(async () => {
    const signed = signUnfreeze(address, b, record.seed);
    await onSent(await submit(mode, { account: address, action: 'unfreeze', scheme: 0x71 }, signed, (s) => relayUnfreeze(s, address, signed)));
  }));
  const request = () => act(() => run(async () => {
    const signed = signRequestUnfreeze(address, b, record.seed);
    await onSent(await submit(mode, { account: address, action: 'requestUnfreeze' }, signed, (s) => relayRequestUnfreeze(s, address, signed)));
  }));

  const validKey = (key: string) => /^0x[0-9a-f]{64}$/i.test(key) && key !== ZeroHash;
  const firstKey = slhKey.trim().toLowerCase();
  /** Runs only after the pasted signature proved that the holder of the private half is here. */
  const setKey = async () => {
    if (!window.confirm(initial ? t('Set this cold key?', 'Bu soğuk anahtar ayarlansın mı?') : t('Set this cold key? This cannot be undone with your owner key: only the cold key can replace or remove it.', 'Bu soğuk anahtar ayarlansın mı? Sahip anahtarınla geri alınamaz: onu yalnızca soğuk anahtar değiştirebilir ya da kaldırabilir.'))) return;
    await act(() => selfCall(encodeSelfCall('setSlhDsaKey', [firstKey])));
    setSlhKey('');
  };

  const wanted = /^\d{1,4}$/.test(max.trim()) ? Number(max) : null;
  // With a cold key, the owner may only enable or lower; raising and turning off need the cold key.
  const needsCold = !initial && b.slhKey !== null && wanted !== null && (wanted === 0 || (b.maxStrikes !== 0 && wanted > b.maxStrikes));
  const setStrikes = (e: FormEvent) => {
    e.preventDefault();
    if (wanted === null) return setError(t('Enter a whole number; 0 turns auto-freeze off.', 'Tam sayı gir; 0 otomatik dondurmayı kapatır.'));
    if (wanted !== 0 && wanted <= b.strikes && !window.confirm(t('That is not above the current strikes, so the vault freezes at once. Continue?', 'Bu değer mevcut ihlal sayısından büyük değil; kasa hemen donar. Devam edilsin mi?'))) return;
    void act(() => selfCall(encodeSelfCall('setMaxStrikes', [wanted]))).then(() => setMax(''));
  };

  const newKey = nextKey.trim() === '' ? ZeroHash : nextKey.trim();
  const when = (at: number) => new Date(at * 1000).toLocaleString(lang === 'tr' ? 'tr-TR' : 'en-US');
  const hours = b.wait / 3600;
  const cell = 'border-2 border-ink p-4';
  const box = 'border-2 border-ink p-4';
  const summary = 'min-h-11 cursor-pointer font-bold';

  return (
    <section className="space-y-4" data-testid="panel-breaker">
      {heading}
      {initial && (
        <div className="border-2 border-ink bg-saffron p-4" data-testid="card-initial-v6">
          <p className="display text-xl">{t('Earlier v6 wallet, before the cold-key lock', 'Soğuk anahtar kilidinden önceki v6 cüzdanı')}</p>
          <p className="mt-2 text-sm">{t('Its rules are weaker: your owner key alone can replace or remove the cold key, loosen the breaker and unfreeze at once, and a revoked agent’s signed payment can still add a strike. For the newer protections, move your funds to a new wallet.', 'Kuralları daha zayıf: sahip anahtarın tek başına soğuk anahtarı değiştirebilir ya da kaldırabilir, devre kesiciyi gevşetebilir ve dondurmayı hemen kaldırabilir; iptal edilmiş bir ajanın imzalı ödemesi de ihlal ekleyebilir. Yeni korumalar için paranı yeni bir cüzdana taşı.')}</p>
        </div>
      )}
      {b.frozen && (
        <div role="alert" className="flex flex-wrap items-center gap-3 bg-madder p-4 font-semibold text-paper" data-testid="alert-frozen">
          <ShieldAlert className="size-6" aria-hidden="true" />
          <p className="min-w-0 flex-1">{t('Frozen: the vault sends no BNB or tokens until it is unfrozen. Policy changes and receiving still work.', 'Donduruldu: dondurma kaldırılana kadar kasa BNB ya da token göndermez. Kural değişiklikleri ve para almak çalışır.')}</p>
        </div>
      )}
      <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className={cell}><dt className="text-sm text-muted-foreground">{t('Owner key (0x71)', 'Sahip anahtarı (0x71)')}</dt><dd className="mono font-semibold">ML-DSA-65<br />{code(state.keyHash)}</dd></div>
        <div className={cell}><dt className="text-sm text-muted-foreground">{t('Cold key (0x72)', 'Soğuk anahtar (0x72)')}</dt><dd className="mono font-semibold" data-testid="text-slh-status">{b.slhKey ? <><ShieldCheck className="mr-1 inline size-4 text-teal" aria-hidden="true" />SLH-DSA<br />{code(b.slhKey)}</> : t('Not set', 'Ayarlı değil')}</dd></div>
        <div className={cell}><dt className="text-sm text-muted-foreground">{t('Strikes', 'İhlaller')}</dt><dd className="display text-3xl" data-testid="text-strikes">{b.strikes} / {b.maxStrikes || '∞'}</dd>{!b.maxStrikes && <dd className="text-xs">{t('Auto-freeze is off', 'Otomatik dondurma kapalı')}</dd>}</div>
        <div className={`${cell} ${b.frozen ? 'bg-rose' : ''}`}><dt className="text-sm text-muted-foreground">{t('Vault', 'Kasa')}</dt><dd className="display text-3xl" data-testid="text-vault-state">{b.frozen ? t('Frozen', 'Donuk') : t('Active', 'Aktif')}</dd></div>
      </dl>
      <p className="text-sm" data-testid="text-last-violation">{t('Last violation', 'Son ihlal')}: {b.reason ? <><span className="mono font-bold">{b.reason}</span> · {when(b.at)}</> : t('none', 'yok')}</p>
      <p className="bg-rose p-3 text-sm">{t('When an active agent’s signed payment breaks the rules, the gasless relayer records a strike instead of paying. It does not send payments of revoked or expired agents.', 'Etkin bir ajanın imzalı ödemesi kuralı çiğnerse gazsız aktarıcı ödemek yerine ihlal kaydeder. İptal edilmiş ya da süresi dolmuş ajanların ödemelerini göndermez.')}</p>

      {(initial || !b.slhKey) && (b.frozen || b.strikes > 0) && (
        <button type="button" className="btn btn-ink" disabled={busy || !keyMatches} onClick={() => void unfreeze()} data-testid="button-unfreeze">
          {b.frozen ? t('Sign with ML-DSA-65 and unfreeze', 'ML-DSA-65 ile imzala ve dondurmayı kaldır') : t('Sign with ML-DSA-65 and clear strikes', 'ML-DSA-65 ile imzala ve ihlalleri sıfırla')}
        </button>
      )}

      {b.slhKey && b.unfreezeReadyAt > 0 && (
        <div className="border-2 border-ink bg-saffron p-4" data-testid="card-pending-unfreeze">
          <p className="display text-xl">{t('An unfreeze was requested with the owner key', 'Sahip anahtarıyla dondurmayı kaldırma talebi açıldı')}</p>
          <p className="mt-2">{t(`It can be completed after ${when(b.unfreezeReadyAt)}. If you did not ask for this, your owner key may be stolen: cancel it with the cold key, then recover the owner key.`, `${when(b.unfreezeReadyAt)} sonrasında tamamlanabilir. Bunu sen istemediysen sahip anahtarın çalınmış olabilir: soğuk anahtarla iptal et, sonra sahip anahtarını kurtar.`)}</p>
          {b.now >= b.unfreezeReadyAt && <button type="button" className="btn btn-ink mt-3" disabled={busy} onClick={() => void viaWallet((s) => relaySimple(s, address, 'executeUnfreeze'))} data-testid="button-execute-unfreeze">{t('Complete the unfreeze', 'Dondurmayı kaldırmayı tamamla')}</button>}
          <details className="mt-3">
            <summary className={summary}>{t('Cancel with the cold key', 'Soğuk anahtarla iptal et')}</summary>
            <ColdSign key={b.recoveryNonce} id="cancel" slhKey={b.slhKey} now={b.now} busy={busy} digestFor={(d) => cancelUnfreezeDigest(address, b.recoveryNonce, d)} send={(a) => viaWallet((s) => relayColdAction(s, address, 'cancelUnfreeze', a))} />
          </details>
        </div>
      )}

      {b.slhKey && (b.frozen || b.strikes > 0) && (
        <div className={box} data-testid="card-slh-unfreeze">
          <p className="font-bold">{b.frozen ? t('Unfreeze at once with the SLH-DSA cold key', 'SLH-DSA soğuk anahtarıyla hemen kaldır') : t('Clear the strikes with the SLH-DSA cold key', 'İhlalleri SLH-DSA soğuk anahtarıyla sıfırla')}</p>
          <ColdSign key={b.recoveryNonce} id="unfreeze" slhKey={b.slhKey} now={b.now} busy={busy} digestFor={(d) => unfreezeDigest(address, b.recoveryNonce, 0x72, d)} send={(a) => viaWallet((s) => relayUnfreeze(s, address, a, 0x72))} />
          {!initial && b.frozen && !b.unfreezeReadyAt && (
            <div className="mt-4 border-t-2 border-ink pt-3">
              <p className="text-sm">{t(`Without the cold key, your owner key can only request it. It takes ${hours} hours, and the cold key can cancel it.`, `Soğuk anahtar olmadan sahip anahtarın yalnızca talep açabilir. ${hours} saat sürer ve soğuk anahtar iptal edebilir.`)}</p>
              <button type="button" className="btn btn-line mt-2" disabled={busy || !keyMatches} onClick={() => void request()} data-testid="button-request-unfreeze">{t('Request unfreeze with ML-DSA-65', 'ML-DSA-65 ile kaldırma talebi aç')}</button>
            </div>
          )}
        </div>
      )}

      {!b.slhKey || initial ? (
        <>
          <Field id="b-slh" label={t('SLH-DSA-SHA2-128s public key (32 bytes)', 'SLH-DSA-SHA2-128s açık anahtarı (32 bayt)')}><input id="b-slh" className="field mono !text-sm" placeholder="0x…" spellCheck={false} value={slhKey} onChange={(e) => setSlhKey(e.target.value)} data-testid="input-slh-key" /></Field>
          {validKey(firstKey) && keyMatches && (
            <div className={box} data-testid="card-prove-slh">
              <p className="text-sm font-semibold">{t('First prove you hold its private half, so a mistyped key cannot be locked in.', 'Önce gizli yarısının sende olduğunu kanıtla; yanlış yazılmış bir anahtar kalıcı olmasın.')}</p>
              <ColdSign key={firstKey} id="set" slhKey={firstKey} now={b.now} busy={busy} digestFor={(d) => coldProofDigest(address, firstKey, d)} send={setKey} />
            </div>
          )}
          {firstKey !== '' && !validKey(firstKey) && <p className="text-sm font-semibold">{t('A public key is 0x and 64 hex characters.', 'Açık anahtar 0x ve 64 onaltılık karakterdir.')}</p>}
          {initial && b.slhKey && <button type="button" className="link min-h-11" disabled={busy || !keyMatches} onClick={() => { if (window.confirm(t('Remove the cold key?', 'Soğuk anahtar kaldırılsın mı?'))) void act(() => selfCall(encodeSelfCall('setSlhDsaKey', [ZeroHash]))); }} data-testid="button-remove-slh">{t('Remove the cold key', 'Soğuk anahtarı kaldır')}</button>}
          {initial ? <p className="text-sm text-muted-foreground">{t('Keep it offline. On this earlier wallet your owner key can still replace or remove it.', 'Çevrimdışı sakla. Bu eski cüzdanda sahip anahtarın onu hâlâ değiştirebilir ya da kaldırabilir.')}</p> : <p className="text-sm text-muted-foreground">{t('Set it early and keep it offline. Once set, your owner key cannot change or remove it. Until then, anyone who steals your owner key could set their own.', 'Erken ayarla ve çevrimdışı sakla. Ayarlandıktan sonra sahip anahtarın onu değiştiremez ya da kaldıramaz. O zamana kadar sahip anahtarını çalan biri kendi soğuk anahtarını ayarlayabilir.')}</p>}
        </>
      ) : (
        <details className={box} data-testid="card-rotate-slh">
          <summary className={summary}>{t('Replace or remove the cold key', 'Soğuk anahtarı değiştir ya da kaldır')}</summary>
          <p className="mt-2 text-sm">{t('Only the current cold key can do this. If you never set the key shown above, someone else holds your owner key: move your funds to a new wallet.', 'Bunu yalnızca mevcut soğuk anahtar yapabilir. Yukarıdaki anahtarı sen ayarlamadıysan sahip anahtarın başkasında demektir: paranı yeni bir cüzdana taşı.')}</p>
          <Field id="b-next" label={t('New cold public key (leave empty to remove)', 'Yeni soğuk açık anahtar (kaldırmak için boş bırak)')}><input id="b-next" className="field mono !text-sm" placeholder="0x…" spellCheck={false} value={nextKey} onChange={(e) => setNextKey(e.target.value)} data-testid="input-next-slh" /></Field>
          {(newKey === ZeroHash || validKey(newKey))
            ? <ColdSign key={`${b.recoveryNonce}-${newKey}`} id="rotate" slhKey={b.slhKey} now={b.now} busy={busy} digestFor={(d) => slhRotateKeyDigest(address, b.recoveryNonce, newKey, d)} send={(a) => viaWallet((s) => relayColdAction(s, address, 'rotateSlhDsaKey', a, newKey)).then(() => setNextKey(''))} />
            : <p className="mt-2 text-sm font-semibold">{t('That is not a 32-byte key.', 'Bu 32 baytlık bir anahtar değil.')}</p>}
        </details>
      )}

      <form onSubmit={setStrikes} noValidate className="flex flex-wrap items-end gap-4">
        <Field id="b-max" label={t('Strikes before freezing (0 = off)', 'Dondurmadan önce ihlal sayısı (0 = kapalı)')}><input id="b-max" className="field mono" inputMode="numeric" placeholder={String(b.maxStrikes)} value={max} onChange={(e) => setMax(e.target.value)} data-testid="input-max-strikes" /></Field>
        {!needsCold && <button type="submit" className="btn btn-line" disabled={busy || !keyMatches} data-testid="button-set-strikes">{t('Change', 'Değiştir')}</button>}
      </form>
      {needsCold && (
        <div className={box} data-testid="card-loosen-strikes">
          <p className="text-sm font-semibold">{t('Raising the limit or turning auto-freeze off needs the cold key.', 'Sınırı yükseltmek ya da otomatik dondurmayı kapatmak soğuk anahtar gerektirir.')}</p>
          <ColdSign key={`${b.recoveryNonce}-${wanted}`} id="strikes" slhKey={b.slhKey!} now={b.now} busy={busy} digestFor={(d) => slhMaxStrikesDigest(address, b.recoveryNonce, wanted!, d)} send={(a) => viaWallet((s) => relayColdAction(s, address, 'setMaxStrikesWithSlh', a, wanted!)).then(() => setMax(''))} />
        </div>
      )}
      {error && <p role="alert" className="bg-madder p-3 font-semibold text-paper" data-testid="status-breaker-error">{error}</p>}
    </section>
  );
}
