// /nft: the Genesis 30 gallery and what the two NFT types are; contract-level previews sit under Technical details.
import { useMemo, useState } from 'react';
import { Link } from 'wouter';
import { ArrowUpRight, Copy, Download, Flame } from 'lucide-react';
import { Disclosure } from '@/components/disclosure';
import { TestnetContractCard } from '@/components/testnet-contract';
import { downloadBlob } from '@/lib/download';
import { useLang, usePageMeta } from '@/lib/i18n';
import {
  isAddress, isKeyHash, labelProblem, passportState, passportStatus, passportTokenUri, renderPassportSvg, svgDataUri, type PassportInput,
} from '@/lib/passport-svg';
import { TESTNET_CONTRACTS } from '@/lib/testnet-contracts';
import {
  GENESIS_PROVENANCE_HASH, GENESIS_SUPPLY, decodeTokenUri, genesisTier, renderVaultNftSvg, vaultNftStatus, vaultNftState, vaultNftTokenUri,
} from '@/lib/vault-nft-svg';
import { cn } from '@/lib/utils';

const SAMPLE_VAULT = '0x5F6baaEb5b7c97725F84d1569c4ABC85135f4716';
const SAMPLE_KEY = '0x71a4c9e2d8b0f36a5e1c7d9b2f4a6c8e0d2b4f6a8c0e2d4f6a8c0e2d4f6a1b3c';

type Preset = 'clean' | 'warning' | 'frozen';
const PRESETS: Record<Preset, { strikes: number; maxStrikes: number; frozen: boolean }> = {
  clean: { strikes: 0, maxStrikes: 3, frozen: false },
  warning: { strikes: 2, maxStrikes: 3, frozen: false },
  frozen: { strikes: 3, maxStrikes: 3, frozen: true },
};

