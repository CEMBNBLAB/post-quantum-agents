// One session agent: its on-chain policy, the kill switch, violation tests, the bot bundle and its listing.
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { formatEther, getAddress, parseEther, ZeroAddress } from 'ethers';
import { Link } from 'wouter';
import { Copy, Download, OctagonX } from 'lucide-react';
import { listInRegistry, ownerCall, reader, type Studio } from '@/components/studio/shared';
import { browserLocale, useLang } from '@/lib/i18n';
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
  const { t, lang } = useLang();
  const { record, state, busy, run } = studio;
  const account = record.address!;
  const keyHash = agentKeyHash(agent.seed);
  const status = session ? statusOf(session, state.now) : null;
  const [test, setTest] = useState<{ label: string; result: string | null } | null>(null);
  const [pass, setPass] = useState('');
  const [note, setNote] = useState<string | null>(null);
  const file = `${agent.kind}.pqa-agent.json`;

  const labels = {
    none: t('Not on chain yet', 'Henüz zincirde değil', '尚未上链'), active: t('Active', 'Etkin', '有效'),
    expired: t('Expired', 'Süresi doldu', '已过期'), revoked: t('Revoked', 'İptal edildi', '已撤销'),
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
    if (pass.length < MIN_PASSPHRASE) return setNote(t(`Use at least ${MIN_PASSPHRASE} characters for the bot’s passphrase.`, `Bot parolası en az ${MIN_PASSPHRASE} karakter olmalı.`, `机器人密码短语至少需要 ${MIN_PASSPHRASE} 个字符。`));
    downloadJson(JSON.stringify(await sealAgentBundle(agent, account, `${window.location.origin}/api`, pass), null, 2), file);
    setPass('');
  });

  const list = () => run(async () => {
    setNote(null);
    await listInRegistry(record, keyHash, agent.kind, agent.name);
    setNote(t('Listed in the registry.', 'Kayıt defterine eklendi.', '已列入注册表。'));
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
            <div><dt className="text-muted-foreground">{t('Per payment', 'İşlem başı', '单笔限额')}</dt><dd className="mono font-semibold">{session.perTx ? bnb(session.perTx) : '—'}</dd></div>
            <div><dt className="text-muted-foreground">{t('Used / 24 h cap', 'Kullanılan / 24 saat', '已使用 / 24 小时上限')}</dt><dd className="mono font-semibold" data-testid="text-agent-used">{formatEther(session.spent)} / {bnb(session.daily)}</dd></div>
            <div><dt className="text-muted-foreground">{t('Expires', 'Bitiş', '到期时间')}</dt><dd className="font-semibold">{new Date(session.expiresAt * 1000).toLocaleString(browserLocale(lang))}</dd></div>
            <div><dt className="text-muted-foreground">{t('May only pay', 'Yalnızca şunlara öder', '仅可付款给')}</dt><dd className="mono">{agent.targets.map((a) => short(a)).join(', ')}</dd></div>
          </dl>
        )}

        {status === 'none' && (
          <button type="button" className="btn btn-ink" disabled={busy} onClick={onRegisterOnChain} data-testid="button-register-agent">{t('Put the policy on chain', 'Kuralı zincire yaz', '将规则上链')}</button>
        )}

        {status === 'active' && (
          <div className="bg-rose p-4">
            <button type="button" className="btn w-full justify-center bg-madder text-lg text-paper sm:w-auto" disabled={busy} onClick={revoke} data-testid="button-revoke-agent">
              <OctagonX className="size-6" aria-hidden="true" /> {t('Kill-Switch: Revoke Agent', 'Acil Durdurma: Ajanı İptal Et', '紧急开关：撤销代理')}
            </button>
            <p className="mt-2 text-sm">{t('You sign with your wallet’s key. Once confirmed, the contract refuses everything this agent signs, even if its server is compromised.', 'Cüzdan anahtarınla imzalarsın. Onaylandığı anda sözleşme, sunucusu ele geçirilse bile bu ajanın imzaladığı her şeyi reddeder.', '你使用钱包密钥签名。确认后，即使代理服务器遭到入侵，合约也会拒绝此代理签署的所有内容。')}</p>
          </div>
        )}

        {children}

        {session?.registered && (
          <section>
            <h4 className="font-bold">{t('Try to break the policy', 'Kuralı çiğnemeyi dene', '尝试违反规则')}</h4>
            <p className="text-sm text-muted-foreground">{t('The agent signs, and the contract on testnet answers. Nothing is sent.', 'Ajan imzalar, testnetteki sözleşme cevap verir. Hiçbir şey gönderilmez.', '代理进行签名，测试网上的合约会给出响应。不会发送任何内容。')}</p>
            <div className="mt-2 flex flex-wrap gap-2">
              <button type="button" className="btn btn-line" disabled={busy} data-testid="button-try-over" onClick={() => violate(t('Over-limit transfer', 'Limit üstü transfer', '超限转账'), agent.targets[0], (session.perTx || parseEther('0.001')) + 1n)}>{t('Try over-limit transfer', 'Limit üstü transferi dene', '尝试超限转账')}</button>
              <button type="button" className="btn btn-line" disabled={busy} data-testid="button-try-target" onClick={() => violate(t('Unlisted recipient', 'Listede olmayan alıcı', '未列入白名单的收款人'), getAddress(ZeroAddress.slice(0, -4) + 'dead'), 1n)}>{t('Try an unlisted recipient', 'Listede olmayan alıcıyı dene', '尝试向未列入白名单的收款人付款')}</button>
              <button type="button" className="btn btn-line" disabled={busy} data-testid="button-try-normal" onClick={() => violate(t('A tiny allowed payment', 'Küçük, izinli bir ödeme', '一笔获准的小额付款'), agent.targets[0], 1n)}>{t('Try an allowed payment', 'İzinli ödemeyi dene', '尝试获准付款')}</button>
            </div>
            {test && (
              <p role="status" className={`mt-2 p-3 font-bold text-paper ${test.result ? 'bg-madder' : 'bg-teal'}`} data-testid="status-violation">
                {test.label}: {!test.result ? t('the contract would accept it', 'sözleşme kabul ederdi', '合约会接受')
                  // Violation codes are upper case; the contract's error names are not.
                  : /^[A-Z_]+$/.test(test.result) ? t(`Not paid (${test.result}). If submitted, it is recorded as a strike.`, `Ödenmez (${test.result}). Gönderilirse ihlal olarak kaydedilir.`, `未付款（${test.result}）。如果提交，将记录一次违规记次。`)
                    : t(`Rejected by the contract (${test.result})`, `Sözleşme reddetti (${test.result})`, `遭合约拒绝（${test.result}）`)}
              </p>
            )}
          </section>
        )}

        {status === 'active' && (
          <details className="border-2 border-ink p-4">
            <summary className="cursor-pointer font-bold" data-testid="summary-bundle">{t('Bot / MCP agent key bundle', 'Bot / MCP ajan anahtar paketi', '机器人 / MCP 代理密钥包')}</summary>
            <p className="mt-3 text-sm">{t('The file holds only this agent’s key, encrypted with a passphrase you choose for the bot. Your wallet key is not in it.', 'Dosyada yalnızca bu ajanın anahtarı bulunur ve bot için seçtiğin parolayla şifrelenir. Cüzdan anahtarın içinde değildir.', '文件仅包含此代理的密钥，并使用你为机器人选择的密码短语加密。其中不包含你的钱包密钥。')}</p>
            <div className="mt-3 flex flex-wrap items-end gap-3">
              <label className="block text-sm font-bold">{t('Bot passphrase', 'Bot parolası', '机器人密码短语')}<input type="password" autoComplete="new-password" className="field mt-1" value={pass} onChange={(e) => setPass(e.target.value)} data-testid="input-bundle-pass" /></label>
              <button type="button" className="btn btn-ink" disabled={busy} onClick={download} data-testid="button-bundle"><Download className="size-5" />{file}</button>
              <a className="btn btn-line" href={`${import.meta.env.BASE_URL}pqa-agent.mjs`} download data-testid="link-sdk"><Download className="size-5" />pqa-agent.mjs</a>
            </div>
            <pre className="mono mt-3 overflow-x-auto bg-ink p-3 text-xs text-paper" data-testid="text-snippet">{snippet(file)}</pre>
            <button type="button" className="btn btn-line mt-2" onClick={() => navigator.clipboard.writeText(snippet(file)).then(() => setNote(t('Copied.', 'Kopyalandı.', '已复制。')), () => {})}><Copy className="size-5" />{t('Copy the code', 'Kodu kopyala', '复制代码')}</button>
          </details>
        )}

        <div className="flex flex-wrap items-center gap-4">
          {status === 'active' && <button type="button" className="btn btn-line" disabled={busy} onClick={list} data-testid="button-list-agent">{t('List in the public registry', 'Herkese açık kayıt defterine ekle', '列入公开注册表')}</button>}
          <Link href="/hub" className="link min-h-11 content-center">{t('See the registry', 'Kayıt defterini gör', '查看注册表')}</Link>
          {status && status !== 'active' && <button type="button" className="link min-h-11" onClick={onRemove} data-testid="button-remove-agent">{t('Remove from this browser', 'Bu tarayıcıdan sil', '从此浏览器中移除')}</button>}
        </div>
        {note && <p role="status" className="bg-saffron p-3 font-semibold" data-testid="status-agent-note">{note}</p>}
      </div>
    </article>
  );
}
