// /developers: the Agent Wallet API for teams that build AI agents. BSC testnet, unaudited.
import { useState } from 'react';
import { createDeveloperKey } from '@workspace/api-client-react';
import { Link } from 'wouter';
import { AgentPaymentDemo } from '@/components/developers/demo';
import { useLang, usePageMeta } from '@/lib/i18n';

const snippets = (api: string) => ({
  key: `curl -X POST ${api}/v1/keys \\
  -H 'content-type: application/json' -d '{"label":"my-agent"}'
# → { "apiKey": "pqa_test_…" }  shown once: save it as PQA_API_KEY`,
  wallet: `import { JsonRpcProvider, Wallet } from 'ethers';
import { generateMlDsa65KeyPair, prepareWalletCreation, sendWithGasPayer } from '@qpagents/sdk';

const rpc = new JsonRpcProvider('https://data-seed-prebsc-1-s1.bnbchain.org:8545');
const gasPayer = new Wallet(process.env.TESTNET_GAS_KEY, rpc); // a throwaway testnet key
const owner = generateMlDsa65KeyPair(); // save owner.seed; it never leaves your machine

const creation = prepareWalletCreation({ ownerPublicKey: owner.publicKey,
  limit: 10n ** 17n, periodLimit: 10n ** 18n, funding: 10n ** 17n });
await sendWithGasPayer(gasPayer, creation);`,
  pay: `import { createAgentWalletClient, publicKeyHash, signAgentPayment } from '@qpagents/sdk';

const api = createAgentWalletClient({ baseUrl: '${api}', apiKey: process.env.PQA_API_KEY });
// The owner must have granted this agent first (signGrantAgentSession).
const session = await api.getWalletStatus(wallet, { agentKeyHash: publicKeyHash(agent.publicKey) });
const payment = signAgentPayment({ account: wallet, keys: agent,
  agentNonce: BigInt(session.agent.nonce), target: shop, value: 5n * 10n ** 16n });
const result = await api.relay(payment); // only the signature and public key are sent
if (result.violation) console.warn('Not paid, strike recorded:', result.violation);`,
  webhook: `import { createHmac, timingSafeEqual } from 'node:crypto';

// rawBody: the exact bytes received; secret: returned once by registerWebhook
export function isGenuine(rawBody, header, secret) {
  const expected = 'sha256=' + createHmac('sha256', secret).update(rawBody).digest('hex');
  return header?.length === expected.length && timingSafeEqual(Buffer.from(header), Buffer.from(expected));
}`,
});

function CopyButton({ text, id }: { text: string; id: string }) {
  const { t } = useLang();
  const [state, setState] = useState<'copy' | 'copied' | 'blocked'>('copy');
  return (
    <button
      type="button"
      className="min-h-11 shrink-0 border-2 border-ink bg-paper px-4 text-sm font-bold text-ink"
      onClick={() => navigator.clipboard.writeText(text).then(() => { setState('copied'); setTimeout(() => setState('copy'), 1500); }, () => setState('blocked'))}
      data-testid={`button-copy-${id}`}
    >
      <span aria-live="polite">{state === 'copied' ? t('Copied', 'Kopyalandı', '已复制') : state === 'blocked' ? t('Select and copy', 'Seçip kopyala', '选择并复制') : t('Copy', 'Kopyala', '复制')}</span>
    </button>
  );
}

function Snippet({ id, title, code }: { id: string; title: string; code: string }) {
  return (
    <div className="min-w-0 border-2 border-ink bg-card" data-testid={`snippet-${id}`}>
      <div className="flex items-center justify-between gap-3 border-b-2 border-ink bg-rose px-4 py-2">
        <h3 className="display min-w-0 text-lg">{title}</h3>
        <CopyButton text={code} id={id} />
      </div>
      <pre className="mono overflow-x-auto bg-ink p-4 text-xs leading-relaxed text-paper" tabIndex={0}><code>{code}</code></pre>
    </div>
  );
}

