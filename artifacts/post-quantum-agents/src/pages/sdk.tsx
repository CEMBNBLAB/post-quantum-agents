// Developer Quickstart: add PQ Safe Wallet and ML-DSA-65 verification to a BNB Chain dApp.
import { useState } from 'react';
import { BNB_NETWORKS, probePqPrecompile, STATUS_CHECKED_ON, type BnbNetwork, type ProbeResult } from '@qpagents/sdk';
import { Block } from '@/components/mua-shared';
import { AllDocs } from '@/components/all-docs';
import { useLang, usePageMeta } from '@/lib/i18n';

const SNIPPETS = {
  discover: `import { requestProvider } from '@qpagents/sdk';
const provider = await requestProvider(); // PQ Safe Wallet, or null
if (!provider) throw new Error('PQ Safe Wallet is not installed');`,
  viem: `import { createWalletClient, custom } from 'viem';
const wallet = createWalletClient({ transport: custom(provider) });
const [account] = await wallet.requestAddresses();`,
  wagmi: `import { createConfig, http } from '@wagmi/core';
import { bscTestnet } from '@qpagents/sdk'; import { pqSafeWallet } from '@qpagents/sdk/wagmi';
const config = createConfig({ chains: [bscTestnet], connectors: [pqSafeWallet()], transports: { 97: http() } });`,
  verify: `import { verifyMlDsa65 } from '@qpagents/sdk';
const ok = verifyMlDsa65(publicKey, messageHash32, signature); // 1952 / 32 / 3309 bytes, off chain
if (!ok) throw new Error('Invalid ML-DSA-65 signature');`,
};

function Snippet({ id, title }: { id: keyof typeof SNIPPETS; title: string }) {
  const { t } = useLang();
  const [state, setState] = useState<'copy' | 'copied' | 'blocked'>('copy');
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(SNIPPETS[id]);
      setState('copied');
    } catch {
      setState('blocked');
    }
  };
  return (
    <div className="border-2 border-ink bg-card" data-testid={`snippet-${id}`}>
      <div className="flex items-center justify-between gap-3 border-b-2 border-ink bg-rose px-4 py-2">
        <h3 className="display text-lg">{title}</h3>
        <button type="button" className="min-h-11 shrink-0 border-2 border-ink bg-paper px-4 text-sm font-bold" onClick={copy} data-testid={`button-copy-${id}`}>
          <span aria-live="polite">{state === 'copied' ? t('Copied', 'Kopyalandı', '已复制') : state === 'blocked' ? t('Select and copy', 'Seçip kopyala', '选择并复制') : t('Copy', 'Kopyala', '复制')}</span>
        </button>
      </div>
      <pre className="mono overflow-x-auto bg-ink p-4 text-xs leading-relaxed text-paper" tabIndex={0}><code>{SNIPPETS[id]}</code></pre>
    </div>
  );
}

const client = (url: string) => ({
  async request({ method, params = [] }: { method: string; params?: unknown[] }) {
    const response = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: AbortSignal.timeout(10_000) });
    const body = (await response.json()) as { result?: unknown; error?: unknown };
    if (body.error) throw new Error('RPC_ERROR');
    return body.result;
  },
});

