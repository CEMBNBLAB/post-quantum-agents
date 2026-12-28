// One session agent: its on-chain policy, the kill switch, violation tests, the bot bundle and its listing.
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { formatEther, getAddress, parseEther, ZeroAddress } from 'ethers';
import { Link } from 'wouter';
import { Copy, Download, OctagonX } from 'lucide-react';
import { listInRegistry, ownerCall, reader, type Studio } from '@/components/studio/shared';
import { useLang } from '@/lib/i18n';
import { downloadJson } from '@/lib/download';
import { MIN_PASSPHRASE } from '@/lib/keystore-core';
import { encodeSelfCall } from '@/lib/onchain/safe';
import { agentKeyHash, readSession, sealAgentBundle, signAgentPayment, simulatePayment, statusOf, type Session, type SessionAgent } from '@/lib/onchain/session';
import { bnb, code, short } from '@/lib/safe-ui';

export const useAgentSession = (account: string, keyHash: string, tick: unknown) => {
  const [session, setSession] = useState<Session | null>(null);
  const load = useCallback(() => readSession(reader, account, keyHash).then(setSession, () => {}), [account, keyHash]);
  useEffect(() => { void load(); }, [load, tick]);
  return { session, reload: load };
};

const snippet = (file: string) => `// npm i ethers @noble/post-quantum   (put pqa-agent.mjs next to this file)
import { readFileSync } from 'node:fs';
import { loadAgent } from './pqa-agent.mjs';
const agent = await loadAgent(readFileSync('${file}', 'utf8'), process.env.PQA_AGENT_PASSPHRASE);
console.log(await agent.pay(agent.targets[0], '0.0001')); // ML-DSA-65 signed, gasless`;

