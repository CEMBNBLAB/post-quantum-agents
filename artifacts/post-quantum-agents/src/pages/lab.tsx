import { useRef, useState, type ReactNode } from 'react';
import { useForm } from 'react-hook-form';
import { motion, useReducedMotion } from 'framer-motion';
import { Check, Dices, PenLine, RotateCcw, ShieldCheck, X } from 'lucide-react';
import {
  CHAINS, createAgent, formatAmount, parseAmount, randomAddress, signAction, simulateAttack, toHex, verifyAction,
  type Action, type Agent, type Attack, type ChainId, type SignedAction, type Verdict,
} from '@/lib/pqa/index';
import { Cloth } from '@/components/cloth';
import { Field } from '@/components/field';
import { useLang, usePageMeta } from '@/lib/i18n';
import { cn } from '@/lib/utils';

interface Evidence {
  signed: SignedAction;
  verdict: Verdict | null;
  attack: Attack | null;
  /** The honest action an attack started from. */
  original: Action | null;
  ms: number | null;
}

interface AgentForm { name: string; limit: string; recipient: string }
interface ActionForm { amount: string; recipient: string }
type FieldError = 'name' | 'amount' | 'zero' | 'large' | 'address';

const DEFAULTS: Record<ChainId, { limit: string; amount: string }> = {
  solana: { limit: '2', amount: '1.25' },
  bnb: { limit: '0.25', amount: '0.12' },
  robinhood: { limit: '0.05', amount: '0.018' },
};

const ATTACKS: Attack[] = ['tamperAmount', 'swapRecipient', 'forgedKey', 'replay', 'expired', 'overLimit'];

function checkAmount(value: string, chain: ChainId, isLimit = false): true | FieldError {
  try {
    const units = parseAmount(value, chain);
    if (units === 0n) return 'zero';
    // The over-limit attack signs limit + 1, so that value has to be encodable too.
    if (isLimit) parseAmount(formatAmount(units + 1n, chain), chain);
    return true;
  } catch (error) {
    return error instanceof Error && error.message === 'Amount too large' ? 'large' : 'amount';
  }
}

const checkAddress = (value: string, chain: ChainId): true | FieldError =>
  new RegExp(`^0x[0-9a-f]{${chain === 'solana' ? 64 : 40}}$`, 'i').test(value.trim()) || 'address';

const short = (hex: string, head = 14, tail = 10) => (hex.length > head + tail + 1 ? `${hex.slice(0, head)}…${hex.slice(-tail)}` : hex);

function Step({ n, title, locked, children }: { n: number; title: string; locked?: string; children?: ReactNode }) {
  return (
    <section className="border-t-2 border-ink py-8">
      <h2 className={cn('display flex gap-4 text-2xl', locked && 'text-ink/60')}>
        <span className={cn(!locked && 'text-madder')}>{n}</span>
        {title}
      </h2>
      <div className="mt-5">{locked ? <p className="text-muted-foreground">{locked}</p> : children}</div>
    </section>
  );
}