function KeyWidget() {
  const { t } = useLang();
  const [label, setLabel] = useState('');
  const [busy, setBusy] = useState(false);
  const [key, setKey] = useState('');
  const [error, setError] = useState<'limit' | 'off' | 'failed' | null>(null);

  async function create(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      setKey((await createDeveloperKey({ label })).apiKey);
    } catch (e) {
      const status = (e as { status?: number }).status;
      setError(status === 429 ? 'limit' : status === 503 ? 'off' : 'failed');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="border-2 border-ink bg-card p-4" aria-labelledby="key-title" data-testid="section-api-key">
      <h2 id="key-title" className="display text-2xl">{t('Get a testnet API key', 'Testnet API anahtarı al', '获取测试网 API 密钥')}</h2>
      <p className="mt-2 max-w-[65ch] text-sm">{t('Free, no sign-up, up to 3 keys per network address per day. The key is shown only once. Testnet keys may be reset when the service is updated.', 'Ücretsiz, kayıt gerekmez; ağ adresi başına günde en fazla 3 anahtar. Anahtar yalnızca bir kez gösterilir. Hizmet güncellendiğinde testnet anahtarları sıfırlanabilir.', '免费、无需注册，每个网络地址每天最多 3 个密钥。密钥仅显示一次。服务更新时，测试网密钥可能会被重置。')}</p>
      {key ? (
        <div className="mt-3 space-y-2 border-2 border-teal p-3" role="status">
          <p className="text-sm font-bold">{t('Save this key now. It cannot be shown again.', 'Bu anahtarı şimdi kaydet. Bir daha gösterilemez.', '请立即保存此密钥。之后无法再次显示。')}</p>
          <p className="mono select-all break-all text-sm" data-testid="text-api-key">{key}</p>
          <CopyButton text={key} id="api-key" />
        </div>
      ) : (
        <form onSubmit={create} className="mt-3 flex flex-wrap items-end gap-2">
          <label className="min-w-0 flex-1 basis-48 text-sm font-bold">{t('Project name (optional)', 'Proje adı (isteğe bağlı)', '项目名称（可选）')}
            <input className="field mt-1" maxLength={60} value={label} onChange={(e) => setLabel(e.target.value)} data-testid="input-key-label" />
          </label>
          <button type="submit" className="btn btn-ink" disabled={busy} data-testid="button-create-key">{busy ? t('Creating…', 'Oluşturuluyor…', '正在创建…') : t('Create key', 'Anahtar oluştur', '创建密钥')}</button>
        </form>
      )}
      {error && (
        <p role="alert" className="mt-2 text-sm font-bold text-madder" data-testid="error-api-key">
          {error === 'limit' ? t('This network has reached today’s key limit. Try again tomorrow.', 'Bu ağ bugünkü anahtar sınırına ulaştı. Yarın tekrar dene.', '当前网络已达到今日密钥上限。请明天再试。')
            : error === 'off' ? t('The developer API is switched off here.', 'Geliştirici API’si burada kapalı.', '此处的开发者 API 已关闭。')
              : t('The key could not be created. Try again.', 'Anahtar oluşturulamadı. Yeniden dene.', '无法创建密钥。请重试。')}
        </p>
      )}
    </section>
  );
}

