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
    t('Agent Studio | Post-Quantum Agents', 'Agent Studio | Post-Quantum Agents', 'Agent Studio | Post-Quantum Agents'),
    t('Create an AI agent that can spend only within the rules and limits you set. Needs a PQ Safe Wallet. BSC Testnet.', 'Yalnızca senin koyduğun kurallar ve limitler içinde harcayabilen bir AI ajan oluştur. PQ Safe Wallet gerekir. BSC Testnet.', '创建一个 AI 代理，让它只能在你设定的规则和限额内支出。需要 PQ Safe Wallet。BSC 测试网。'),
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
    if (!amount) return setError(t('Enter an amount above zero.', 'Sıfırdan büyük bir tutar gir.', '请输入大于零的金额。'));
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
      setError(t('Enter both limits (per payment cannot exceed the daily cap) and 1 to 365 days.', 'İki limiti (işlem limiti günlük tavanı aşamaz) ve 1-365 gün arasında süre gir.', '请输入两项限额（单笔限额不得超过每日上限）以及 1 至 365 天的期限。'));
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
      return setError(kind === 'guard' ? t('Enter one backup address.', 'Bir yedek adres gir.', '请输入一个备用地址。') : t('Enter 1 to 10 recipient addresses.', '1 ile 10 arasında alıcı adresi gir.', '请输入 1 至 10 个收款地址。'));
    }
    if (kind === 'guard' && !isAddress(form.watched.trim())) return setError(t('Enter the classical address to watch.', 'İzlenecek klasik adresi gir.', '请输入要监控的经典地址。'));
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
    setNote(t('Your wallet is listed in the registry.', 'Cüzdanın kayıt defterine eklendi.', '你的钱包已列入注册表。'));
  });

  const studio: Studio | null = ready ? { record: record!, state: state!, mode, busy, run, refresh } : null;

  const templates: [AgentKind, string, string][] = [
    ['treasury', t('Treasury / Payout Agent', 'Hazine / Ödeme Ajanı', '金库 / 付款代理'), t('Pays a list of recipients within per-payment and daily caps. Anything bigger goes to Mua for M-of-N approval.', 'Listedeki alıcılara işlem ve günlük sınırlar içinde ödeme yapar. Daha büyüğü M-of-N onayı için Mua’ya gider.', '在单笔和每日上限内向收款人列表付款。超出限额的款项将交由 Mua 进行 M-of-N 审批。')],
    ['guard', t('Guard (Watchdog) Agent', 'Bekçi (Guard) Ajanı', '守护（监控）代理'), t('Watches your classical address and prepares an emergency sweep into your PQ Safe Wallet.', 'Klasik adresini izler ve PQ Safe Wallet’ına acil süpürme işlemi hazırlar.', '监控你的经典地址，并准备将资金紧急转移到你的 PQ Safe Wallet。')],
  ];

  return (
    <>
      <div className="border-b-2 border-ink bg-rose">
        <div className="wrap grid gap-6 py-10 lg:grid-cols-[1.2fr_1fr] lg:items-end lg:py-14">
          <h1 className="display text-4xl sm:text-6xl" data-testid="text-studio-title">{t('Agent Studio', 'Agent Studio', 'Agent Studio')}</h1>
          <p className="max-w-[56ch] leading-relaxed">{t('Create an AI agent that can spend only within the rules and limits you set: who it pays, how much and until when. You can revoke it in one click. It needs a PQ Safe Wallet. BSC Testnet only, unaudited: never send real BNB.', 'Yalnızca senin koyduğun kurallar ve limitler içinde harcayabilen bir AI ajan oluştur: kime, ne kadar ve ne zamana kadar. Tek tıkla iptal edebilirsin. PQ Safe Wallet gerekir. Yalnızca BSC Testnet, denetlenmedi: asla gerçek BNB gönderme.', '创建一个 AI 代理，让它只能在你设定的规则和限额内支出：付给谁、支付多少以及有效期到何时。你可以一键撤销。需要 PQ Safe Wallet。仅限 BSC 测试网，未经审计：切勿发送真实 BNB。')}</p>
        </div>
      </div>

      <div className="wrap max-w-[60rem] space-y-10 py-8">
        <KeysPanel />
        {error && <p role="alert" className="bg-madder p-4 font-semibold text-paper" data-testid="status-studio-error">{error}</p>}
        {busy && <p role="status" className="sticky top-20 z-10 bg-saffron p-4 font-semibold" data-testid="status-studio-busy">{t('Working. Confirm in your wallet if asked, then wait for the chain.', 'İşleniyor. İstenirse cüzdanında onayla, sonra zinciri bekle.', '正在处理。若钱包提示，请在其中确认，然后等待链上处理。')}</p>}
        {note && <p role="status" className="bg-saffron p-4 font-semibold">{note}</p>}

        <section>
          <h2 className="display text-3xl">{t('1 · Your wallet', '1 · Cüzdanın', '1 · 你的钱包')}</h2>
          {hidden ? <p className="mt-3">{t('Unlock your keys to continue.', 'Devam etmek için anahtarlarının kilidini aç.', '解锁密钥以继续。')}</p>
            : ready ? (
              <div className="mt-3 space-y-3" data-testid="card-studio-wallet">
                <p><a className="link mono break-all" href={`${TESTNET.explorer}/address/${record!.address}`} target="_blank" rel="noopener noreferrer" data-testid="link-studio-wallet">{record!.address}</a></p>
                <p>{t('Balance', 'Bakiye', '余额')} <b className="mono">{bnb(state!.balance)}</b> · {t('per payment', 'işlem başı', '单笔')} <span className="mono">{bnb(state!.limit)}</span> · 24 h <span className="mono">{bnb(state!.periodSpent)} / {bnb(state!.periodLimit)}</span></p>
                <p className="text-sm text-muted-foreground">{t('Agents spend from this wallet and are also bound by its limits.', 'Ajanlar bu cüzdandan harcar ve cüzdanın sınırlarına da uyar.', '代理从此钱包支出，同时也受此钱包限额约束。')}{slot === 'studio' && ` ${t('This is a second wallet with the same owner key; your earlier wallet is untouched.', 'Bu, aynı sahip anahtarıyla ikinci bir cüzdan; önceki cüzdanına dokunulmadı.', '这是使用相同所有者密钥的第二个钱包；你的原钱包不受影响。')}`}</p>
                <div className="flex flex-wrap items-center gap-3">
                  <Link href="/wallet" className="btn btn-line">{t('Manage your wallet', 'Cüzdanını yönet', '管理钱包')}</Link>
                  <button type="button" className="btn btn-line" disabled={busy} onClick={listWallet} data-testid="button-list-wallet">{t('List wallet in registry', 'Cüzdanı kayıt defterine ekle', '将钱包列入注册表')}</button>
                </div>
                <div className="flex flex-wrap items-center gap-2" role="group" aria-label={t('Who pays the gas?', 'Gas ücretini kim öder?', '谁来支付 Gas？')}>
                  <span className="font-bold">{t('Who pays the gas?', 'Gas ücretini kim öder?', '谁来支付 Gas？')}</span>
                  {([['relayer', t('Gasless Relayer', 'Gazsız Aktarıcı', '免 Gas 中继器')], ['wallet', t('My wallet', 'Cüzdanım', '我的钱包')]] as const).map(([value, label]) => (
                    <button key={value} type="button" aria-pressed={mode === value} disabled={value === 'relayer' && !sponsored} onClick={() => setChoice(value)} className={`min-h-11 border-2 border-ink px-3 font-bold disabled:opacity-50 ${mode === value ? 'bg-ink text-paper' : ''}`} data-testid={`button-gas-${value}`}>{label}</button>
                  ))}
                </div>
              </div>
            ) : record?.address && !states[slot] ? <p role="status" className="mt-3">{t('Reading your wallet from BSC Testnet…', 'Cüzdan BSC Testnet’ten okunuyor…', '正在从 BSC 测试网读取你的钱包…')}</p>
              : second && !second.address ? <button type="button" className="btn btn-ink mt-3" disabled={busy} onClick={() => deploy('studio', second)}>{t('Finish deploying the agent wallet', 'Ajan cüzdanının kurulumunu tamamla', '完成代理钱包部署')}</button>
                : main && !main.address ? <p className="mt-3">{t('Finish setting up your wallet first.', 'Önce cüzdan kurulumunu tamamla.', '请先完成钱包设置。')} <Link href="/wallet" className="link">{t('Go to your wallet', 'Cüzdanına git', '前往你的钱包')}</Link></p>
                  : (
                    <div className="mt-3 space-y-3">
                      <p className="max-w-[65ch]">{needsSecond
                        ? t('Your wallet was deployed before agents existed and cannot be changed. You can deploy a second wallet with the same owner key; the old one stays as it is.', 'Cüzdanın ajanlardan önce kuruldu ve değiştirilemez. Aynı sahip anahtarıyla ikinci bir cüzdan kurabilirsin; eskisi olduğu gibi kalır.', '你的钱包是在代理功能推出前部署的，无法更改。你可以使用相同的所有者密钥部署第二个钱包；旧钱包保持原样。')
                        : t('Agents need a PQ Safe Wallet. Create one here (0.001 tBNB per payment, 0.002 per day, no guardian), or choose your own settings on the wallet page. A browser wallet pays for the deployment.', 'Ajanlar için bir PQ Safe Wallet gerekir. Buradan oluştur (işlem başı 0.001, günlük 0.002 tBNB, vasisiz) ya da ayarlarını cüzdan sayfasında kendin seç. Kurulumu tarayıcı cüzdanın öder.', '代理需要 PQ Safe Wallet。你可以在此创建（单笔 0.001 tBNB，每日 0.002 tBNB，不设守护人），或在钱包页面自行选择设置。部署费用由浏览器钱包支付。')}</p>
                      <div className="flex flex-wrap items-end gap-3">
                        <Field id="st-funding" label={t('Move in (tBNB)', 'Aktarılacak (tBNB)', '转入金额（tBNB）')}><input id="st-funding" className="field mono" inputMode="decimal" value={funding} onChange={(e) => setFunding(e.target.value)} data-testid="input-studio-funding" /></Field>
                        <button type="button" className="btn btn-ink" disabled={busy} onClick={createWallet} data-testid="button-studio-create">{needsSecond ? t('Create agent wallet', 'Ajan cüzdanı oluştur', '创建代理钱包') : t('Create wallet', 'Cüzdan oluştur', '创建钱包')}</button>
                        {!needsSecond && <Link href="/wallet" className="btn btn-line">{t('Choose your own settings', 'Ayarlarını kendin seç', '自行选择设置')}</Link>}
                      </div>
                    </div>
                  )}
        </section>

        {studio && !hidden && (
          <>
            <section>
              <h2 className="display text-3xl">{t('2 · New agent', '2 · Yeni ajan', '2 · 新建代理')}</h2>
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                {templates.map(([value, title, body]) => (
                  <button key={value} type="button" aria-pressed={kind === value} onClick={() => setKind(value)} className={`border-2 border-ink p-4 text-left ${kind === value ? 'bg-ink text-paper' : ''}`} data-testid={`button-template-${value}`}>
                    <span className="display block text-xl">{title}</span><span className="mt-2 block text-sm leading-relaxed">{body}</span>
                  </button>
                ))}
              </div>
              <form onSubmit={(e) => void create(studio, e)} noValidate className="mt-4 space-y-4">
                <Field id="ag-name" label={t('Name (public if you list it)', 'Ad (listelersen herkese açık)', '名称（列出后公开）')}><input id="ag-name" className="field" maxLength={40} placeholder={kind === 'guard' ? 'Guard' : 'Treasury'} value={form.name} onChange={set('name')} data-testid="input-agent-name" /></Field>
                {kind === 'guard' && <Field id="ag-watched" label={t('Classical address to watch', 'İzlenecek klasik adres', '要监控的经典地址')}><input id="ag-watched" className="field mono !text-sm" placeholder="0x…" spellCheck={false} value={form.watched} onChange={set('watched')} data-testid="input-agent-watched" /></Field>}
                <Field id="ag-targets" label={kind === 'guard' ? t('Backup address (the only one the Guard may pay)', 'Yedek adres (Guard’ın ödeyebileceği tek adres)', '备用地址（守护代理唯一可以付款的地址）') : t('Allowed recipients (one per line, up to 10)', 'İzinli alıcılar (her satıra bir tane, en fazla 10)', '允许的收款地址（每行一个，最多 10 个）')}>
                  <textarea id="ag-targets" className="field mono !text-sm" rows={kind === 'guard' ? 1 : 3} placeholder="0x…" spellCheck={false} value={form.targets} onChange={set('targets')} data-testid="input-agent-targets" />
                </Field>
                <div className="grid gap-4 sm:grid-cols-3">
                  <Field id="ag-pertx" label={t('Per payment (tBNB)', 'İşlem başı (tBNB)', '单笔限额（tBNB）')}><input id="ag-pertx" className="field mono" inputMode="decimal" value={form.perTx} onChange={set('perTx')} data-testid="input-agent-pertx" /></Field>
                  <Field id="ag-daily" label={t('Per 24 hours (tBNB)', '24 saatte (tBNB)', '每 24 小时（tBNB）')}><input id="ag-daily" className="field mono" inputMode="decimal" value={form.daily} onChange={set('daily')} data-testid="input-agent-daily" /></Field>
                  <Field id="ag-days" label={t('Expires after (days)', 'Geçerlilik (gün)', '有效期（天）')}><input id="ag-days" className="field mono" inputMode="numeric" value={form.days} onChange={set('days')} data-testid="input-agent-days" /></Field>
                </div>
                <button type="submit" className="btn btn-ink" disabled={busy} data-testid="button-create-agent">{t('Create agent key and put its policy on chain', 'Ajan anahtarını oluştur ve kuralını zincire yaz', '创建代理密钥并将其策略写入链上')}</button>
              </form>
            </section>

            <section>
              <h2 className="display text-3xl">{t('3 · Your agents', '3 · Ajanların', '3 · 你的代理')}</h2>
              {!agents.length && <p className="mt-3">{t('No agents yet.', 'Henüz ajan yok.', '尚无代理。')}</p>}
              <div className="mt-3 space-y-6">
                {agents.map((a) => (
                  <Agent key={a.seed} studio={studio} agent={a}
                    onSeen={(baseline) => void run(() => saveAgents(agents.map((x) => (x.seed === a.seed ? { ...x, baseline } : x))))}
                    onRemove={() => void run(() => saveAgents(agents.filter((x) => x.seed !== a.seed)))}
                    onRegister={() => { setError(null); const p = limits(); if (p) void run(() => putOnChain(studio, a, p.perTx, p.daily, p.days)); }} />
                ))}
              </div>
              <p className="mt-4 text-sm text-muted-foreground">{t('Agent keys are stored encrypted in this browser and are included in your encrypted backup.', 'Ajan anahtarları bu tarayıcıda şifreli durur ve şifreli yedeğine dahildir.', '代理密钥在此浏览器中加密存储，也包含在你的加密备份中。')}</p>
            </section>
          </>
        )}

        <p className="text-sm">{t('Looking for the earlier single-recipient agent account?', 'Önceki tek alıcılı ajan hesabını mı arıyorsun?', '在找之前的单一收款人代理账户吗？')} <Link href="/agent/classic" className="link" data-testid="link-agent-classic">{t('Open it here', 'Buradan aç', '在此打开')}</Link></p>
      </div>
    </>
  );
}
