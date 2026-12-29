import { useCallback, useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { formatEther, getAddress, isAddress, parseEther } from 'ethers';
import { injected, testnetSigner } from '@/lib/onchain/signer';
import { ArrowUpRight, Check, Download, Upload, Wallet, X } from 'lucide-react';
import { Field } from '@/components/field';
import { KeysPanel, exportBackup, keystore, useKeys } from '@/lib/keys';
import { useLang, usePageMeta } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import {
  TESTNET, confirm, deployAgent, newSeed, parseRecord, readAgent, sendTransfer, signTransfer, simulate, testnetProvider,
  type AgentRecord,
} from '@/lib/onchain/account';

const reader = testnetProvider();

function load(): AgentRecord | null {
  try {
    const json = keystore.get('agent');
    return json ? parseRecord(json) : null;
  } catch {
    return null;
  }
}

function toWei(value: string): bigint | null {
  try {
    const wei = parseEther(value.trim().replace(',', '.'));
    return wei > 0n ? wei : null;
  } catch {
    return null;
  }
}

const short = (hex: string) => `${hex.slice(0, 8)}…${hex.slice(-6)}`;

function TxLink({ path, value }: { path: 'tx' | 'address'; value: string }) {
  return (
    <a className="link mono inline-flex min-h-11 items-center gap-1 text-sm" href={`${TESTNET.explorer}/${path}/${value}`} target="_blank" rel="noopener noreferrer" data-testid={`link-bscscan-${path}`}>
      {short(value)} <ArrowUpRight className="size-4" aria-hidden="true" />
    </a>
  );
}

function Step({ n, title, locked, children }: { n: number; title: string; locked?: string; children: ReactNode }) {
  return (
    <section className="border-t-2 border-ink py-8">
      <h2 className={cn('display flex gap-4 text-2xl sm:text-3xl', locked && 'text-ink/60')}>
        <span className={cn(!locked && 'text-madder')}>{n}</span>{title}
      </h2>
      <div className="mt-5">{locked ? <p className="text-muted-foreground">{locked}</p> : children}</div>
    </section>
  );
}

export default function AgentClassicPage() {
  const { t } = useLang();
  usePageMeta(
    t('Classic agent demo | Post-Quantum Agents', 'Klasik ajan demosu | Post-Quantum Agents', '经典代理演示 | Post-Quantum Agents'),
    t('Create your own post-quantum agent account on BNB Smart Chain testnet and move test funds with an ML-DSA-65 signature.', 'BNB Smart Chain testnetinde kendi post-quantum ajan hesabını oluştur ve ML-DSA-65 imzasıyla test parası gönder.', '在 BNB Smart Chain 测试网上创建自己的后量子代理账户，并使用 ML-DSA-65 签名转移测试资金。'),
  );

  const [address, setAddress] = useState<string | null>(null);
  const { unlock, version, status, legacy, importBackup } = useKeys();
  const record = useMemo(load, [version]);
  // With locked keys there may be an agent we cannot see, so never offer to create over it.
  const hidden = status === 'locked' || (status === 'none' && legacy);
  const [chain, setChain] = useState<Awaited<ReturnType<typeof readAgent>> | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<{ hash: string; amount: string }[]>([]);
  const [test, setTest] = useState<{ label: string; result: string | null } | null>(null);
  const [form, setForm] = useState({ name: 'Courier', limit: '0.001', funding: '0.002', recipient: '', amount: '0.0005' });
  const set = (key: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [key]: e.target.value }));

  // The key must be stored before anything is funded; if storage fails, this throws and we stop.
  const save = (next: AgentRecord | null) => keystore.set('agent', next ? JSON.stringify(next) : null);

  const refresh = useCallback(async () => {
    if (!record?.address) return setChain(null);
    try {
      setChain(await readAgent(reader, record));
    } catch {
      setError(t('Could not read the agent from BSC testnet. Try again shortly.', 'Ajan BSC testnetinden okunamadı. Birazdan yeniden dene.', '无法从 BSC 测试网读取代理。请稍后重试。'));
    }
  }, [record, t]);

  useEffect(() => { void refresh(); }, [refresh]);

  useEffect(() => {
    const wallet = injected();
    if (!wallet?.on) return;
    const forget = () => setAddress(null);
    wallet.on('accountsChanged', forget);
    return () => wallet.removeListener?.('accountsChanged', forget);
  }, []);

  const explain = (e: unknown) => {
    const err = e as { code?: string | number; message?: string; info?: { error?: { code?: number } } };
    if (err.message === 'NO_WALLET') return t('No browser wallet found. Open this page in a browser with MetaMask or Binance Wallet, or inside your wallet app.', 'Tarayıcı cüzdanı bulunamadı. Sayfayı MetaMask veya Binance Wallet yüklü bir tarayıcıda ya da cüzdan uygulamanın içinde aç.', '未找到浏览器钱包。请在安装了 MetaMask 或 Binance Wallet 的浏览器中打开此页面，或在钱包应用内打开。');
    if (err.code === 'ACTION_REJECTED' || err.code === 4001 || err.info?.error?.code === 4001) return t('You cancelled the request in your wallet.', 'Cüzdandaki isteği iptal ettin.', '你已在钱包中取消此请求。');
    if (err.message === 'WRONG_NETWORK') return t('Switch your wallet to BSC testnet.', 'Cüzdanında BSC testnetine geç.', '请将钱包切换到 BSC 测试网。');
    if (err.code === 'INSUFFICIENT_FUNDS') return t('Not enough tBNB in your wallet. Get some from the faucet.', 'Cüzdanında yeterli tBNB yok. Faucet’ten al.', '你的钱包中 tBNB 不足。请从水龙头获取一些。');
    return t('That did not go through. Check your wallet and tBNB balance, then try again.', 'İşlem tamamlanmadı. Cüzdanını ve tBNB bakiyeni kontrol edip yeniden dene.', '操作未能完成。请检查钱包和 tBNB 余额，然后重试。');
  };

  const run = async (label: string, work: () => Promise<void>) => {
    setBusy(label);
    setError(null);
    try {
      await work();
    } catch (e) {
      setError(explain(e));
    } finally {
      setBusy(null);
    }
  };

  const connect = () => run('connect', async () => {
    const signer = await testnetSigner();
    const account = await signer.getAddress();
    setAddress(account);
    setForm((f) => ({ ...f, recipient: f.recipient || account }));
  });

  const deploy = (draft: AgentRecord) => run('deploy', async () => {
    let next = draft;
    if (!next.deployTx) {
      const signer = await testnetSigner();
      next = { ...next, deployTx: await deployAgent(signer, next) };
      await save(next);
    }
    try {
      const deployed = await confirm(reader, next.deployTx!);
      if (deployed) await save({ ...next, address: getAddress(deployed) });
    } catch (e) {
      // A reverted deployment returns the funds; allow another try with the same key.
      if ((await reader.getTransactionReceipt(next.deployTx!))?.status === 0) await save({ ...next, deployTx: undefined });
      throw e;
    }
  });

  const create = async (e: FormEvent) => {
    e.preventDefault();
    const limit = toWei(form.limit);
    const funding = toWei(form.funding);
    if (!form.name.trim() || !limit || !funding || !isAddress(form.recipient.trim())) {
      return setError(t('Enter a name, a limit and funding above zero, and a valid recipient address.', 'Bir ad, sıfırdan büyük limit ve bakiye, bir de geçerli alıcı adresi gir.', '请输入名称、大于零的限额和资金金额，以及有效的收款地址。'));
    }
    const draft: AgentRecord = {
      v: 1, name: form.name.trim().slice(0, 32), seed: newSeed(),
      limit: limit.toString(), funding: funding.toString(), recipient: getAddress(form.recipient.trim()),
    };
    if (!(await unlock())) return;
    if (load()) return; // unlocking revealed an existing agent
    try {
      await save(draft);
    } catch {
      return setError(t('This browser blocks storage, so the agent key could not be saved.', 'Bu tarayıcı depolamayı engelliyor, ajan anahtarı kaydedilemedi.', '此浏览器禁止存储，因此无法保存代理密钥。'));
    }
    void deploy(draft);
  };

  const send = (e: FormEvent) => {
    e.preventDefault();
    const amount = toWei(form.amount);
    if (!record || !chain) return;
    if (!amount) return setError(t('Enter an amount above zero.', 'Sıfırdan büyük bir tutar gir.', '请输入大于零的金额。'));
    if (amount > chain.limit) return setError(t('That is over the agent limit. The contract would reject it.', 'Bu tutar ajan limitini aşıyor. Sözleşme reddeder.', '金额超出代理限额。合约会拒绝此操作。'));
    if (amount > chain.balance) return setError(t('The agent does not hold that much. Top it up first.', 'Ajanda bu kadar bakiye yok. Önce bakiye ekle.', '代理没有这么多余额。请先为其充值。'));
    void run('send', async () => {
      const signer = await testnetSigner();
      const hash = await sendTransfer(signer, record, await signTransfer(reader, record, amount));
      setSent((list) => [{ hash, amount: formatEther(amount) }, ...list]);
      await confirm(reader, hash);
      await refresh();
    });
  };

  const topUp = () => run('topup', async () => {
    const amount = toWei(form.funding);
    if (!amount || !record?.address) return;
    const signer = await testnetSigner();
    const tx = await signer.sendTransaction({ to: record.address, value: amount });
    await confirm(reader, tx.hash);
    await refresh();
  });

  const tryToCheat = (kind: 'tamper' | 'limit') => run(kind, async () => {
    if (!record || !chain) return;
    setTest(null);
    const signed = await signTransfer(reader, record, kind === 'limit' ? chain.limit + 1n : 1n);
    if (kind === 'tamper') {
      signed.signature = signed.signature.slice();
      signed.signature[100] ^= 1;
    }
    setTest({
      label: kind === 'limit' ? t('Spend over the limit', 'Limitin üstünde harca', '超限支出') : t('Flip one bit of the signature', 'İmzanın tek bitini değiştir', '篡改签名中的一个比特'),
      result: await simulate(reader, record, signed),
    });
  });

  const restore = async (file: File | undefined) => {
    if (!file) return;
    const text = await file.text();
    let parsed: AgentRecord;
    try {
      parsed = parseRecord(text); // a plaintext backup from an earlier version
    } catch {
      return importBackup(file);
    }
    if (!(await unlock())) return;
    if (load() && !window.confirm(t('Replace the agent in this browser? Back it up first.', 'Bu tarayıcıdaki ajan değiştirilsin mi? Önce yedekle.', '要替换此浏览器中的代理吗？请先备份。'))) return;
    await save(parsed);
    setError(null);
  };

  const forget = () => {
    if (!window.confirm(t('Remove this agent from this browser? Without the backup file, funds left in it cannot be moved.', 'Bu ajan bu tarayıcıdan silinsin mi? Yedek dosyası olmadan içindeki para taşınamaz.', '要从此浏览器中移除此代理吗？如果没有备份文件，其中剩余的资金将无法转移。'))) return;
    void save(null);
    setSent([]);
    setTest(null);
    setError(null);
  };

  const ready = !!record?.address && !!chain;

  return (
    <>
      <div className="border-b-2 border-ink bg-rose">
        <div className="wrap grid gap-6 py-10 lg:grid-cols-[1.2fr_1fr] lg:items-end lg:py-14">
          <h1 className="display text-4xl sm:text-6xl">{t('Your agent, on BNB Chain.', 'Ajanın, BNB Chain üzerinde.', '你的代理，运行在 BNB Chain 上。')}</h1>
          <p className="max-w-[56ch] leading-relaxed">
            {t(
              'Deploy your own agent account to BSC testnet and move funds with an ML-DSA-65 signature. These are real transactions with test money. The contract is unaudited: never send real BNB.',
              'Kendi ajan hesabını BSC testnetine yükle ve ML-DSA-65 imzasıyla para gönder. İşlemler gerçek, para test parası. Sözleşme denetlenmedi: asla gerçek BNB gönderme.',
              '将你自己的代理账户部署到 BSC 测试网，并使用 ML-DSA-65 签名转移资金。这些都是真实交易，使用的是测试资金。合约未经审计：切勿发送真实 BNB。',
            )}
          </p>
        </div>
      </div>

      <div className="wrap max-w-[56rem] py-6 lg:py-10">
        {error && <p role="alert" className="mb-4 bg-madder p-4 font-semibold text-paper" data-testid="status-agent-error">{error}</p>}
        {busy && busy !== 'connect' && (
          <p role="status" className="mb-4 bg-saffron p-4 font-semibold" data-testid="status-agent-busy">
            {t('Working. Confirm in your wallet if asked, then wait for the chain.', 'İşleniyor. İstenirse cüzdanında onayla, sonra zinciri bekle.', '正在处理。若钱包提示，请在其中确认，然后等待链上处理。')}
          </p>
        )}

        <Step n={1} title={t('Connect a testnet wallet', 'Testnet cüzdanı bağla', '连接测试网钱包')}>
          <p className="max-w-[60ch] leading-relaxed">
            {t('Your wallet pays the gas. You need a little test BNB.', 'Gas ücretini cüzdanın öder. Biraz test BNB’si gerekir.', 'Gas 费用由你的钱包支付。你需要少量测试 BNB。')}{' '}
            <a className="link" href={TESTNET.faucet} target="_blank" rel="noopener noreferrer">{t('Get tBNB', 'tBNB al', '获取 tBNB')}</a>
          </p>
          <button type="button" className="btn btn-ink mt-4" onClick={connect} disabled={!!busy} data-testid="button-connect-wallet">
            <Wallet className="size-5" /> {address ? short(address) : t('Connect wallet', 'Cüzdanı bağla', '连接钱包')}
          </button>
        </Step>

        <Step n={2} title={record?.address ? record.name : t('Create your agent', 'Ajanını oluştur', '创建你的代理')}>
          {hidden ? (
            <KeysPanel />
          ) : !record ? (
            <>
              <form onSubmit={create} noValidate className="space-y-5">
                <Field id="a-name" label={t('Name', 'Ad', '名称')}><input id="a-name" className="field" maxLength={32} value={form.name} onChange={set('name')} data-testid="input-onchain-name" /></Field>
                <div className="grid gap-5 sm:grid-cols-2">
                  <Field id="a-limit" label={t('Limit per action (tBNB)', 'İşlem başı limit (tBNB)', '单笔限额（tBNB）')}><input id="a-limit" className="field mono" inputMode="decimal" value={form.limit} onChange={set('limit')} data-testid="input-onchain-limit" /></Field>
                  <Field id="a-funding" label={t('Starting balance (tBNB)', 'Başlangıç bakiyesi (tBNB)', '初始余额（tBNB）')}><input id="a-funding" className="field mono" inputMode="decimal" value={form.funding} onChange={set('funding')} data-testid="input-onchain-funding" /></Field>
                </div>
                <Field id="a-recipient" label={t('Allowed recipient', 'İzinli alıcı', '允许的收款地址')} hint={t('The only address the agent may pay. Your wallet is filled in, so you can get the test funds back.', 'Ajanın ödeme yapabileceği tek adres. Test parasını geri alabilmen için cüzdanın yazılır.', '代理唯一可以付款的地址。已自动填入你的钱包地址，这样你就能取回测试资金。')}>
                  <input id="a-recipient" className="field mono !text-sm" spellCheck={false} placeholder="0x…" value={form.recipient} onChange={set('recipient')} data-testid="input-onchain-recipient" />
                </Field>
                <button type="submit" className="btn btn-ink" disabled={!!busy || !address} data-testid="button-deploy-agent">
                  {address ? t('Create key and deploy', 'Anahtarı oluştur ve yükle', '创建密钥并部署') : t('Connect a wallet first', 'Önce cüzdan bağla', '请先连接钱包')}
                </button>
              </form>
              <label className="link mt-6 inline-flex min-h-11 cursor-pointer items-center gap-2">
                <Upload className="size-4" /> {t('Restore from a backup file', 'Yedek dosyasından geri yükle', '从备份文件恢复')}
                <input type="file" accept="application/json,.json" className="sr-only" onChange={(e) => void restore(e.target.files?.[0])} data-testid="input-restore-agent" />
              </label>
            </>
          ) : (
            <div data-testid="card-onchain-agent">
              {record.address ? (
                <dl className="grid gap-x-8 gap-y-3 sm:grid-cols-2">
                  <div><dt className="text-sm text-muted-foreground">{t('Agent contract', 'Ajan kontratı', '代理合约')}</dt><dd><TxLink path="address" value={record.address} /></dd></div>
                  <div><dt className="text-sm text-muted-foreground">{t('May only pay', 'Yalnızca şuna öder', '仅可向此地址付款')}</dt><dd><TxLink path="address" value={record.recipient} /></dd></div>
                  <div><dt className="text-sm text-muted-foreground">{t('Balance', 'Bakiye', '余额')}</dt><dd className="mono font-semibold" data-testid="text-agent-balance">{chain ? `${formatEther(chain.balance)} tBNB` : '…'}</dd></div>
                  <div><dt className="text-sm text-muted-foreground">{t('Limit and next action number', 'Limit ve sıra numarası', '限额和下一操作编号')}</dt><dd className="mono font-semibold" data-testid="text-agent-limit">{chain ? `${formatEther(chain.limit)} tBNB · #${chain.nonce}` : '…'}</dd></div>
                </dl>
              ) : (
                <>
                  <p className="max-w-[60ch]">{t('The agent key is saved in this browser. The contract is not confirmed yet.', 'Ajan anahtarı bu tarayıcıda kayıtlı. Kontrat henüz onaylanmadı.', '代理密钥已保存在此浏览器中。合约尚未确认。')}</p>
                  <button type="button" className="btn btn-ink mt-4" disabled={!!busy} onClick={() => deploy(record)} data-testid="button-resume-deploy">
                    {record.deployTx ? t('Check the deployment', 'Yüklemeyi kontrol et', '检查部署状态') : t('Deploy the contract', 'Kontratı yükle', '部署合约')}
                  </button>
                </>
              )}
              <p className="mt-5 max-w-[60ch] bg-rose p-4 text-sm leading-relaxed">
                {t('Download the backup now. The key is encrypted with your passphrase, both here and in the file; without them the funds cannot be moved.', 'Yedeği şimdi indir. Anahtar hem burada hem dosyada parolanla şifrelidir; bunlar olmadan para taşınamaz.', '立即下载备份。此处和文件中的密钥都使用你的密码短语加密；缺少它们就无法转移资金。')}
              </p>
              <div className="mt-4 flex flex-wrap items-center gap-4">
                <button type="button" className="btn btn-line" onClick={exportBackup} data-testid="button-backup-agent"><Download className="size-5" />{t('Download encrypted backup', 'Şifreli yedeği indir', '下载加密备份')}</button>
                {record.address && <button type="button" className="btn btn-line" disabled={!!busy} onClick={topUp} data-testid="button-top-up">{t(`Add ${form.funding} tBNB`, `${form.funding} tBNB ekle`, `充值 ${form.funding} tBNB`)}</button>}
                <button type="button" className="link min-h-11" disabled={!!busy} onClick={forget} data-testid="button-forget-agent">{t('Remove from this browser', 'Bu tarayıcıdan sil', '从此浏览器中移除')}</button>
              </div>
            </div>
          )}
        </Step>

        <Step n={3} title={t('Make it pay', 'Ödeme yaptır', '让它付款')} locked={ready ? undefined : t('Deploy an agent first.', 'Önce bir ajan yükle.', '请先部署代理。')}>
          <form onSubmit={send} noValidate className="flex flex-wrap items-end gap-4">
            <Field id="a-amount" label={t('Amount (tBNB)', 'Tutar (tBNB)', '金额（tBNB）')}><input id="a-amount" className="field mono" inputMode="decimal" value={form.amount} onChange={set('amount')} data-testid="input-onchain-amount" /></Field>
            <button type="submit" className="btn btn-ink" disabled={!!busy} data-testid="button-send-signed">{t('Sign with the agent and send', 'Ajanla imzala ve gönder', '使用代理签名并发送')}</button>
          </form>
          {sent.length > 0 && (
            <ul className="mt-5 border-t border-ink/40" data-testid="list-agent-sent">
              {sent.map((s) => (
                <li key={s.hash} className="flex items-center justify-between gap-4 border-b border-ink/40 py-1">
                  <span className="mono text-sm">{s.amount} tBNB</span><TxLink path="tx" value={s.hash} />
                </li>
              ))}
            </ul>
          )}
        </Step>

        <Step n={4} title={t('Try to cheat it', 'Onu kandırmayı dene', '尝试绕过限制')} locked={ready ? undefined : t('Deploy an agent first.', 'Önce bir ajan yükle.', '请先部署代理。')}>
          <p className="max-w-[60ch]">{t('These ask the real contract on testnet what it would do. Nothing is sent and no gas is spent.', 'Testnetteki gerçek kontrata ne yapacağını sorar. Hiçbir şey gönderilmez, gas harcanmaz.', '这些操作会向测试网上的真实合约查询它将如何处理。不会发送任何内容，也不会消耗 Gas。')}</p>
          <div className="mt-4 flex flex-wrap gap-3">
            <button type="button" className="btn btn-line" disabled={!!busy} onClick={() => tryToCheat('tamper')} data-testid="button-cheat-tamper">{t('Tamper with the signature', 'İmzayı boz', '篡改签名')}</button>
            <button type="button" className="btn btn-line" disabled={!!busy} onClick={() => tryToCheat('limit')} data-testid="button-cheat-limit">{t('Overspend', 'Limiti aş', '超额支出')}</button>
          </div>
          {test && (
            <p role="status" data-testid="status-cheat" className={cn('mt-4 flex items-center gap-3 p-4 font-bold text-paper', test.result ? 'bg-teal' : 'bg-madder')}>
              {test.result ? <Check className="size-5" /> : <X className="size-5" />}
              {test.label}: {test.result ? t(`the contract rejects it (${test.result})`, `kontrat reddediyor (${test.result})`, `合约拒绝了（${test.result}）`) : t('the contract would accept it', 'kontrat kabul ederdi', '合约会接受')}
            </p>
          )}
        </Step>
      </div>
    </>
  );
}