export default function NftPage() {
  const { t } = useLang();
  usePageMeta(
    t('Post-Quantum NFTs | Post-Quantum Agents', 'Post-Quantum NFT’ler | Post-Quantum Agents', '后量子 NFT | Post-Quantum Agents'),
    t(
      'Preview the Genesis 30 vault NFTs and AI Agent Passports. Their contracts are deployed on BSC testnet; minting through the website is not open yet.',
      'Genesis 30 kasa NFT’lerini ve AI Ajan Pasaportlarını önizle. Sözleşmeleri BSC testnet’te dağıtıldı; web sitesi üzerinden basım henüz açık değil.',
      '预览 Genesis 30 金库 NFT 和 AI 代理 Passport。其合约已部署到 BSC 测试网，网站铸造功能尚未开放。',
    ),
  );

  const [label, setLabel] = useState('Scout Agent-01');
  const [vault, setVault] = useState(SAMPLE_VAULT);
  const [keyHash, setKeyHash] = useState(SAMPLE_KEY);
  const [preset, setPreset] = useState<Preset>('clean');
  const [revoked, setRevoked] = useState(false);
  const [view, setView] = useState<'svg' | 'json'>('svg');
  const [copied, setCopied] = useState<string | null>(null);
  const [selected, setSelected] = useState(1);
  const [lockView, setLockView] = useState<LockView>('locked');

  const problem = labelProblem(label);
  const vaultOk = isAddress(vault);
  const keyOk = isKeyHash(keyHash);

  const input: PassportInput = useMemo(() => ({
    tokenId: 1,
    label,
    vault: vault.trim(),
    keyHash: keyHash.trim(),
    ...PRESETS[preset],
    active: !revoked,
  }), [label, vault, keyHash, preset, revoked]);

  const valid = !problem && vaultOk && keyOk;
  const svg = useMemo(() => (valid ? renderPassportSvg(input) : ''), [valid, input]);
  const uri = useMemo(() => (valid ? passportTokenUri(input) : ''), [valid, input]);
  const json = useMemo(() => (uri ? JSON.stringify(decodeJson(uri), null, 2) : ''), [uri]);
  const state = passportState(input);

  async function copy(id: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(id);
      setTimeout(() => setCopied(null), 1500);
    } catch {
      setCopied(null);
    }
  }

  const labelError = problem === 'empty'
    ? t('Enter an agent label.', 'Bir ajan etiketi gir.', '请输入代理标签。')
    : problem === 'too-long'
      ? t('At most 32 bytes.', 'En fazla 32 bayt.', '最多 32 字节。')
      : problem === 'unsafe'
        ? t('Only A-Z, a-z, 0-9, space, - _ and . are allowed (blocks SVG/JSON injection).', 'Yaln\u0131zca A-Z, a-z, 0-9, bo\u015fluk, - _ ve . kullan\u0131labilir (SVG/JSON enjeksiyonunu engeller).', '仅允许使用 A-Z、a-z、0-9、空格、-、_ 和 .（可阻止 SVG/JSON 注入）。')
        : null;

  const presets: { id: Preset; label: string }[] = [
    { id: 'clean', label: t('Clean \u00b7 0/3 Strikes', 'Temiz \u00b7 0/3 \u0130hlal', '正常 · 0/3 次违规记次') },
    { id: 'warning', label: t('Warning \u00b7 2/3 Strikes', 'Uyar\u0131 \u00b7 2/3 \u0130hlal', '警告 · 2/3 次违规记次') },
    { id: 'frozen', label: t('Frozen \u00b7 Circuit Breaker Tripped', 'Donmu\u015f \u00b7 Devre Kesici Tetiklendi', '已冻结 · 熔断器已触发') },
  ];

  return (
    <div className="wrap space-y-8 py-8" data-testid="view-nft">
      <header className="border-b-2 border-ink pb-5">
        <h1 className="display text-4xl sm:text-6xl">{t('Post-Quantum NFTs', 'Post-Quantum NFT’ler', '后量子 NFT')}</h1>
        <p className="mt-3 max-w-[70ch] text-lg leading-relaxed">
          {t(
            'Genesis 30 is a set of 30 artworks that their holder will be able to lock with an extra post-quantum key. The contract is on BSC testnet, but none has been minted and minting is not open yet. The gallery here is still a preview.',
            'Genesis 30, sahibinin ek bir post-quantum anahtarla kilitleyebileceği 30 eserlik bir set. Sözleşme BSC testnet’te, ancak henüz hiçbiri basılmadı ve basım açık değil. Buradaki galeri hâlâ bir önizlemedir.',
            'Genesis 30 是由 30 件艺术作品组成的系列，持有者可以用额外的后量子密钥将其锁定。合约已部署到 BSC 测试网，但尚未铸造任何作品，铸造也未开放。此处的画廊仍为预览。',
          )}
        </p>
      </header>

      <GenesisGallery selected={selected} onSelect={setSelected} lockView={lockView} onLockView={setLockView} />

      <section aria-labelledby="nft-types" className="grid gap-4 lg:grid-cols-2">
        <h2 id="nft-types" className="display text-3xl lg:col-span-2">{t('Two kinds of NFT', 'İki tür NFT', '两种 NFT')}</h2>
        <article className="border-2 border-ink bg-card p-5" data-testid="card-nft-vault">
          <h3 className="display text-2xl">{t('Genesis 30 Vault NFTs', 'Genesis 30 Kasa NFT’leri', 'Genesis 30 金库 NFT')}</h3>
          <p className="mt-1 text-sm font-bold">{t('30 unique artworks: 3 Sovereign, 7 Sentinel, 20 Genesis', '30 özgün eser: 3 Sovereign, 7 Sentinel, 20 Genesis', '30 件独特作品：3 件 Sovereign、7 件 Sentinel、20 件 Genesis')}</p>
          <p className="mt-3 leading-relaxed">{t('The art is drawn by the contract’s own code. The holder can lock an edition behind an extra post-quantum cold key, a second key kept offline. While it is locked, a thief who only has your main key cannot move it. Lock it before a leak: an unlocked edition is not protected.', 'Görseli sözleşmenin kendi kodu çizer. Sahibi bir parçayı, çevrimdışı tutulan ikinci bir anahtar olan ek post-quantum soğuk anahtarla kilitleyebilir. Kilitliyken yalnızca ana anahtarını ele geçiren bir hırsız onu taşıyamaz. Sızıntıdan önce kilitle: kilitsiz parça korunmaz.', '图像由合约自身的代码绘制。持有者可以用额外的后量子冷密钥锁定某个版本；这是一把离线保存的第二密钥。锁定期间，仅持有你的主密钥的小偷无法转移它。请在密钥泄露前锁定：未锁定的版本不受保护。')}</p>
          <TestnetContractCard contract={TESTNET_CONTRACTS.vault} className="mt-4" />
          <p className="mt-3 text-sm font-bold" data-testid="status-mint-vault">{t('Minting is not open yet. Mainnet will come later.', 'Basım henüz açık değil. Mainnet daha sonra gelecek.', '铸造尚未开放。主网版本将在之后推出。')}</p>
        </article>
        <article className="border-2 border-ink bg-card p-5" data-testid="card-nft-passport">
          <h3 className="display text-2xl">{t('AI Agent Passports', 'AI Ajan Pasaportları', 'AI 代理 Passport')}</h3>
          <p className="mt-1 text-sm font-bold">{t('One passport per agent, linked to a PQ Safe Wallet', 'Her ajana bir pasaport, bir PQ Safe Wallet’a bağlı', '每个代理一个 Passport，与 PQ Safe Wallet 关联')}</p>
          <p className="mt-3 leading-relaxed">{t('An identity card for an autonomous AI agent. It cannot be transferred, and it shows the agent’s on-chain track record, such as rule violations and whether it has been frozen. The passport view on this page is still a preview.', 'Otonom bir AI ajanı için kimlik kartı. Devredilemez; kural ihlalleri ve dondurulup dondurulmadığı gibi, ajanın zincir üstündeki sicilini gösterir. Bu sayfadaki pasaport görünümü hâlâ bir önizlemedir.', '自主 AI 代理的身份卡。它不可转让，并显示该代理的链上记录，例如规则违规情况以及是否被冻结。本页的 Passport 视图仍为预览。')}</p>
          <TestnetContractCard contract={TESTNET_CONTRACTS.passport} className="mt-4" />
          <p className="mt-3 text-sm font-bold" data-testid="status-mint-passport">{t('Minting through the website is not open yet. Mainnet will come later.', 'Web sitesi üzerinden basım henüz açık değil. Mainnet daha sonra gelecek.', '网站铸造功能尚未开放。主网版本将在之后推出。')}</p>
        </article>
      </section>

      <section aria-labelledby="nft-airdrop" className="border-2 border-ink bg-ink p-5 text-paper sm:p-6" data-testid="section-nft-flywheel">
        <h2 id="nft-airdrop" className="display flex items-center gap-2 text-2xl"><Flame className="size-6 shrink-0 text-rose" aria-hidden="true" />{t('Planned: $PQA holder airdrop', 'Planlanan: $PQA sahiplerine airdrop', '计划：向 $PQA 持有者空投')}</h2>
        <p className="mt-3 max-w-[75ch] leading-relaxed">
          {t(
            'The 30 Genesis editions are planned to be airdropped (sent free) to 30 randomly chosen $PQA holders, with liquidity support planned. Protocol mint fees are planned to go toward buying back and burning $PQA. Coming soon: no airdrop or fee flow is live, and no date is set.',
            '30 Genesis parçasının rastgele seçilen 30 $PQA sahibine airdrop edilmesi (ücretsiz gönderilmesi) ve likidite desteği verilmesi planlanıyor. Protokolün basım ücretlerinin $PQA geri alımı ve yakımına yönlendirilmesi planlanıyor. Yakında: henüz ne airdrop ne de ücret akışı yayında; tarih belirlenmedi.',
            '计划将 30 个 Genesis 版本空投（免费发送）给随机选出的 30 位 $PQA 持有者，并计划提供流动性支持。协议铸造费用计划用于回购并销毁 $PQA。即将推出：目前空投和费用流转都尚未上线，也未确定日期。',
          )}
        </p>
        <Link href="/burns" className="mt-4 inline-flex min-h-11 items-center gap-2 border-2 border-paper px-4 py-2 text-sm font-bold hover:bg-paper hover:text-ink" data-testid="link-nft-burns">
          {t('$PQA Token & Burns', '$PQA Token ve Yakımlar', '$PQA 代币与销毁')} <ArrowUpRight className="size-4" aria-hidden="true" />
        </Link>
      </section>

      <Disclosure testId="details-nft-technical" title={t('Technical details', 'Teknik ayrıntılar', '技术详情')} hint={t('Contract standards, raw artwork code and the passport previewer.', 'Sözleşme standartları, ham görsel kodu ve pasaport önizleyici.', '合约标准、原始艺术作品代码和 Passport 预览器。')}>
        <ul className="space-y-2 text-sm">
          <li><strong>PQVaultNFT · 0x72 / SLH-DSA</strong>: {t('the extra post-quantum cold-storage signature lock. 0x72 is the address of BNB Chain’s built-in checker for it.', 'ek post-quantum soğuk saklama imza kilidi. 0x72, BNB Chain’in bunun için yerleşik doğrulayıcısının adresidir.', '额外的后量子冷存储签名锁。0x72 是 BNB Chain 为其内置的验证器地址。')}</li>
          <li><strong>PQAgentPassport · 0x71 / ML-DSA-65</strong>: {t('the agent’s post-quantum signing key, linked one-to-one with a PQ Safe Wallet. The card is a non-transferable (“soulbound”) ERC-721 token.', 'ajanın bir PQ Safe Wallet ile bire bir bağlanan post-quantum imza anahtarı. Kart, devredilemeyen (“soulbound”) bir ERC-721 tokenıdır.', '代理的后量子签名密钥，与一个 PQ Safe Wallet 一一关联。此卡片是不可转让（“灵魂绑定”）的 ERC-721 代币。')}</li>
          <li><strong>ECDSA</strong>: {t('the standard Ethereum and BNB wallet key, the “main key” above.', 'standart Ethereum ve BNB cüzdan anahtarı; yukarıdaki “ana anahtar”.', '标准的 Ethereum 和 BNB 钱包密钥，即上文所说的“主密钥”。')}</li>
          <li><strong>{t('Provenance hash', 'Köken özeti', '来源哈希')}</strong> ({t('a fingerprint the artwork is generated from', 'görselin üretildiği parmak izi', '生成图像所依据的指纹')}): <span className="mono break-all text-xs">{GENESIS_PROVENANCE_HASH}</span></li>
          <li>{t('On BSC testnet, passport mint fees are set to go to the splitter contract: 50% to buyback and burn (of tPQA, a testnet stand-in with no value), 30% to development, 20% to the relayer and community pool. Mainnet will come later.', 'BSC testnet’te pasaport basım ücretleri dağıtıcı sözleşmeye gidecek şekilde ayarlı: %50 geri alım ve yakıma (değeri olmayan testnet temsili tPQA), %30 geliştirmeye, %20 aktarıcı ve topluluk havuzuna. Mainnet daha sonra gelecek.', '在 BSC 测试网上，Passport 铸造费用设置为转入拆分合约：50% 用于回购并销毁（对象为无价值的测试网替代代币 tPQA），30% 用于开发，20% 用于中继器和社区资金池。主网版本将在之后推出。')}</li>
        </ul>
        <GenesisSource selected={selected} lockView={lockView} />
      <section aria-labelledby="passport-preview" className="border-2 border-ink bg-paper" data-testid="section-passport-preview">
        <div className="border-b-2 border-ink bg-rose px-4 py-3">
          <h2 id="passport-preview" className="display text-2xl">{t('Live PQAgentPassport Previewer', 'Canl\u0131 PQAgentPassport \u00d6nizleyici', '实时 PQAgentPassport 预览器')}</h2>
          <p className="mt-1 text-sm">
            {t(
              'Preview only: nothing is minted or sent. The SVG below is generated with the same layout the contract draws on chain.',
              'Yaln\u0131zca \u00f6nizleme: hi\u00e7bir \u015fey bas\u0131lmaz veya g\u00f6nderilmez. A\u015fa\u011f\u0131daki SVG, kontrat\u0131n zincirde \u00e7izdi\u011fi d\u00fczenin ayn\u0131s\u0131yla \u00fcretilir.',
              '仅供预览：不会铸造或发送任何内容。下方 SVG 使用与合约在链上绘制时相同的布局生成。',
            )}
          </p>
        </div>
        <div className="grid gap-6 p-4 lg:grid-cols-[minmax(0,22rem)_1fr]">
          <form className="space-y-4" onSubmit={(e) => e.preventDefault()}>
            <label className="block">
              <span className="text-sm font-bold">{t('Agent label', 'Ajan etiketi', '代理标签')}</span>
              <input
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                maxLength={64}
                aria-invalid={!!problem}
                className="mono mt-1 h-11 w-full border-2 border-ink bg-card px-3"
                data-testid="input-passport-label"
              />
              {labelError && <span role="alert" className="mt-1 block text-sm font-bold text-madder" data-testid="error-passport-label">{labelError}</span>}
            </label>
            <label className="block">
              <span className="text-sm font-bold">{t('Vault address (PQ Safe Wallet)', 'Kasa adresi (PQ Safe Wallet)', '金库地址（PQ Safe Wallet）')}</span>
              <input value={vault} onChange={(e) => setVault(e.target.value)} spellCheck={false} aria-invalid={!vaultOk} className="mono mt-1 h-11 w-full border-2 border-ink bg-card px-3 text-sm" data-testid="input-passport-vault" />
              {!vaultOk && <span role="alert" className="mt-1 block text-sm font-bold text-madder">{t('Enter a 0x address (40 hex characters).', '0x ile ba\u015flayan bir adres gir (40 onalt\u0131l\u0131k karakter).', '请输入以 0x 开头的地址（40 个十六进制字符）。')}</span>}
            </label>
            <label className="block">
              <span className="text-sm font-bold">{t('Agent key hash (0x71 ML-DSA-65)', 'Ajan anahtar \u00f6zeti (0x71 ML-DSA-65)', '代理密钥哈希（0x71 ML-DSA-65）')}</span>
              <input value={keyHash} onChange={(e) => setKeyHash(e.target.value)} spellCheck={false} aria-invalid={!keyOk} className="mono mt-1 h-11 w-full border-2 border-ink bg-card px-3 text-sm" data-testid="input-passport-key" />
              {!keyOk && <span role="alert" className="mt-1 block text-sm font-bold text-madder">{t('Enter a 32-byte 0x hash (64 hex characters).', '32 baytl\u0131k bir 0x \u00f6zeti gir (64 onalt\u0131l\u0131k karakter).', '请输入 32 字节的 0x 哈希（64 个十六进制字符）。')}</span>}
            </label>
            <button type="button" onClick={() => { setVault(SAMPLE_VAULT); setKeyHash(SAMPLE_KEY); }} className="h-10 border-2 border-ink px-3 text-sm font-bold hover:bg-ink hover:text-paper" data-testid="button-passport-sample">
              {t('Use sample vault & key', '\u00d6rnek kasa ve anahtar\u0131 kullan', '使用示例金库和密钥')}
            </button>
            <fieldset>
              <legend className="text-sm font-bold">{t('Live vault state', 'Canl\u0131 kasa durumu', '实时金库状态')}</legend>
              <div className="mt-2 grid gap-2">
                {presets.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    aria-pressed={preset === p.id}
                    onClick={() => setPreset(p.id)}
                    className={cn('min-h-11 border-2 border-ink px-3 text-left text-sm font-bold', preset === p.id ? 'bg-ink text-paper' : 'hover:bg-ink/10')}
                    data-testid={`button-passport-state-${p.id}`}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            </fieldset>
            <label className="flex min-h-11 items-center gap-2 text-sm font-bold">
              <input type="checkbox" checked={revoked} onChange={(e) => setRevoked(e.target.checked)} className="size-5 accent-current" data-testid="checkbox-passport-revoked" />
              {t('Agent key revoked', 'Ajan anahtar\u0131 iptal edildi', '代理密钥已撤销')}
            </label>
          </form>

          <div className="min-w-0 space-y-3">
            <div className="border-2 border-ink bg-ink p-2" data-testid="passport-svg-frame">
              {svg ? (
                <img src={svgDataUri(svg)} alt={t(`PQ Agent Passport preview: ${label}, ${passportStatus(state)}`, `PQ Ajan Pasaportu \u00f6nizlemesi: ${label}, ${passportStatus(state)}`, `PQ 代理 Passport 预览：${label}，${passportStatus(state)}`)} className="block h-auto w-full" data-testid="img-passport" />
              ) : (
                <p role="status" className="p-10 text-center font-bold text-paper">{t('Fix the highlighted fields to render the passport.', 'Pasaportu \u00e7izmek i\u00e7in i\u015faretli alanlar\u0131 d\u00fczeltin.', '请修正突出显示的字段以生成 Passport。')}</p>
              )}
            </div>
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={() => setView('svg')} aria-pressed={view === 'svg'} className={cn('h-10 border-2 border-ink px-3 text-sm font-bold', view === 'svg' ? 'bg-ink text-paper' : '')} data-testid="button-view-svg">{t('Raw SVG', 'Ham SVG', '原始 SVG')}</button>
              <button type="button" onClick={() => setView('json')} aria-pressed={view === 'json'} className={cn('h-10 border-2 border-ink px-3 text-sm font-bold', view === 'json' ? 'bg-ink text-paper' : '')} data-testid="button-view-json">tokenURI JSON</button>
              <button type="button" disabled={!svg} onClick={() => copy('svg', view === 'svg' ? svg : uri)} className="inline-flex h-10 items-center gap-2 border-2 border-ink px-3 text-sm font-bold hover:bg-ink hover:text-paper disabled:opacity-50" data-testid="button-copy-passport">
                <Copy className="size-4" aria-hidden="true" />{copied === 'svg' ? t('Copied', 'Kopyaland\u0131', '已复制') : t('Copy', 'Kopyala', '复制')}
              </button>
              <button type="button" disabled={!svg} onClick={() => downloadBlob(new Blob([svg], { type: 'image/svg+xml' }), 'pq-agent-passport.svg')} className="inline-flex h-10 items-center gap-2 border-2 border-ink px-3 text-sm font-bold hover:bg-ink hover:text-paper disabled:opacity-50" data-testid="button-download-passport">
                <Download className="size-4" aria-hidden="true" />{t('Download SVG', 'SVG indir', '下载 SVG')}
              </button>
            </div>
            <pre className="mono max-h-72 overflow-auto whitespace-pre-wrap break-all border-2 border-ink bg-card p-3 text-xs" data-testid="text-passport-source">
              {view === 'svg' ? svg : json ? json + '\n\n' + uri : ''}
            </pre>
          </div>
        </div>
      </section>
      </Disclosure>
    </div>
  );
}