export default function DevelopersPage() {
  const { t } = useLang();
  usePageMeta(
    t('Agent Wallet API for developers | Post-Quantum Agents', 'Geliştiriciler için Ajan Cüzdanı API’si | Post-Quantum Agents', '面向开发者的代理钱包 API | Post-Quantum Agents'),
    t('Give AI agents a wallet with spending limits and post-quantum signatures. BSC testnet only, unaudited.', 'AI ajanlarına harcama limitli ve post-quantum imzalı bir cüzdan ver. Yalnızca BSC testnet, denetlenmedi.', '为 AI 代理提供带支出限额和后量子签名的钱包。仅限 BSC 测试网，未经审计。'),
  );
  const code = snippets(`${window.location.origin}/api`);

  const benefits = [
    [t('Limits the agent cannot lift', 'Ajanın kaldıramayacağı limitler', '代理无法解除的限额'), t('You set who it may pay, how much at once, how much per day and until when. The wallet contract enforces it.', 'Kime, tek seferde ne kadar, günde ne kadar ve ne zamana kadar ödeyebileceğini sen belirlersin. Cüzdan sözleşmesi bunu uygular.', '由你设定收款对象、单笔金额、每日金额和有效期。钱包合约负责强制执行。')],
    [t('A circuit breaker', 'Devre kesici', '熔断器'), t('Broken rules are counted. At the limit you choose, the wallet freezes and pays nothing until you unfreeze it.', 'İhlal edilen kurallar sayılır. Seçtiğin sınıra ulaşınca cüzdan donar ve sen açana kadar ödeme yapmaz.', '违规行为会被记次。达到你设定的次数后，钱包会冻结，解冻前不支付任何款项。')],
    [t('Keys stay with you', 'Anahtarlar sende kalır', '密钥由你掌握'), t('Your code signs with ML-DSA-65, a post-quantum signature. Our server only relays the signed request and pays testnet gas.', 'Kodun, post-quantum bir imza olan ML-DSA-65 ile imzalar. Sunucumuz yalnızca imzalı isteği iletir ve testnet gas ücretini öder.', '你的代码使用后量子签名 ML-DSA-65 签名。我们的服务器仅转发已签名的请求并支付测试网 Gas。')],
  ];
  const free = t('Testnet Free', 'Testnet Ücretsiz', '测试网免费版');
  const limits = (rate: number, relays: number, hooks: number) => [
    t(`${rate} requests per minute`, `Dakikada ${rate} istek`, `每分钟 ${rate} 次请求`),
    t(`${relays} relays per day`, `Günde ${relays} aktarım`, `每天 ${relays} 次中继`),
    t(`${hooks} webhooks`, `${hooks} webhook`, `${hooks} 个 Webhook`),
  ];
  const tiers = [
    { id: 'free', name: free, price: t('Free on testnet', 'Testnette ücretsiz', '测试网免费'), list: limits(30, 25, 2) },
    { id: 'paid', name: 'Team / Pro', price: t('Pricing to be announced', 'Fiyat daha sonra açıklanacak', '价格待公布'), list: limits(300, 1000, 20) },
  ];
  const endpoints: [string, string, string][] = [
    ['GET', '/v1/status', t('Whether the API is on, and for which chain', 'API açık mı ve hangi zincir için', 'API 是否开启以及对应的链')],
    ['GET', '/v1/tiers', t('Plan limits', 'Plan sınırları', '套餐限额')],
    ['POST', '/v1/keys', t('Create a free testnet key', 'Ücretsiz testnet anahtarı oluştur', '创建免费测试网密钥')],
    ['POST', '/v1/admin/keys', t('Operator only: create a key of either plan', 'Yalnızca işletmeci: iki plandan birinde anahtar oluştur', '仅限运营方：创建任一套餐的密钥')],
    ['GET', '/v1/usage', t('Your limits and counters', 'Sınırların ve sayaçların', '你的限额和计数')],
    ['POST', '/v1/relay', t('Relay a signed action', 'İmzalı bir işlemi aktar', '中继已签名的操作')],
    ['GET', '/v1/wallets/:account/status', t('Wallet status; add ?agentKeyHash= for an agent', 'Cüzdan durumu; ajan için ?agentKeyHash= ekle', '钱包状态；查询代理时添加 ?agentKeyHash=')],
    ['GET', '/v1/events', t('Payments, violations and freezes relayed with your key', 'Anahtarınla aktarılan ödemeler, ihlaller ve dondurmalar', '使用你的密钥中继的支付、违规和冻结事件')],
    ['GET', '/v1/webhooks', t('List webhooks', 'Webhook’ları listele', '列出 Webhook')],
    ['POST', '/v1/webhooks', t('Register an HTTPS webhook', 'HTTPS webhook kaydet', '注册 HTTPS Webhook')],
    ['DELETE', '/v1/webhooks/:id', t('Delete a webhook', 'Webhook sil', '删除 Webhook')],
  ];

  return (
    <div data-testid="view-developers">
      <div className="border-b-2 border-ink bg-madder text-paper" role="note" data-testid="banner-testnet">
        <p className="wrap py-3 font-bold">{t('BSC Testnet (chain 97) only. Unaudited. Do not use real funds.', 'Yalnızca BSC Testnet (zincir 97). Denetlenmedi. Gerçek para kullanma.', '仅限 BSC 测试网（链 97）。未经审计。请勿使用真实资金。')}</p>
      </div>
      <header className="border-b-2 border-ink bg-rose">
        <div className="wrap py-10 lg:py-14">
          <h1 className="display text-4xl sm:text-6xl">{t('Agent Wallet API', 'Ajan Cüzdanı API’si', '代理钱包 API')}</h1>
          <p className="mt-4 max-w-[62ch] text-lg leading-relaxed">{t('For teams building AI agents that need to pay for things. Give each agent its own key and strict spending rules, instead of your wallet.', 'Ödeme yapması gereken AI ajanları geliştiren ekipler için. Her ajana cüzdanını değil, kendi anahtarını ve sıkı harcama kurallarını ver.', '面向需要让 AI 代理付款的开发团队。给每个代理单独的密钥和严格的支出规则，而不是把你的钱包交给它。')}</p>
        </div>
      </header>
      <div className="wrap space-y-8 py-8">
        <ul className="grid gap-4 md:grid-cols-3">
          {benefits.map(([title, body]) => (
            <li key={title} className="border-2 border-ink bg-card p-4"><h2 className="display text-xl">{title}</h2><p className="mt-2 text-sm leading-relaxed">{body}</p></li>
          ))}
        </ul>

        <AgentPaymentDemo />
        <KeyWidget />

        <section aria-labelledby="quickstart-title" className="space-y-4">
          <h2 id="quickstart-title" className="display text-3xl">{t('Quickstart', 'Hızlı başlangıç', '快速开始')}</h2>
          <div className="max-w-[65ch] space-y-2 text-sm" data-testid="note-sdk-install">
            <p className="font-bold">{t('@qpagents/sdk is not published on npm yet. An npm release is coming.', '@qpagents/sdk henüz npm’de yayımlanmadı. npm sürümü gelecek.', '@qpagents/sdk 尚未发布到 npm，npm 版本即将推出。')}</p>
            <p>{t('Until then, either build lib/sdk from the repository and run the example, or call the /api/v1/* endpoints directly over HTTP with curl or fetch.', 'O zamana kadar ya depodaki lib/sdk’yi derleyip örneği çalıştır ya da /api/v1/* uç noktalarını curl veya fetch ile doğrudan HTTP üzerinden çağır.', '在此之前，你可以从代码仓库构建 lib/sdk 并运行示例，或使用 curl 或 fetch 通过 HTTP 直接调用 /api/v1/* 接口。')}</p>
            <pre className="mono overflow-x-auto border-2 border-ink bg-card p-3 text-xs" tabIndex={0}><code>{'pnpm --filter @qpagents/sdk build\nnode lib/sdk/examples/agent-wallet-quickstart.mjs'}</code></pre>
            <p>{t('Secret keys and seeds never leave your machine: the API refuses them.', 'Gizli anahtarlar ve tohumlar makinenden asla çıkmaz: API bunları reddeder.', '私钥和种子绝不会离开你的设备：API 会拒绝接收它们。')}</p>
          </div>
          <Snippet id="key" title={t('1. Get a key', '1. Anahtar al', '1. 获取密钥')} code={code.key} />
          <Snippet id="wallet" title={t('2. Create a wallet', '2. Cüzdan oluştur', '2. 创建钱包')} code={code.wallet} />
          <Snippet id="pay" title={t('3. Let the agent pay', '3. Ajan ödesin', '3. 让代理支付')} code={code.pay} />
          <Snippet id="webhook" title={t('4. Check webhook signatures', '4. Webhook imzalarını doğrula', '4. 验证 Webhook 签名')} code={code.webhook} />
        </section>

        <section aria-labelledby="tiers-title">
          <h2 id="tiers-title" className="display text-3xl">{t('Plans', 'Planlar', '套餐')}</h2>
          <div className="mt-4 grid gap-4 md:grid-cols-2">
            {tiers.map((tier) => (
              <div key={tier.id} className="border-2 border-ink bg-card p-4" data-testid={`tier-${tier.id}`}>
                <h3 className="display text-2xl">{tier.name}</h3>
                <p className="mt-1 font-bold">{tier.price}</p>
                <ul className="mt-3 list-disc pl-5 text-sm">{tier.list.map((line) => <li key={line}>{line}</li>)}</ul>
              </div>
            ))}
          </div>
          <p className="mt-3 max-w-[75ch] text-sm">{t('There is no payment processing yet. All plans share one testnet relayer. By default this API relays at most 100 actions a day in total, 50 of them for free keys, and the relayer’s own limits and balance also apply.', 'Henüz ödeme alınmıyor. Tüm planlar tek bir testnet aktarıcısını paylaşır. Bu API varsayılan olarak günde toplam en fazla 100 işlem aktarır, bunun 50’si ücretsiz anahtarlar içindir; aktarıcının kendi sınırları ve bakiyesi de geçerlidir.', '目前尚无付款功能。所有套餐共用一个测试网中继器。默认情况下，本 API 每天总共最多中继 100 次操作，其中免费密钥最多 50 次；中继器自身的限额和余额限制同样适用。')}</p>
        </section>

        <section aria-labelledby="api-title">
          <h2 id="api-title" className="display text-3xl">{t('API reference', 'API başvurusu', 'API 参考')}</h2>
          <p className="mt-2 text-sm">{t('Base path /api. Send your key as “Authorization: Bearer pqa_test_…”.', 'Temel yol /api. Anahtarını “Authorization: Bearer pqa_test_…” olarak gönder.', '基础路径为 /api。请以 “Authorization: Bearer pqa_test_…” 的形式发送密钥。')}</p>
          <ul className="mt-4 border-2 border-ink bg-card" data-testid="table-endpoints">
            {endpoints.map(([method, path, about]) => (
              <li key={`${method} ${path}`} className="grid gap-1 border-b border-ink/25 p-3 last:border-b-0 md:grid-cols-[24rem_1fr] md:gap-4">
                <code className="mono break-all text-sm font-bold">{method} /api{path}</code>
                <span className="text-sm">{about}</span>
              </li>
            ))}
          </ul>
          <Link href="/sdk" className="link mt-4 inline-flex min-h-11 items-center">{t('More about the SDK', 'SDK hakkında daha fazlası', '进一步了解 SDK')}</Link>
        </section>
      </div>
    </div>
  );
}