function Readiness() {
  const { t } = useLang();
  const [live, setLive] = useState<Record<number, ProbeResult>>({});
  const [busy, setBusy] = useState(false);

  const check = async () => {
    setBusy(true);
    setLive({});
    await Promise.all(BNB_NETWORKS.map(async (n) => {
      const result = await probePqPrecompile(client(n.rpcUrls.default.http[0]!), n.id);
      setLive((all) => ({ ...all, [n.id]: result }));
    }));
    setBusy(false);
  };

  const status = (n: BnbNetwork) => n.pq.status === 'active' ? t('Ready (testnet)', 'Hazır (testnet)', '就绪（测试网）')
    : n.pq.status === 'pending' ? t('Waiting for Hooke', 'Hooke bekleniyor', '等待 Hooke') : t('Not yet available', 'Henüz yok', '尚不可用');
  const note = (n: BnbNetwork) => n.pq.status === 'active' ? t('Hooke active since 21 December 2026.', 'Hooke 21 Aralık 2026’dan beri etkin.', 'Hooke 自 2026 年 12 月 21 日起启用。')
    : n.pq.status === 'pending' ? t('No confirmed date. BNB Chain docs target mid to late January 2027; its PQC tracker says TBD.', 'Kesin tarih yok. BNB Chain belgeleri Ocak 2027 ortası–sonunu hedefliyor; PQC takip sitesi “belirlenecek” diyor.', '尚无确认日期。BNB Chain 文档预计在 2027 年 1 月中下旬推出；其 PQC 跟踪页面显示待定。')
      : t('opBNB has no post-quantum precompile.', 'opBNB’de post-quantum ön derleyici yok.', 'opBNB 没有后量子预编译合约。');
  const answer = (r: ProbeResult) => r.supported ? t('Live: 0x71 verifies', 'Canlı: 0x71 doğruluyor', '实时状态：0x71 可验证')
    : r.reason === 'no_precompile' ? t('Live: no precompile', 'Canlı: ön derleyici yok', '实时状态：没有预编译合约')
      : r.reason === 'accepts_bad_signature' ? t('Live: unsafe answer, do not use', 'Canlı: güvensiz yanıt, kullanma', '实时状态：响应不安全，请勿使用') : t('Live: could not check', 'Canlı: kontrol edilemedi', '实时状态：无法检查');

  return (
    <>
      <p className="max-w-[62ch] text-sm">{t(`As of ${STATUS_CHECKED_ON}. ML-DSA-65 is at 0x71 (9,000 gas), SLH-DSA-SHA2-128s at 0x72 (30,000 gas). Probe the chain before you rely on it.`, `${STATUS_CHECKED_ON} itibarıyla. ML-DSA-65 0x71’de (9.000 gas), SLH-DSA-SHA2-128s 0x72’de (30.000 gas). Güvenmeden önce zinciri sorgula.`, `${STATUS_CHECKED_ON} 时的状态。ML-DSA-65 位于 0x71（9,000 Gas），SLH-DSA-SHA2-128s 位于 0x72（30,000 Gas）。依赖之前请先探测链状态。`)}</p>
      <div className="mt-4 overflow-x-auto border-2 border-ink bg-card">
        <table className="w-full text-left text-sm" data-testid="table-readiness">
          <thead className="bg-ink text-paper"><tr><th className="p-3">{t('Network', 'Ağ', '网络')}</th><th className="p-3">{t('Status', 'Durum', '状态')}</th></tr></thead>
          <tbody>
            {BNB_NETWORKS.map((n) => (
              <tr key={n.id} className="border-t-2 border-ink align-top" data-testid={`row-network-${n.id}`}>
                <th scope="row" className="p-3 font-bold">{n.name}<span className="mono block text-xs font-normal">{t('chain', 'chain', '链 ID')} {n.id}</span></th>
                <td className="p-3">
                  <span className={`font-bold ${n.pq.status === 'active' ? 'text-teal' : n.pq.status === 'pending' ? 'text-madder' : ''}`}>{status(n)}</span>
                  <span className="block text-muted-foreground">{note(n)}</span>
                  {live[n.id] && <span role="status" className="mono mt-1 block text-xs font-bold" data-testid={`live-${n.id}`}>{answer(live[n.id]!)}</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <button type="button" className="btn btn-ink mt-4" onClick={check} disabled={busy} data-testid="button-probe">{busy ? t('Asking the chains…', 'Zincirlere soruluyor…', '正在查询各条链…') : t('Check the chains now', 'Zincirleri şimdi kontrol et', '立即检查各条链')}</button>
    </>
  );
}

export default function SdkPage() {
  const { t } = useLang();
  usePageMeta(
    t('Developer Quickstart (SDK) | Post-Quantum Agents', 'Geliştirici Hızlı Başlangıç (SDK) | Post-Quantum Agents', '开发者快速入门（SDK）| Post-Quantum Agents'),
    t('Add PQ Safe Wallet and ML-DSA-65 verification to a BNB Chain dApp. BSC Testnet, unaudited.', 'BNB Chain uygulamana PQ Safe Wallet ve ML-DSA-65 doğrulaması ekle. BSC Testnet, denetlenmedi.', '在 BNB Chain dApp 中添加 PQ Safe Wallet 和 ML-DSA-65 验证。BSC 测试网，未经审计。'),
  );
  return (
    <>
      <div className="border-b-2 border-ink bg-rose">
        <div className="wrap py-12 lg:py-16">
          <AllDocs />
          <h1 className="display text-4xl sm:text-6xl">{t('Developer Quickstart', 'Geliştirici Hızlı Başlangıç', '开发者快速入门')}</h1>
          <p className="mt-4 max-w-[60ch] text-lg">{t('Connect PQ Safe Wallet and verify ML-DSA-65 signatures in your BNB Chain dApp with', 'BNB Chain uygulamanda PQ Safe Wallet bağla ve ML-DSA-65 imzası doğrula:', '在你的 BNB Chain dApp 中连接 PQ Safe Wallet，并验证 ML-DSA-65 签名：')} <span className="mono font-bold">@qpagents/sdk</span></p>
          <p className="mt-6 inline-block border-2 border-ink bg-paper px-4 py-3 font-bold" data-testid="badge-sdk-status">{t('BSC Testnet only. Unaudited. Do not use with real funds. Not on npm yet.', 'Yalnızca BSC Testnet. Denetlenmedi. Gerçek parayla kullanma. Henüz npm’de değil.', '仅限 BSC 测试网。未经审计。请勿用于真实资产。尚未发布到 npm。')}</p>
        </div>
      </div>
      <div className="wrap max-w-[60rem] py-6">
        <Block title={t('Integrate', 'Entegre et', '集成')}>
          <div className="space-y-5">
            <Snippet id="discover" title={t('1. Discover the wallet', '1. Cüzdanı bul', '1. 发现钱包')} />
            <Snippet id="viem" title={t('2. Connect with viem', '2. viem ile bağlan', '2. 使用 viem 连接')} />
            <Snippet id="wagmi" title={t('…or with wagmi', '…ya da wagmi ile', '…或使用 wagmi')} />
            <Snippet id="verify" title={t('3. Verify ML-DSA-65', '3. ML-DSA-65 doğrula', '3. 验证 ML-DSA-65')} />
          </div>
          <div className="mt-5 border-2 border-ink p-4 text-sm" data-testid="card-sdk-limits">
            <p className="font-bold">{t('What the wallet can and cannot do', 'Cüzdan ne yapar, ne yapamaz', '钱包能做什么、不能做什么')}</p>
            <p className="mt-1">{t('PQ Safe Wallet is a contract wallet. It sends tBNB and BEP-20 transfers on BSC Testnet. It has no personal_sign or typed-data signatures, so Sign-In with Ethereum, approvals and arbitrary contract calls do not work.', 'PQ Safe Wallet bir sözleşme cüzdanıdır. BSC Testnet’te tBNB ve BEP-20 transferi gönderir. personal_sign ya da typed-data imzası üretmez; bu yüzden Sign-In with Ethereum, approve ve serbest sözleşme çağrıları çalışmaz.', 'PQ Safe Wallet 是合约钱包，可在 BSC 测试网上发送 tBNB 和 BEP-20 转账。它不支持 personal_sign 或 typed-data 签名，因此无法用于 Sign-In with Ethereum、授权操作和任意合约调用。')}</p>
            <p className="mt-2">{t('Any script on a page can announce any wallet name. Finding a provider does not prove which wallet it is.', 'Sayfadaki herhangi bir betik herhangi bir cüzdan adıyla kendini duyurabilir. Sağlayıcıyı bulmak hangi cüzdan olduğunu kanıtlamaz.', '页面上的任何脚本都可以用任意钱包名称进行声明。找到一个提供程序并不能证明它属于哪个钱包。')}</p>
          </div>
        </Block>
        <Block title={t('Network readiness', 'Ağların durumu', '网络就绪状态')}>
          <Readiness />
        </Block>
      </div>
    </>
  );
}