function decodeJson(uri: string): unknown {
  const b64 = uri.slice('data:application/json;base64,'.length);
  const bin = atob(b64);
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  return JSON.parse(new TextDecoder().decode(bytes));
}


type TierFilter = 'all' | 'SOVEREIGN' | 'SENTINEL' | 'GENESIS';
type LockView = 'unlocked' | 'locked' | 'frozen';

const svgUri = (svg: string) => {
  const bytes = new TextEncoder().encode(svg);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return 'data:image/svg+xml;base64,' + btoa(bin);
};

const pad = (id: number) => String(id).padStart(4, '0');
const genesisInput = (tokenId: number, lockView: LockView) => ({ tokenId, locked: lockView !== 'unlocked', frozen: lockView === 'frozen' });

function GenesisGallery({ selected, onSelect, lockView, onLockView }: { selected: number; onSelect: (id: number) => void; lockView: LockView; onLockView: (view: LockView) => void }) {
  const { t } = useLang();
  const [filter, setFilter] = useState<TierFilter>('all');

  const ids = Array.from({ length: GENESIS_SUPPLY }, (_, i) => i + 1).filter((id) => filter === 'all' || genesisTier(id) === filter);
  const input = genesisInput(selected, lockView);
  const svg = renderVaultNftSvg(input);
  const status = vaultNftStatus(vaultNftState(input));
  const filters: { id: TierFilter; label: string }[] = [
    { id: 'all', label: t('All 30', 'Tümü 30', '全部 30 个') },
    { id: 'SOVEREIGN', label: 'Sovereign #1–#3' },
    { id: 'SENTINEL', label: 'Sentinel #4–#10' },
    { id: 'GENESIS', label: 'Genesis #11–#30' },
  ];
  const locks: { id: LockView; label: string }[] = [
    { id: 'locked', label: t('Locked: needs the extra key to move', 'Kilitli: taşımak için ek anahtar gerekir', '已锁定：转移需要额外密钥') },
    { id: 'unlocked', label: t('Unlocked: moves like a normal NFT', 'Kilitsiz: normal NFT gibi taşınır', '未锁定：可像普通 NFT 一样转移') },
    { id: 'frozen', label: t('Owner’s wallet frozen', 'Sahibin cüzdanı donduruldu', '持有者的钱包已冻结') },
  ];

  return (
    <section aria-labelledby="genesis-gallery" className="border-2 border-ink bg-paper" data-testid="section-genesis-gallery">
      <div className="border-b-2 border-ink bg-rose px-4 py-3">
        <h2 id="genesis-gallery" className="display text-2xl">{t('Genesis 30 gallery', 'Genesis 30 galerisi', 'Genesis 30 画廊')}</h2>
        <p className="mt-1 text-sm">{t('Preview only: pick an edition and try its lock states. Nothing is minted or sent.', 'Yalnızca önizleme: bir parça seç ve kilit durumlarını dene. Hiçbir şey basılmaz ya da gönderilmez.', '仅供预览：选择一个版本并试用其锁定状态。不会铸造或发送任何内容。')}</p>
      </div>

      <div className="flex flex-wrap gap-2 border-b-2 border-ink p-4" role="group" aria-label={t('Filter by tier', 'Seviyeye göre filtrele', '按等级筛选')}>
        {filters.map((f) => (
          <button key={f.id} type="button" aria-pressed={filter === f.id} onClick={() => setFilter(f.id)} className={cn('min-h-11 border-2 border-ink px-3 text-sm font-bold', filter === f.id ? 'bg-ink text-paper' : 'hover:bg-ink/10')} data-testid={'button-genesis-filter-' + f.id}>
            {f.label}
          </button>
        ))}
      </div>

      <div className="grid gap-6 p-4 lg:grid-cols-[1fr_minmax(0,22rem)]">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-5" data-testid="genesis-grid">
          {ids.map((id) => {
            const thumb = renderVaultNftSvg({ tokenId: id, locked: lockView !== 'unlocked', frozen: lockView === 'frozen' });
            return (
              <button key={id} type="button" onClick={() => onSelect(id)} aria-pressed={selected === id} aria-label={'PQVAULT #' + pad(id) + ' ' + genesisTier(id)} className={cn('border-2 bg-ink p-1', selected === id ? 'border-madder' : 'border-ink')} data-testid={'button-genesis-' + id}>
                <img src={svgUri(thumb)} alt="" className="block h-auto w-full" />
              </button>
            );
          })}
        </div>

        <div className="min-w-0 space-y-3" data-testid="genesis-inspector">
          <p className="display text-xl">PQVAULT #{pad(selected)} · {genesisTier(selected)}</p>
          <div className="grid gap-2" role="group" aria-label={t('Lock state preview', 'Kilit durumu önizlemesi', '锁定状态预览')}>
            {locks.map((l) => (
              <button key={l.id} type="button" aria-pressed={lockView === l.id} onClick={() => onLockView(l.id)} className={cn('min-h-11 border-2 border-ink px-3 text-left text-sm font-bold', lockView === l.id ? 'bg-ink text-paper' : 'hover:bg-ink/10')} data-testid={'button-genesis-state-' + l.id}>
                {l.label}
              </button>
            ))}
          </div>
          <div className="border-2 border-ink bg-ink p-2">
            <img src={svgUri(svg)} alt={t('PQ Vault Genesis #' + selected + ': ' + status, 'PQ Vault Genesis #' + selected + ': ' + status, 'PQ Vault Genesis #' + selected + '：' + status)} className="block h-auto w-full" data-testid="img-genesis" />
          </div>
        </div>
      </div>
    </section>
  );
}

