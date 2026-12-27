// PQ Agent Studio: give an agent its own scoped ML-DSA-65 key on your PQ Safe Wallet.
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { getAddress, isAddress, parseEther, ZeroHash } from 'ethers';
import { bytesToHex, randomBytes } from '@noble/hashes/utils.js';
import { Link } from 'wouter';
import { useGetRelayStatus } from '@workspace/api-client-react';
import { NO_AGENT } from '@workspace/hub-protocol/registry';
import { Field } from '@/components/field';
import { AgentCard, useAgentSession } from '@/components/studio/agent-card';
import { GuardPanel } from '@/components/studio/guard';
import { TreasuryPanel } from '@/components/studio/treasury';
import { listInRegistry, ownerCall, reader, type Studio } from '@/components/studio/shared';
import { KeysPanel, keystore, useKeys } from '@/lib/keys';
import { useLang, usePageMeta } from '@/lib/i18n';
import { TESTNET, confirm } from '@/lib/onchain/account';
import { DAY, deploySafe, encodeSelfCall, parseSafe, readSafe, type SafeRecord, type SafeState } from '@/lib/onchain/safe';
import { agentKeyHash, newAgentSeed, parseAgents, type AgentKind, type SessionAgent } from '@/lib/onchain/session';
import { testnetSigner } from '@/lib/onchain/signer';
import type { RelayMode } from '@/lib/safe-relay';
import { bnb, toWei, useExplain } from '@/lib/safe-ui';

/** 'safe' is the wallet of /wallet; 'studio' is a second one, made only if that one predates agents. */
type Slot = 'safe' | 'studio';
function load(slot: Slot): SafeRecord | null {
  try {
    const json = keystore.get(slot);
    return json ? parseSafe(json) : null;
  } catch {
    return null;
  }
}
const agentsName = (account: string) => `agents:${account.toLowerCase()}`;

function Agent({ studio, agent, onRemove, onRegister, onSeen }: { studio: Studio; agent: SessionAgent; onRemove: () => void; onRegister: () => void; onSeen: (nonce: number) => void }) {
  const { session, reload } = useAgentSession(studio.record.address!, agentKeyHash(agent.seed), studio.state);
  return (
    <AgentCard studio={studio} agent={agent} session={session} reload={reload} onRemove={onRemove} onRegisterOnChain={onRegister}>
      {session?.registered && (agent.kind === 'treasury'
        ? <TreasuryPanel studio={studio} agent={agent} session={session} reload={reload} />
        : <GuardPanel studio={studio} agent={agent} session={session} reload={reload} onSeen={onSeen} />)}
    </AgentCard>
  );
}