export default function Lab() {
  const { t, pick, num, lang } = useLang();
  const still = useReducedMotion();
  const benchRef = useRef<HTMLDivElement>(null);
  const [chain] = useState<ChainId>('bnb');
  const [agent, setAgent] = useState<Agent | null>(null);
  const [evidence, setEvidence] = useState<Evidence | null>(null);
  const [lastAccepted, setLastAccepted] = useState<SignedAction | null>(null);
  const [tried, setTried] = useState<Attack[]>([]);
  const [failure, setFailure] = useState(false);

  const agentForm = useForm<AgentForm>({
    defaultValues: { name: 'Courier', limit: DEFAULTS.bnb.limit, recipient: randomAddress('bnb') },
  });
  const actionForm = useForm<ActionForm>({ defaultValues: { amount: '', recipient: '' } });

  usePageMeta(
    t('Agent lab | Post-Quantum Agents', 'Ajan laboratuvarı | Post-Quantum Agents'),
    t(
      'Create a crypto agent, sign an action with real ML-DSA in your browser, then try six attacks against it.',
      'Bir kripto ajanı oluştur, tarayıcında gerçek ML-DSA ile işlem imzala, sonra ona altı farklı saldırı dene.',
    ),
  );

  const info = CHAINS[chain];
  const errors: Record<FieldError, string> = {
    name: t('Give the agent a name.', 'Ajana bir ad ver.'),
    amount: t(`Enter a number such as 1.5, with at most ${info.decimals} decimals.`, `1,5 gibi bir sayı gir; en fazla ${info.decimals} ondalık basamak olabilir.`),
    zero: t('The amount must be more than zero.', 'Tutar sıfırdan büyük olmalı.'),
    large: t('That amount is too large for this chain.', 'Bu tutar bu zincir için çok büyük.'),
    address: t(`Enter 0x followed by ${chain === 'solana' ? 64 : 40} hex characters.`, `0x ile başlayan ve ardından ${chain === 'solana' ? 64 : 40} onaltılık karakter içeren bir adres gir.`),
  };
  const errorText = (message?: string) => (message ? errors[message as FieldError] : undefined);

  const attackCopy: Record<Attack, { name: string; plan: string; why: string }> = {
    tamperAmount: {
      name: t('Change the amount', 'Tutarı değiştir'),
      plan: t('Take a signed action and raise the amount by the smallest possible unit.', 'İmzalı bir işlemi al, tutarı mümkün olan en küçük birim kadar artır.'),
      why: t('The signature covers the exact amount. Change it by one unit and the signature belongs to a different message.', 'İmza tutarın tam değerini kapsar. Tek bir birim değişse bile imza artık başka bir mesaja aittir.'),
    },
    swapRecipient: {
      name: t('Redirect the money', 'Parayı başkasına yönlendir'),
      plan: t("Keep the signature but swap in the attacker's address.", 'İmzayı koru ama alıcıyı saldırganın adresiyle değiştir.'),
      why: t('Two locks hold here. The signature no longer fits the message, and the new address is not one the agent may pay.', 'Burada iki kilit birden tutar. İmza artık mesaja uymaz ve yeni adres, ajanın ödeme yapabileceği adres değildir.'),
    },
    forgedKey: {
      name: t('Forge the key', 'Sahte anahtar kullan'),
      plan: t('Sign a perfectly normal action, but with a different key.', 'Tamamen normal bir işlemi farklı bir anahtarla imzala.'),
      why: t("Every rule passes, but the signature does not match this agent's public key. Knowing the rules is not enough.", 'Bütün kurallar geçer ama imza bu ajanın açık anahtarıyla eşleşmez. Kuralları bilmek yetmez.'),
    },
    replay: {
      name: t('Send it twice', 'İki kez gönder'),
      plan: t('Resend your last accepted action, byte for byte.', 'Son kabul edilen işlemini bire bir aynı baytlarla yeniden gönder.'),
      why: t('The signature is genuine, but its number was used up when the action was accepted. Each number works once.', 'İmza gerçek, ancak sıra numarası işlem kabul edildiğinde kullanıldı. Her numara yalnızca bir kez geçerlidir.'),
    },
    expired: {
      name: t('Use an old signature', 'Eski imzayı kullan'),
      plan: t('Present an action that was signed an hour ago.', 'Bir saat önce imzalanmış bir işlemi sun.'),
      why: t('The agent really signed it, but permission lasted five minutes. A forgotten signature cannot come back later.', 'Ajan bunu gerçekten imzaladı ama izin beş dakika geçerliydi. Unutulmuş bir imza sonradan kullanılamaz.'),
    },
    overLimit: {
      name: t('Overspend', 'Limiti aş'),
      plan: t('Make the agent itself sign one unit more than its limit.', 'Ajanın kendisine, limitinden bir birim fazlasını imzalat.'),
      why: t('The key is right and the signature is valid. The limit still wins, so a misled agent cannot spend past it in one action.', 'Anahtar doğru, imza geçerli. Yine de limit belirleyicidir; yanıltılmış bir ajan bile tek işlemde bunun üzerine çıkamaz.'),
    },
  };

  const showBench = () => {
    if (window.innerWidth < 1024) {
      requestAnimationFrame(() => benchRef.current?.scrollIntoView({ behavior: still ? 'auto' : 'smooth', block: 'start' }));
    }
  };

  const startOver = () => {
    setAgent(null);
    setEvidence(null);
    setLastAccepted(null);
    setTried([]);
    setFailure(false);
  };

  const attempt = (work: () => void) => {
    try {
      setFailure(false);
      work();
    } catch {
      setFailure(true);
    }
  };

  const onCreate = agentForm.handleSubmit((v) => attempt(() => {
    const recipient = v.recipient.trim();
    setAgent(createAgent({ name: v.name.trim(), chain, limit: parseAmount(v.limit, chain), allowedRecipient: recipient }));
    const suggested = parseAmount(DEFAULTS[chain].amount, chain) <= parseAmount(v.limit, chain) ? DEFAULTS[chain].amount : v.limit;
    actionForm.reset({ amount: suggested, recipient });
  }));

  const onSign = actionForm.handleSubmit((v) => attempt(() => {
    if (!agent) return;
    const start = performance.now();
    const signed = signAction(agent, { recipient: v.recipient.trim(), amount: parseAmount(v.amount, chain) });
    setEvidence({ signed, verdict: null, attack: null, original: null, ms: performance.now() - start });
    showBench();
  }));

  const onVerify = () => attempt(() => {
    if (!agent || !evidence || evidence.verdict) return;
    const verdict = verifyAction(agent, evidence.signed);
    setEvidence({ ...evidence, verdict });
    if (verdict.accepted) {
      setLastAccepted(evidence.signed);
      setAgent({ ...agent, nonce: agent.nonce + 1 });
    }
  });

  const onAttack = (attack: Attack) => attempt(() => {
    if (!agent || !lastAccepted) return;
    // Everything except replay starts from a fresh honest action, so only the attack itself can fail.
    const base = attack === 'replay'
      ? lastAccepted
      : signAction(agent, { recipient: agent.allowedRecipient, amount: lastAccepted.action.amount });
    const hostile = simulateAttack(agent, attack, base);
    setEvidence({ signed: hostile, verdict: verifyAction(agent, hostile), attack, original: base.action, ms: null });
    setTried((list) => (list.includes(attack) ? list : [...list, attack]));
    showBench();
  });

  const time = (seconds: number) =>
    new Date(seconds * 1000).toLocaleTimeString(lang === 'tr' ? 'tr-TR' : 'en-GB');

  const describe = (a: Action) => [
    { id: 'amount', label: t('Amount', 'Tutar'), value: `${formatAmount(a.amount, a.chain)} ${CHAINS[a.chain].unit}` },
    { id: 'recipient', label: t('Recipient', 'Alıcı'), value: short(a.recipient, 12, 8) },
    { id: 'nonce', label: t('Action number', 'Sıra numarası'), value: String(a.nonce) },
    { id: 'deadline', label: t('Valid until', 'Son geçerlilik'), value: time(a.deadline) },
  ];

  const verdict = evidence?.verdict ?? null;
  const originalRows = evidence?.original ? describe(evidence.original) : null;
  const agentErrors = agentForm.formState.errors;
  const actionErrors = actionForm.formState.errors;

  return (
    <>
      <div className="border-b-2 border-ink bg-rose">
        <div className="wrap flex flex-wrap items-end justify-between gap-x-12 gap-y-4 py-8 lg:py-10">
          <h1 className="display text-4xl sm:text-6xl">{t('Agent lab', 'Ajan laboratuvarı')}</h1>
          <p className="max-w-[58ch] leading-relaxed">
            {t(
              'The keys and signatures here are real and made in your browser. The money is not: nothing is sent to any chain, and the keys vanish when you leave this page.',
              'Buradaki anahtarlar ve imzalar gerçektir, tarayıcında üretilir. Para gerçek değildir: hiçbir zincire bir şey gönderilmez ve anahtarlar sayfadan çıkınca silinir.',
            )}
          </p>
        </div>
      </div>

      <div className="wrap grid gap-x-16 gap-y-6 py-8 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] lg:py-12">
        <div className="[&>section:first-child]:border-t-0 [&>section:first-child]:pt-0">
          <Step n={1} title={agent ? agent.name : t('Create an agent', 'Bir ajan oluştur')}>
            {agent ? (
              <div data-testid="card-agent">
                <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
                  {[
                    [t('Chain', 'Zincir'), info.name],
                    [t('Limit per action', 'İşlem başı limit'), `${formatAmount(agent.limit, chain)} ${info.unit}`],
                    [t('May only pay', 'Yalnızca şuna öder'), short(agent.allowedRecipient, 12, 8)],
                    [t('Next action number', 'Sonraki sıra numarası'), String(agent.nonce)],
                    [t('Simulated account', 'Simüle hesap'), short(agent.account, 12, 8)],
                    [t(`Public key, ${num(agent.publicKey.length)} bytes`, `Açık anahtar, ${num(agent.publicKey.length)} bayt`), short(toHex(agent.publicKey), 12, 8)],
                  ].map(([k, v]) => (
                    <div key={k}>
                      <dt className="text-sm text-muted-foreground">{k}</dt>
                      <dd className="mono mt-0.5 break-words text-sm font-medium">{v}</dd>
                    </div>
                  ))}
                </dl>
                <button type="button" className="link mt-6 inline-flex min-h-11 items-center gap-2" onClick={startOver} data-testid="button-start-over">
                  <RotateCcw className="size-4" /> {t('Discard and start over', 'Sil ve baştan başla')}
                </button>
              </div>
            ) : (
              <form onSubmit={onCreate} noValidate className="space-y-5">
                <div className="grid gap-5 sm:grid-cols-2">
                  <Field id="agent-name" label={t('Name', 'Ad')} error={errorText(agentErrors.name?.message)}>
                    <input
                      id="agent-name" className="field" maxLength={32} autoComplete="off" aria-invalid={!!agentErrors.name}
                      aria-describedby="agent-name-note" data-testid="input-agent-name"
                      {...agentForm.register('name', { validate: (v) => !!v.trim() || 'name' })}
                    />
                  </Field>
                  <Field id="agent-limit" label={t(`Limit per action (${info.unit})`, `İşlem başı limit (${info.unit})`)} error={errorText(agentErrors.limit?.message)}>
                    <input
                      id="agent-limit" className="field mono" inputMode="decimal" autoComplete="off" aria-invalid={!!agentErrors.limit}
                      aria-describedby="agent-limit-note" data-testid="input-agent-limit"
                      {...agentForm.register('limit', { validate: (v) => checkAmount(v, chain, true) })}
                    />
                  </Field>
                </div>
                <Field
                  id="agent-recipient" label={t('Allowed recipient', 'İzinli alıcı')} error={errorText(agentErrors.recipient?.message)}
                  hint={t('The only address this agent may pay. We made one up for you.', 'Bu ajanın ödeme yapabileceği tek adres. Senin için rastgele bir tane ürettik.')}
                >
                  <div className="flex gap-2">
                    <input
                      id="agent-recipient" className="field mono min-w-0 !text-sm" spellCheck={false} autoComplete="off" aria-invalid={!!agentErrors.recipient}
                      aria-describedby="agent-recipient-note" data-testid="input-agent-recipient"
                      {...agentForm.register('recipient', { validate: (v) => checkAddress(v, chain) })}
                    />
                    <button
                      type="button" className="btn btn-line !px-3" data-testid="button-random-recipient"
                      aria-label={t('Generate another address', 'Başka bir adres üret')} title={t('Generate another address', 'Başka bir adres üret')}
                      onClick={() => agentForm.setValue('recipient', randomAddress(chain), { shouldValidate: true })}
                    >
                      <Dices className="size-5" />
                    </button>
                  </div>
                </Field>
                <button type="submit" className="btn btn-ink w-full sm:w-auto" data-testid="button-create-agent">
                  {t('Create agent and key', 'Ajanı ve anahtarını oluştur')}
                </button>
              </form>
            )}
          </Step>

          <Step n={2} title={t('Propose an action', 'Bir işlem öner')} locked={agent ? undefined : t('Create an agent first.', 'Önce bir ajan oluştur.')}>
            <form onSubmit={onSign} noValidate className="space-y-5">
              <Field
                id="action-amount" label={t(`Send (${info.unit})`, `Gönder (${info.unit})`)} error={errorText(actionErrors.amount?.message)}
                hint={t('Go over the limit if you like. The verifier will notice.', 'İstersen limiti aş. Doğrulayıcı fark edecek.')}
              >
                <input
                  id="action-amount" className="field mono" inputMode="decimal" autoComplete="off" aria-invalid={!!actionErrors.amount}
                  aria-describedby="action-amount-note" data-testid="input-action-amount"
                  {...actionForm.register('amount', { validate: (v) => checkAmount(v, chain) })}
                />
              </Field>
              <Field id="action-recipient" label={t('To', 'Alıcı')} error={errorText(actionErrors.recipient?.message)}>
                <input
                  id="action-recipient" className="field mono !text-sm" spellCheck={false} autoComplete="off" aria-invalid={!!actionErrors.recipient}
                  aria-describedby="action-recipient-note" data-testid="input-action-recipient"
                  {...actionForm.register('recipient', { validate: (v) => checkAddress(v, chain) })}
                />
              </Field>
              <div className="-mt-3 flex flex-wrap gap-x-6">
                <button type="button" className="link min-h-11 text-sm" data-testid="button-use-allowed" onClick={() => agent && actionForm.setValue('recipient', agent.allowedRecipient, { shouldValidate: true })}>
                  {t('Use the allowed address', 'İzinli adresi kullan')}
                </button>
                <button type="button" className="link min-h-11 text-sm" data-testid="button-use-stranger" onClick={() => actionForm.setValue('recipient', randomAddress(chain), { shouldValidate: true })}>
                  {t('Use a stranger', 'Yabancı bir adres kullan')}
                </button>
              </div>
              <button type="submit" className="btn btn-ink w-full sm:w-auto" data-testid="button-sign-action">
                <PenLine className="size-5" /> {t('Sign with the agent key', 'Ajanın anahtarıyla imzala')}
              </button>
            </form>
          </Step>

          <Step
            n={3} title={t('Attack it', 'Ona saldır')}
            locked={lastAccepted ? undefined : t('Get one action accepted to unlock the six attacks.', 'Altı saldırıyı açmak için bir işlemin kabul edilmesini sağla.')}
          >
            <p className="mb-4" data-testid="text-attack-count">
              {tried.length === 0
                ? t('Each attack runs against the agent you just made.', 'Her saldırı az önce oluşturduğun ajana karşı çalışır.')
                : t(`${tried.length} of 6 tried, ${tried.length} rejected.`, `6 saldırıdan ${tried.length} tanesi denendi, ${tried.length} tanesi reddedildi.`)}
            </p>
            <ul className="border-t border-ink/40">
              {ATTACKS.map((a) => (
                <li key={a} className="border-b border-ink/40">
                  <button
                    type="button" onClick={() => onAttack(a)} aria-pressed={evidence?.attack === a} data-testid={`button-attack-${a}`}
                    className={cn('flex w-full items-start justify-between gap-4 px-3 py-3.5 text-left transition-colors', evidence?.attack === a ? 'bg-ink text-paper' : 'hover:bg-rose/60')}
                  >
                    <span>
                      <span className="block font-bold">{attackCopy[a].name}</span>
                      <span className="mt-0.5 block text-sm opacity-85">{attackCopy[a].plan}</span>
                    </span>
                    {tried.includes(a) && (
                      <span className="mt-0.5 grid size-6 shrink-0 place-items-center bg-madder text-paper">
                        <X className="size-4" aria-label={t('Rejected', 'Reddedildi')} />
                      </span>
                    )}
                  </button>
                </li>
              ))}
            </ul>
          </Step>
        </div>

        <div ref={benchRef} className="scroll-mt-24">
          <div className="border-2 border-ink bg-card lg:sticky lg:top-24">
            {failure && (
              <p role="alert" className="bg-madder p-4 font-semibold text-paper" data-testid="status-lab-error">
                {t('Your browser could not finish that step. Try it again, or start over with a new agent.', 'Tarayıcın bu adımı tamamlayamadı. Yeniden dene veya yeni bir ajanla baştan başla.')}
              </p>
            )}
            {!evidence ? (
              <div className="grid min-h-[24rem] lg:min-h-[36rem]" data-testid="status-bench-empty">
                <div
                  className="col-start-1 row-start-1"
                  aria-hidden="true"
                  style={{ backgroundImage: 'repeating-linear-gradient(90deg, hsl(346 76% 82%) 0 3px, transparent 3px 16px)' }}
                />
                <div className="z-10 col-start-1 row-start-1 m-6 max-w-sm self-end bg-ink p-6 text-paper sm:m-10">
                  <p className="display text-2xl">
                    {agent ? t(`${agent.name} is ready.`, `${agent.name} hazır.`) : t('The loom is empty.', 'Tezgâh boş.')}
                  </p>
                  <p className="mt-3 leading-relaxed text-paper/85">
                    {agent
                      ? t('Propose an action and sign it. The signature will be woven here.', 'Bir işlem öner ve imzala. İmza burada dokunacak.')
                      : t('Create an agent, then sign something. Every signature makes its own cloth.', 'Bir ajan oluştur, sonra bir şey imzala. Her imza kendi kumaşını dokur.')}
                  </p>
                </div>
              </div>
            ) : (
              <>
                <div
                  role="status" data-testid="status-verdict"
                  className={cn('flex flex-wrap items-center justify-between gap-3 border-b-2 border-ink px-5 py-4', !verdict ? 'bg-saffron' : verdict.accepted ? 'bg-teal text-paper' : 'bg-madder text-paper')}
                >
                  <p className="display flex items-center gap-3 text-2xl sm:text-3xl">
                    {verdict && (verdict.accepted ? <Check className="size-7" /> : <X className="size-7" />)}
                    {!verdict ? t('Signed, not yet checked', 'İmzalandı, henüz kontrol edilmedi') : verdict.accepted ? t('Accepted', 'Kabul edildi') : t('Rejected', 'Reddedildi')}
                  </p>
                  {evidence.attack && <p className="font-bold">{attackCopy[evidence.attack].name}</p>}
                </div>

                <div className="grid gap-6 p-5 sm:grid-cols-[11rem_1fr] sm:p-6">
                  <div className="max-w-[11rem]">
                    <Cloth
                      bytes={evidence.signed.signature} cols={info.signatureBytes === 2420 ? 44 : 51} animate
                      className={cn('transition-[filter] duration-500', verdict && !verdict.accepted && 'grayscale')}
                      label={t('This signature drawn as a cloth, one cell per byte', 'Bu imzanın kumaş hâli, bayt başına bir hücre')}
                    />
                  </div>
                  <div className="min-w-0 space-y-5">
                    <dl>
                      {describe(evidence.signed.action).map((row, i) => {
                        const before = originalRows?.[i]?.value;
                        const changed = before !== undefined && before !== row.value;
                        return (
                          <div key={row.id} className="grid grid-cols-[7.5rem_1fr] gap-3 border-b border-ink/20 py-1.5" data-testid={`row-action-${row.id}`}>
                            <dt className="text-sm text-muted-foreground">{row.label}</dt>
                            <dd className="mono min-w-0 break-words text-[0.8rem] leading-5">
                              {changed && <del className="block opacity-70">{before}</del>}
                              <span className={cn(changed && 'bg-saffron px-1 font-bold')}>{row.value}</span>
                            </dd>
                          </div>
                        );
                      })}
                    </dl>
                    <div>
                      <p className="text-sm text-muted-foreground">
                        {t(`Message that is signed, ${num(evidence.signed.message.length)} bytes`, `İmzalanan mesaj, ${num(evidence.signed.message.length)} bayt`)}
                      </p>
                      <p className="mono mt-0.5 break-all text-[0.8rem]" data-testid="text-message">{short(toHex(evidence.signed.message), 24, 12)}</p>
                    </div>
                    <div>
                      <p className="text-sm text-muted-foreground">
                        {t(`${info.algorithm} signature, ${num(evidence.signed.signature.length)} bytes`, `${info.algorithm} imzası, ${num(evidence.signed.signature.length)} bayt`)}
                        {evidence.ms !== null && t(`, made in ${num(Math.max(1, Math.round(evidence.ms)))} ms`, `, ${num(Math.max(1, Math.round(evidence.ms)))} ms içinde üretildi`)}
                      </p>
                      <p className="mono mt-0.5 break-all text-[0.8rem]" data-testid="text-signature">{short(toHex(evidence.signed.signature), 24, 12)}</p>
                    </div>
                  </div>
                </div>

                {!verdict ? (
                  <div className="border-t-2 border-ink p-5 sm:p-6">
                    <button type="button" className="btn btn-ink w-full" onClick={onVerify} data-testid="button-verify">
                      <ShieldCheck className="size-5" /> {t('Send to the verifier', 'Doğrulayıcıya gönder')}
                    </button>
                  </div>
                ) : (
                  <div className="border-t-2 border-ink p-5 sm:p-6">
                    {evidence.attack && (
                      <p className="mb-5 text-lg leading-relaxed" data-testid="text-attack-why">{attackCopy[evidence.attack].why}</p>
                    )}
                    <ul className="grid gap-x-8 sm:grid-cols-2" key={toHex(evidence.signed.signature.slice(0, 8)) + (evidence.attack ?? '')}>
                      {verdict.checks.map((c, i) => (
                        <motion.li
                          key={c.id}
                          initial={still ? false : { opacity: 0, x: -10 }}
                          animate={{ opacity: 1, x: 0 }}
                          transition={{ delay: i * 0.07, duration: 0.25 }}
                          className="flex gap-3 border-t border-ink/20 py-3"
                          data-testid={`check-${c.id}`}
                        >
                          <span className={cn('mt-0.5 grid size-6 shrink-0 place-items-center text-paper', c.ok ? 'bg-teal' : 'bg-madder')}>
                            {c.ok
                              ? <Check className="size-4" aria-label={t('Passed', 'Geçti')} />
                              : <X className="size-4" aria-label={t('Failed', 'Başarısız')} />}
                          </span>
                          <span>
                            <span className="block font-bold leading-6">{pick(c.label)}</span>
                            <span className={cn('block text-sm leading-snug', c.ok ? 'text-muted-foreground' : 'font-semibold text-madder')}>{pick(c.detail)}</span>
                          </span>
                        </motion.li>
                      ))}
                    </ul>
                    {verdict.accepted && agent && (
                      <p className="mt-4 bg-rose p-4 leading-relaxed" data-testid="text-accepted-next">
                        {t(
                          `Number ${evidence.signed.action.nonce} is now used up and the agent moves on to ${agent.nonce}. The attacks are unlocked in step 3.`,
                          `${evidence.signed.action.nonce} numarası artık kullanıldı, ajan ${agent.nonce} numarasına geçti. Saldırılar 3. adımda açıldı.`,
                        )}
                      </p>
                    )}
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      </div>
    </>
  );
}