function GenesisSource({ selected, lockView }: { selected: number; lockView: LockView }) {
  const { t } = useLang();
  const [view, setView] = useState<'svg' | 'json'>('svg');
  const [copied, setCopied] = useState(false);
  const input = genesisInput(selected, lockView);
  const svg = renderVaultNftSvg(input);
  const uri = vaultNftTokenUri(input);
  const json = JSON.stringify(decodeTokenUri(uri).meta, null, 2);
  async function copy() {
    try {
      await navigator.clipboard.writeText(view === 'svg' ? svg : uri);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  }

  return (
    <section className="min-w-0 space-y-3" data-testid="genesis-source">
      <h3 className="font-bold">{t(`Raw artwork code for edition #${selected}`, `#${selected} numaralı parçanın ham görsel kodu`, `第 #${selected} 个版本的原始艺术作品代码`)}</h3>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => setView('svg')} aria-pressed={view === 'svg'} className={cn('h-10 border-2 border-ink px-3 text-sm font-bold', view === 'svg' ? 'bg-ink text-paper' : '')} data-testid="button-genesis-view-svg">{t('Raw SVG', 'Ham SVG', '原始 SVG')}</button>
            <button type="button" onClick={() => setView('json')} aria-pressed={view === 'json'} className={cn('h-10 border-2 border-ink px-3 text-sm font-bold', view === 'json' ? 'bg-ink text-paper' : '')} data-testid="button-genesis-view-json">tokenURI JSON</button>
            <button type="button" onClick={copy} className="inline-flex h-10 items-center gap-2 border-2 border-ink px-3 text-sm font-bold hover:bg-ink hover:text-paper" data-testid="button-copy-genesis">
              <Copy className="size-4" aria-hidden="true" />{copied ? t('Copied', 'Kopyalandı', '已复制') : t('Copy', 'Kopyala', '复制')}
            </button>
            <button type="button" onClick={() => downloadBlob(new Blob([svg], { type: 'image/svg+xml' }), 'pqvault-' + pad(selected) + '.svg')} className="inline-flex h-10 items-center gap-2 border-2 border-ink px-3 text-sm font-bold hover:bg-ink hover:text-paper" data-testid="button-download-genesis">
              <Download className="size-4" aria-hidden="true" />{t('Download SVG', 'SVG indir', '下载 SVG')}
            </button>
          </div>
          <pre className="mono max-h-72 overflow-auto whitespace-pre-wrap break-all border-2 border-ink bg-card p-3 text-xs" data-testid="text-genesis-source">
            {view === 'svg' ? svg : json + '\n\n' + uri}
          </pre>
    </section>
  );
}