export default function AgentPage() {
  const { t } = useLang();
  usePageMeta(
    t('PQ Agent Studio | Post-Quantum Agents', 'PQ Ajan Stüdyosu | Post-Quantum Agents'),
    t('Give a bot its own scoped post-quantum key on BSC Testnet, with limits, expiry and a kill switch.', 'Bir bota BSC Testnet’te limitli, süreli ve tek tuşla iptal edilebilen kendi post-quantum anahtarını ver.'),
  );
  const { version, status, legacy, unlock } = useKeys();
  const explain = useExplain();
  const hidden = status === 'locked' || (status === 'none' && legacy);
  const main = useMemo(() => load('safe'), [version]);
  const second = useMemo(() => load('studio'), [version]);
  const [states, setStates] = useState<Partial<Record<Slot, SafeState | null>>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const mainState = states.safe;
  const usesAgents = !!mainState && mainState.version >= 4;
  // The second wallet is used only while the first cannot host agents.
  const slot: Slot = second && !usesAgents ? 'studio' : 'safe';
  const record = slot === 'studio' ? second : main;
  const state = states[slot] ?? null;

  const refresh = useCallback(async () => {
    for (const [name, r] of [['safe', main], ['studio', second]] as const) {
      if (!r?.address) continue;
      try {
        const next = await readSafe(reader, r.address);
        setStates((s) => ({ ...s, [name]: next.genuine ? next : null }));
      } catch {
        // Keep what is on screen; the next poll tries again.
      }
    }
  }, [main, second]);
  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => void refresh(), 15_000);
    return () => window.clearInterval(timer);
  }, [refresh]);

  const relay = useGetRelayStatus();
  const sponsored = !!relay.data?.configured;
  const [choice, setChoice] = useState<RelayMode | null>(null);
  const mode: RelayMode = sponsored ? choice ?? 'relayer' : 'wallet';

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    setNote(null);
    try {
      await work();
    } catch (e) {
      setError(explain(e));
    } finally {
      setBusy(false);
    }
  };

  // ---- The wallet ----
  const ready = !!record?.address && !!state && state.version >= 4;
  const needsSecond = !!main?.address && !!mainState && mainState.version < 4 && !second;
  const [funding, setFunding] = useState('0.003');

  const deploy = (name: Slot, draft: SafeRecord) => run(async () => {
    let next = draft;
    const save = (r: SafeRecord) => keystore.set(name, JSON.stringify(r));
    if (!next.deployTx) {
      next = { ...next, deployTx: await deploySafe(await testnetSigner(), next) };
      await save(next);
    }
    try {
      const deployed = await confirm(reader, next.deployTx!);
      if (deployed) await save({ ...next, address: getAddress(deployed) });
    } catch (e) {
      if ((await reader.getTransactionReceipt(next.deployTx!))?.status === 0) await save({ ...next, deployTx: undefined });
      throw e;
    }
  });

  const createWallet = async () => {
    const amount = toWei(funding);
    if (!amount) return setError(t('Enter an amount above zero.', 'Sıfırdan büyük bir tutar gir.'));
    if (!(await unlock())) return;
    const existing = load('safe');
    if (load('studio') || (existing && !existing.address)) return;
    const name: Slot = existing ? 'studio' : 'safe';
    const draft: SafeRecord = {
      v: 1, seed: existing?.seed ?? bytesToHex(randomBytes(32)), limit: parseEther('0.001').toString(), periodLimit: parseEther('0.002').toString(),
      delay: 2 * DAY, guardianKeyHash: ZeroHash, funding: amount.toString(),
    };
    await keystore.set(name, JSON.stringify(draft));
    await deploy(name, draft);
  };

  // ---- Agents ----
  const agents = useMemo(() => (record?.address ? parseAgents(keystore.get(agentsName(record.address))) : []), [version, record?.address]);
  const saveAgents = (list: SessionAgent[]) => keystore.set(agentsName(record!.address!), JSON.stringify(list));

  const [kind, setKind] = useState<AgentKind>('treasury');
  const [form, setForm] = useState({ name: '', watched: '', targets: '', perTx: '0.0002', daily: '0.0006', days: '7' });
  const set = (key: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [key]: e.target.value }));

  const putOnChain = async (studio: Studio, agent: SessionAgent, perTx: bigint, daily: bigint, days: number) => {
    const block = await reader.getBlock('latest');
    const expires = block!.timestamp + days * DAY;
    await ownerCall(studio, agent.targets.length === 1
      ? encodeSelfCall('addSessionAgent', [agentKeyHash(agent.seed), agent.targets[0], perTx, daily, expires])
      : encodeSelfCall('addSessionAgentList', [agentKeyHash(agent.seed), agent.targets, perTx, daily, expires]));
    await refresh();
  };

  const limits = () => {
    const perTx = toWei(form.perTx);
    const daily = toWei(form.daily);
    const days = Number(form.days);
    if (!perTx || !daily || perTx > daily || !(days >= 1 && days <= 365)) {
      setError(t('Enter both limits (per payment cannot exceed the daily cap) and 1 to 365 days.', 'İki limiti (işlem limiti günlük tavanı aşamaz) ve 1-365 gün arasında süre gir.'));
      return null;
    }
    return { perTx, daily, days };
  };

  const create = async (studio: Studio, e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const policy = limits();
    if (!policy) return;
    const targets = [...new Set(form.targets.split(/[\s,;]+/).filter(Boolean))];
    if (!targets.length || targets.length > (kind === 'guard' ? 1 : 10) || !targets.every((a) => isAddress(a) && getAddress(a) !== record!.address)) {
      return setError(kind === 'guard' ? t('Enter one backup address.', 'Bir yedek adres gir.') : t('Enter 1 to 10 recipient addresses.', '1 ile 10 arasında alıcı adresi gir.'));
    }
    if (kind === 'guard' && !isAddress(form.watched.trim())) return setError(t('Enter the classical address to watch.', 'İzlenecek klasik adresi gir.'));
    await run(async () => {
      const agent: SessionAgent = {
        v: 1, kind, seed: newAgentSeed(), targets: targets.map((a) => getAddress(a)),
        name: form.name.trim().slice(0, 40) || (kind === 'guard' ? 'Guard' : 'Treasury'),
        ...(kind === 'guard' ? { watched: getAddress(form.watched.trim()), baseline: await reader.getTransactionCount(form.watched.trim()) } : {}),
      };
      // The key is stored before anything is put on chain.
      await saveAgents([agent, ...agents]);
      await putOnChain(studio, agent, policy.perTx, policy.daily, policy.days);
    });
  };

  const listWallet = () => run(async () => {
    await listInRegistry(record!, NO_AGENT, 'wallet', 'PQ Safe Wallet');
    setNote(t('Your wallet is listed in the registry.', 'Cüzdanın kayıt defterine eklendi.'));
  });

  const studio: Studio | null = ready ? { record: record!, state: state!, mode, busy, run, refresh } : null;

  const templates: [AgentKind, string, string][] = [
    ['treasury', t('Treasury / Payout Agent', 'Hazine / Ödeme Ajanı'), t('Pays a list of recipients within per-payment and daily caps. Anything bigger goes to Mua for M-of-N approval.', 'Listedeki alıcılara işlem ve günlük sınırlar içinde ödeme yapar. Daha büyüğü M-of-N onayı için Mua’ya gider.')],
    ['guard', t('Guard (Watchdog) Agent', 'Bekçi (Guard) Ajanı'), t('Watches your classical address and prepares an emergency sweep into your PQ Safe Wallet.', 'Klasik adresini izler ve PQ Safe Wallet’ına acil süpürme işlemi hazırlar.')],
  ];

  return (
    <>
      <div className="border-b-2 border-ink bg-rose">
        <div className="wrap grid gap-6 py-10 lg:grid-cols-[1.2fr_1fr] lg:items-end lg:py-14">
          <h1 className="display text-4xl sm:text-6xl" data-testid="text-studio-title">{t('PQ Agent Studio', 'PQ Ajan Stüdyosu')}</h1>
          <p className="max-w-[56ch] leading-relaxed">{t('Give a bot its own post-quantum key that can only do what you allow: who it pays, how much, until when. One click revokes it. BSC Testnet only, unaudited: never send real BNB.', 'Bir bota yalnızca senin izin verdiğini yapabilen kendi post-quantum anahtarını ver: kime, ne kadar, ne zamana kadar. Tek tıkla iptal et. Yalnızca BSC Testnet, denetlenmedi: asla gerçek BNB gönderme.')}</p>
        </div>
      </div>

      <div className="wrap max-w-[60rem] space-y-10 py-8">
        <KeysPanel />
        {error && <p role="alert" className="bg-madder p-4 font-semibold text-paper" data-testid="status-studio-error">{error}</p>}
        {busy && <p role="status" className="sticky top-20 z-10 bg-saffron p-4 font-semibold" data-testid="status-studio-busy">{t('Working. Confirm in your wallet if asked, then wait for the chain.', 'İşleniyor. İstenirse cüzdanında onayla, sonra zinciri bekle.')}</p>}
        {note && <p role="status" className="bg-saffron p-4 font-semibold">{note}</p>}

        <section>
          <h2 className="display text-3xl">{t('1 · Your wallet', '1 · Cüzdanın')}</h2>
          {hidden ? <p className="mt-3">{t('Unlock your keys to continue.', 'Devam etmek için anahtarlarının kilidini aç.')}</p>
            : ready ? (
              <div className="mt-3 space-y-3" data-testid="card-studio-wallet">
                <p><a className="link mono break-all" href={`${TESTNET.explorer}/address/${record!.address}`} target="_blank" rel="noopener noreferrer" data-testid="link-studio-wallet">{record!.address}</a></p>
                <p>{t('Balance', 'Bakiye')} <b className="mono">{bnb(state!.balance)}</b> · {t('per payment', 'işlem başı')} <span className="mono">{bnb(state!.limit)}</span> · 24 h <span className="mono">{bnb(state!.periodSpent)} / {bnb(state!.periodLimit)}</span></p>
                <p className="text-sm text-muted-foreground">{t('Agents spend from this wallet and are also bound by its limits.', 'Ajanlar bu cüzdandan harcar ve cüzdanın sınırlarına da uyar.')}{slot === 'studio' && ` ${t('This is a second wallet with the same owner key; your earlier wallet is untouched.', 'Bu, aynı sahip anahtarıyla ikinci bir cüzdan; önceki cüzdanına dokunulmadı.')}`}</p>
                <div className="flex flex-wrap items-center gap-3">
                  <Link href="/wallet" className="btn btn-line">{t('Manage on /wallet', '/wallet’ta yönet')}</Link>
                  <button type="button" className="btn btn-line" disabled={busy} onClick={listWallet} data-testid="button-list-wallet">{t('List wallet in registry', 'Cüzdanı kayıt defterine ekle')}</button>
                </div>
                <div className="flex flex-wrap items-center gap-2" role="group" aria-label={t('Who pays the gas?', 'Gas ücretini kim öder?')}>
                  <span className="font-bold">{t('Who pays the gas?', 'Gas ücretini kim öder?')}</span>
                  {([['relayer', t('Gasless Relayer', 'Gazsız Aktarıcı')], ['wallet', t('My wallet', 'Cüzdanım')]] as const).map(([value, label]) => (
                    <button key={value} type="button" aria-pressed={mode === value} disabled={value === 'relayer' && !sponsored} onClick={() => setChoice(value)} className={`min-h-11 border-2 border-ink px-3 font-bold disabled:opacity-50 ${mode === value ? 'bg-ink text-paper' : ''}`} data-testid={`button-gas-${value}`}>{label}</button>
                  ))}
                </div>
              </div>
            ) : record?.address && !states[slot] ? <p role="status" className="mt-3">{t('Reading your wallet from BSC Testnet…', 'Cüzdan BSC Testnet’ten okunuyor…')}</p>
              : second && !second.address ? <button type="button" className="btn btn-ink mt-3" disabled={busy} onClick={() => deploy('studio', second)}>{t('Finish deploying the agent wallet', 'Ajan cüzdanının kurulumunu tamamla')}</button>
                : main && !main.address ? <p className="mt-3">{t('Finish setting up your wallet first.', 'Önce cüzdan kurulumunu tamamla.')} <Link href="/wallet" className="link">/wallet</Link></p>
                  : (
                    <div className="mt-3 space-y-3">
                      <p className="max-w-[65ch]">{needsSecond
                        ? t('Your wallet was deployed before agents existed and cannot be changed. You can deploy a second wallet with the same owner key; the old one stays as it is.', 'Cüzdanın ajanlardan önce kuruldu ve değiştirilemez. Aynı sahip anahtarıyla ikinci bir cüzdan kurabilirsin; eskisi olduğu gibi kalır.')
                        : t('Agents need a PQ Safe Wallet. Create one here (0.001 tBNB per payment, 0.002 per day, no guardian), or choose your own settings on /wallet. A browser wallet pays for the deployment.', 'Ajanlar için bir PQ Safe Wallet gerekir. Buradan oluştur (işlem başı 0.001, günlük 0.002 tBNB, vasisiz) ya da ayarlarını /wallet’ta seç. Kurulumu tarayıcı cüzdanın öder.')}</p>
                      <div className="flex flex-wrap items-end gap-3">
                        <Field id="st-funding" label={t('Move in (tBNB)', 'Aktarılacak (tBNB)')}><input id="st-funding" className="field mono" inputMode="decimal" value={funding} onChange={(e) => setFunding(e.target.value)} data-testid="input-studio-funding" /></Field>
                        <button type="button" className="btn btn-ink" disabled={busy} onClick={createWallet} data-testid="button-studio-create">{needsSecond ? t('Create agent wallet', 'Ajan cüzdanı oluştur') : t('Create wallet', 'Cüzdan oluştur')}</button>
                        {!needsSecond && <Link href="/wallet" className="btn btn-line">/wallet</Link>}
                      </div>
                    </div>
                  )}
        </section>

        {studio && !hidden && (
          <>
            <section>
              <h2 className="display text-3xl">{t('2 · New agent', '2 · Yeni ajan')}</h2>
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                {templates.map(([value, title, body]) => (
                  <button key={value} type="button" aria-pressed={kind === value} onClick={() => setKind(value)} className={`border-2 border-ink p-4 text-left ${kind === value ? 'bg-ink text-paper' : ''}`} data-testid={`button-template-${value}`}>
                    <span className="display block text-xl">{title}</span><span className="mt-2 block text-sm leading-relaxed">{body}</span>
                  </button>
                ))}
              </div>
              <form onSubmit={(e) => void create(studio, e)} noValidate className="mt-4 space-y-4">
                <Field id="ag-name" label={t('Name (public if you list it)', 'Ad (listelersen herkese açık)')}><input id="ag-name" className="field" maxLength={40} placeholder={kind === 'guard' ? 'Guard' : 'Treasury'} value={form.name} onChange={set('name')} data-testid="input-agent-name" /></Field>
                {kind === 'guard' && <Field id="ag-watched" label={t('Classical address to watch', 'İzlenecek klasik adres')}><input id="ag-watched" className="field mono !text-sm" placeholder="0x…" spellCheck={false} value={form.watched} onChange={set('watched')} data-testid="input-agent-watched" /></Field>}
                <Field id="ag-targets" label={kind === 'guard' ? t('Backup address (the only one the Guard may pay)', 'Yedek adres (Guard’ın ödeyebileceği tek adres)') : t('Allowed recipients (one per line, up to 10)', 'İzinli alıcılar (her satıra bir tane, en fazla 10)')}>
                  <textarea id="ag-targets" className="field mono !text-sm" rows={kind === 'guard' ? 1 : 3} placeholder="0x…" spellCheck={false} value={form.targets} onChange={set('targets')} data-testid="input-agent-targets" />
                </Field>
                <div className="grid gap-4 sm:grid-cols-3">
                  <Field id="ag-pertx" label={t('Per payment (tBNB)', 'İşlem başı (tBNB)')}><input id="ag-pertx" className="field mono" inputMode="decimal" value={form.perTx} onChange={set('perTx')} data-testid="input-agent-pertx" /></Field>
                  <Field id="ag-daily" label={t('Per 24 hours (tBNB)', '24 saatte (tBNB)')}><input id="ag-daily" className="field mono" inputMode="decimal" value={form.daily} onChange={set('daily')} data-testid="input-agent-daily" /></Field>
                  <Field id="ag-days" label={t('Expires after (days)', 'Geçerlilik (gün)')}><input id="ag-days" className="field mono" inputMode="numeric" value={form.days} onChange={set('days')} data-testid="input-agent-days" /></Field>
                </div>
                <button type="submit" className="btn btn-ink" disabled={busy} data-testid="button-create-agent">{t('Create agent key and put its policy on chain', 'Ajan anahtarını oluştur ve kuralını zincire yaz')}</button>
              </form>
            </section>

            <section>
              <h2 className="display text-3xl">{t('3 · Your agents', '3 · Ajanların')}</h2>
              {!agents.length && <p className="mt-3">{t('No agents yet.', 'Henüz ajan yok.')}</p>}
              <div className="mt-3 space-y-6">
                {agents.map((a) => (
                  <Agent key={a.seed} studio={studio} agent={a}
                    onSeen={(baseline) => void run(() => saveAgents(agents.map((x) => (x.seed === a.seed ? { ...x, baseline } : x))))}
                    onRemove={() => void run(() => saveAgents(agents.filter((x) => x.seed !== a.seed)))}
                    onRegister={() => { setError(null); const p = limits(); if (p) void run(() => putOnChain(studio, a, p.perTx, p.daily, p.days)); }} />
                ))}
              </div>
              <p className="mt-4 text-sm text-muted-foreground">{t('Agent keys are stored encrypted in this browser and are included in your encrypted backup.', 'Ajan anahtarları bu tarayıcıda şifreli durur ve şifreli yedeğine dahildir.')}</p>
            </section>
          </>
        )}

        <p className="text-sm">{t('Looking for the earlier single-recipient agent account?', 'Önceki tek alıcılı ajan hesabını mı arıyorsun?')} <Link href="/agent/classic" className="link" data-testid="link-agent-classic">{t('Open it here', 'Buradan aç')}</Link></p>
      </div>
    </>
  );
}