export function AgentCard({ studio, agent, session, reload, onRegisterOnChain, onRemove, children }: {
  studio: Studio;
  agent: SessionAgent;
  session: Session | null;
  reload: () => Promise<void>;
  onRegisterOnChain: () => void;
  onRemove: () => void;
  children: ReactNode;
}) {
  const { t } = useLang();
  const { record, state, busy, run } = studio;
  const account = record.address!;
  const keyHash = agentKeyHash(agent.seed);
  const status = session ? statusOf(session, state.now) : null;
  const [test, setTest] = useState<{ label: string; result: string | null } | null>(null);
  const [pass, setPass] = useState('');
  const [note, setNote] = useState<string | null>(null);
  const file = `${agent.kind}.pqa-agent.json`;

  const labels = {
    none: t('Not on chain yet', 'Henüz zincirde değil'), active: t('Active', 'Etkin'),
    expired: t('Expired', 'Süresi doldu'), revoked: t('Revoked', 'İptal edildi'),
  };

  const revoke = () => run(async () => {
    await ownerCall(studio, encodeSelfCall('revokeSessionAgent', [keyHash]));
    setTest(null);
    await reload();
    await studio.refresh();
  });

  // Real questions to the real contract (eth_call): nothing is sent and no gas is spent.
  const violate = (label: string, target: string, value: bigint) => run(async () => {
    setTest(null);
    const fresh = await readSession(reader, account, keyHash);
    const block = await reader.getBlock('latest');
    const signed = signAgentPayment(account, agent.seed, fresh.nonce, block!.timestamp, target, value);
    setTest({ label, result: await simulatePayment(reader, account, signed, state.version) });
  });

  const download = () => run(async () => {
    setNote(null);
    if (pass.length < MIN_PASSPHRASE) return setNote(t(`Use at least ${MIN_PASSPHRASE} characters for the bot’s passphrase.`, `Bot parolası en az ${MIN_PASSPHRASE} karakter olmalı.`));
    downloadJson(JSON.stringify(await sealAgentBundle(agent, account, `${window.location.origin}/api`, pass), null, 2), file);
    setPass('');
  });

  const list = () => run(async () => {
    setNote(null);
    await listInRegistry(record, keyHash, agent.kind, agent.name);
    setNote(t('Listed in the registry.', 'Kayıt defterine eklendi.'));
  });

  return (
    <article className="border-2 border-ink bg-card" data-testid={`card-agent-${agent.kind}`}>
      <header className="flex flex-wrap items-center justify-between gap-3 border-b-2 border-ink p-4">
        <div>
          <h3 className="display text-2xl">{agent.name}</h3>
          <p className="mono text-xs">{agent.kind === 'guard' ? 'Guard' : 'Treasury'} · ML-DSA-65 {code(keyHash)}</p>
        </div>
        <p className={`px-3 py-1 font-bold ${status === 'active' ? 'bg-teal text-paper' : status === 'none' || !status ? 'bg-saffron' : 'bg-madder text-paper'}`} data-testid="status-agent">{status ? labels[status] : '…'}</p>
      </header>

      <div className="space-y-6 p-4">
        {session && session.registered && (
          <dl className="grid gap-3 text-sm sm:grid-cols-4">
            <div><dt className="text-muted-foreground">{t('Per payment', 'İşlem başı')}</dt><dd className="mono font-semibold">{session.perTx ? bnb(session.perTx) : '—'}</dd></div>
            <div><dt className="text-muted-foreground">{t('Used / 24 h cap', 'Kullanılan / 24 saat')}</dt><dd className="mono font-semibold" data-testid="text-agent-used">{formatEther(session.spent)} / {bnb(session.daily)}</dd></div>
            <div><dt className="text-muted-foreground">{t('Expires', 'Bitiş')}</dt><dd className="font-semibold">{new Date(session.expiresAt * 1000).toLocaleString()}</dd></div>
            <div><dt className="text-muted-foreground">{t('May only pay', 'Yalnızca şunlara öder')}</dt><dd className="mono">{agent.targets.map((a) => short(a)).join(', ')}</dd></div>
          </dl>
        )}

        {status === 'none' && (
          <button type="button" className="btn btn-ink" disabled={busy} onClick={onRegisterOnChain} data-testid="button-register-agent">{t('Put the policy on chain', 'Kuralı zincire yaz')}</button>
        )}

        {status === 'active' && (
          <div className="bg-rose p-4">
            <button type="button" className="btn w-full justify-center bg-madder text-lg text-paper sm:w-auto" disabled={busy} onClick={revoke} data-testid="button-revoke-agent">
              <OctagonX className="size-6" aria-hidden="true" /> {t('Kill-Switch: Revoke Agent', 'Acil Durdurma: Ajanı İptal Et')}
            </button>
            <p className="mt-2 text-sm">{t('You sign with your wallet’s key. Once confirmed, the contract refuses everything this agent signs, even if its server is compromised.', 'Cüzdan anahtarınla imzalarsın. Onaylandığı anda sözleşme, sunucusu ele geçirilse bile bu ajanın imzaladığı her şeyi reddeder.')}</p>
          </div>
        )}

        {children}

        {session?.registered && (
          <section>
            <h4 className="font-bold">{t('Try to break the policy', 'Kuralı çiğnemeyi dene')}</h4>
            <p className="text-sm text-muted-foreground">{t('The agent signs, and the contract on testnet answers. Nothing is sent.', 'Ajan imzalar, testnetteki sözleşme cevap verir. Hiçbir şey gönderilmez.')}</p>
            <div className="mt-2 flex flex-wrap gap-2">
              <button type="button" className="btn btn-line" disabled={busy} data-testid="button-try-over" onClick={() => violate(t('Over-limit transfer', 'Limit üstü transfer'), agent.targets[0], (session.perTx || parseEther('0.001')) + 1n)}>{t('Try over-limit transfer', 'Limit üstü transferi dene')}</button>
              <button type="button" className="btn btn-line" disabled={busy} data-testid="button-try-target" onClick={() => violate(t('Unlisted recipient', 'Listede olmayan alıcı'), getAddress(ZeroAddress.slice(0, -4) + 'dead'), 1n)}>{t('Try an unlisted recipient', 'Listede olmayan alıcıyı dene')}</button>
              <button type="button" className="btn btn-line" disabled={busy} data-testid="button-try-normal" onClick={() => violate(t('A tiny allowed payment', 'Küçük, izinli bir ödeme'), agent.targets[0], 1n)}>{t('Try an allowed payment', 'İzinli ödemeyi dene')}</button>
            </div>
            {test && (
              <p role="status" className={`mt-2 p-3 font-bold text-paper ${test.result ? 'bg-madder' : 'bg-teal'}`} data-testid="status-violation">
                {test.label}: {!test.result ? t('the contract would accept it', 'sözleşme kabul ederdi')
                  // Violation codes are upper case; the contract's error names are not.
                  : /^[A-Z_]+$/.test(test.result) ? t(`Not paid (${test.result}). If submitted, it is recorded as a strike.`, `Ödenmez (${test.result}). Gönderilirse ihlal olarak kaydedilir.`)
                    : t(`Rejected by the contract (${test.result})`, `Sözleşme reddetti (${test.result})`)}
              </p>
            )}
          </section>
        )}

        {status === 'active' && (
          <details className="border-2 border-ink p-4">
            <summary className="cursor-pointer font-bold" data-testid="summary-bundle">{t('Bot / MCP agent key bundle', 'Bot / MCP ajan anahtar paketi')}</summary>
            <p className="mt-3 text-sm">{t('The file holds only this agent’s key, encrypted with a passphrase you choose for the bot. Your wallet key is not in it.', 'Dosyada yalnızca bu ajanın anahtarı bulunur ve bot için seçtiğin parolayla şifrelenir. Cüzdan anahtarın içinde değildir.')}</p>
            <div className="mt-3 flex flex-wrap items-end gap-3">
              <label className="block text-sm font-bold">{t('Bot passphrase', 'Bot parolası')}<input type="password" autoComplete="new-password" className="field mt-1" value={pass} onChange={(e) => setPass(e.target.value)} data-testid="input-bundle-pass" /></label>
              <button type="button" className="btn btn-ink" disabled={busy} onClick={download} data-testid="button-bundle"><Download className="size-5" />{file}</button>
              <a className="btn btn-line" href={`${import.meta.env.BASE_URL}pqa-agent.mjs`} download data-testid="link-sdk"><Download className="size-5" />pqa-agent.mjs</a>
            </div>
            <pre className="mono mt-3 overflow-x-auto bg-ink p-3 text-xs text-paper" data-testid="text-snippet">{snippet(file)}</pre>
            <button type="button" className="btn btn-line mt-2" onClick={() => navigator.clipboard.writeText(snippet(file)).then(() => setNote(t('Copied.', 'Kopyalandı.')), () => {})}><Copy className="size-5" />{t('Copy the code', 'Kodu kopyala')}</button>
          </details>
        )}

        <div className="flex flex-wrap items-center gap-4">
          {status === 'active' && <button type="button" className="btn btn-line" disabled={busy} onClick={list} data-testid="button-list-agent">{t('List in the public registry', 'Herkese açık kayıt defterine ekle')}</button>}
          <Link href="/hub" className="link min-h-11 content-center">{t('See the registry', 'Kayıt defterini gör')}</Link>
          {status && status !== 'active' && <button type="button" className="link min-h-11" onClick={onRemove} data-testid="button-remove-agent">{t('Remove from this browser', 'Bu tarayıcıdan sil')}</button>}
        </div>
        {note && <p role="status" className="bg-saffron p-3 font-semibold" data-testid="status-agent-note">{note}</p>}
      </div>
    </article>
  );
}
