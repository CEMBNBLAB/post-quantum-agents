# Post-Quantum Agents

Her işlemi kuantuma dayanıklı **ML-DSA** (NIST FIPS 204) imzasıyla onaylayan ajanlar ve ortak kasalar, şifreli ödeme tutarlarıyla, **BNB Chain** üzerinde.

**Canlı site: [pqagents.fun](https://pqagents.fun/)**

Geliştiren: [@CemBNB](https://x.com/CemBNB). [English](README.md)

> Araştırma prototipidir. PQ Safe Wallet, gazsız aktarıcı, Ajanım, Mua ve Launchpad önizlemesi zincire gerçek işlem gönderir; **yalnızca BSC testnetinde**. Sözleşmeler denetlenmemiştir. Gerçek para ile kullanmayın. (Ajan laboratuvarı bir simülasyondur, işlem göndermez.)

## PQ Safe Wallet: "BNB is Safe Now"

[pqagents.fun/wallet](https://pqagents.fun/wallet). Bir BNB cüzdanının açık anahtarının görünür olup olmadığını kontrol edin, ardından yalnızca ML-DSA-65 imzasıyla harcayan bir cüzdan oluşturun. **Yalnızca BSC testnetinde** çalışır; ana ağ BEP-736 etkinleşene kadar ML-DSA doğrulayamaz. İşlem başı limit, 24 saatlik kayan tavan, isteğe bağlı gecikmeli vasi kurtarma, parolayla şifreli anahtarlar. [/verify](https://pqagents.fun/verify) imzaları ve sözleşme kodunu bağımsız doğrular. Denetlenmedi: gerçek para kullanmayın.

Yeni: BEP-20 token'ları için ayrı limitler, `RELAYER_PRIVATE_KEY` tanımlandığında gazsız aktarıcı ve [/check](https://pqagents.fun/check) adresinde paylaşılabilir rozetli BNB Kuantum Risk Tarayıcısı.

Otonom ajanlar: PQ Safe Wallet sahibi, bir bota limitli, süreli ve tek tuşla iptal edilebilen kendi ML-DSA-65 anahtarını verebilir ([Ajan Stüdyosu](https://pqagents.fun/agent)). Ajanlar ve cüzdanlar [kayıt defterinde](https://pqagents.fun/hub) isteğe bağlı olarak listelenir.

## Tarayıcı eklentisi

[`artifacts/pq-safe-extension`](artifacts/pq-safe-extension): Chrome, Brave ve Edge için Manifest V3 cüzdan (EN · TR · 中文). [pqagents.fun/wallet](https://pqagents.fun/wallet) adresinden indirip orada yazan SHA-256 ile karşılaştırın ya da kendiniz derleyin: `pnpm --filter @workspace/pq-safe-extension run package`.

- Sitedekiyle aynı şifreli kasa ve `.pqa-wallet.json` yedeği; 15 dakika kullanılmazsa kilitlenir.
- EIP-6963 ve `window.pqSafe`. Yalnızca tBNB ve BEP-20 transferi gönderir; `personal_sign`, onay (approve) ve sözleşme çağrıları reddedilir.
- Ödemeler gazsız aktarıcıyla gider ya da cüzdanı da kuran küçük, klasik bir gas hesabı öder.

## Mua: BSC testnetinde gizli ortak kasalar

[pqagents.fun/mua](https://pqagents.fun/mua). Bir ekip ya da arkadaş grubu ortak kasa kurar. Ödeme ancak yeterince üye ML-DSA-65 ile imzalarsa çıkar. **Gizli kasada** para test cUSDC (ERC-7984) olarak tutulur ve tutarlar [Zama Protocol](https://docs.zama.org/protocol) (FHE) ile tarayıcıda şifrelenir. Üyeler imzalamadan önce tutarı okur; dışarıdakiler okuyamaz.

- **Gizli:** ödeme tutarları, ödemelerden sonraki bakiye ve üyelere özel notlar (ML-KEM-768).
- **Herkese açık:** alıcı, üyelerin anahtar özetleri, zaman, ödeme sayısı ve sarmalamadan önceki test USDC yatırımları.
- Üye sayısı sabittir; kaybolan bir anahtar yeterli sayıda imzayla değiştirilebilir. Tutarları çözen görüntüleme anahtarları ECDSA'dır, post-quantum değildir.

### Testnet kanıtı

100 cUSDC yatırılmış [gizli kasa](https://testnet.bscscan.com/address/0xb4186FD117F63780e8AF7A04815519F1841301A5) ve [iki ML-DSA imzasıyla onaylanan 25 cUSDC'lik ödeme](https://testnet.bscscan.com/tx/0x741f06ae12f6248d0e9b3be6f6aac6483e6bd51d924c6e0d920c5c9b5f7e5a08). İşlemde tutar görünmez.

## Kuantum Launchpad (bağlanma eğrisi)

`/launchpad`. [`PQBondingCurve`](contracts/bnb/PQBondingCurve.sol), 1 milyar sabit arzlı tokenları (800 milyonu eğride) satışa açar. **BSC testnet, denetlenmedi**: [sözleşme](https://testnet.bscscan.com/address/0x1d5412682256F332c3Ed843693b1bB1EDAB113f7). 3 tBNB toplanınca mezuniyet.

| Ücret | Tutar |
|---|---|
| Token açma | 0 |
| Eğride her alım-satım | %1 platforma |
| Vergili tokenlarda protokol payı | %0,3 (yalnızca vergi alınırken) |
| Kurucunun belirlediği vergi | alımda %0–10, satışta %0–10 |
| Mezuniyet | 0: tüm rezerv ve satılmayan tokenlar PancakeSwap'e, LP yakılır |

- İki token türü: vergisiz standart token ya da vergisi kurucu ücreti, sahiplere BNB temettüsü, yakım ve otomatik likiditeye bölünen token.
- Vergi yalnızca düşürülebilir ya da bırakılabilir (bunun için henüz web ekranı yok).
- Mezuniyete kadar cüzdanlar arası transfer kilitlidir. Sonrasında vergi yalnızca mezuniyette açılan havuzdaki alım-satımlarda uygulanır.
- Temettü ve kurucu ücretleri kendin claim edilerek alınır. Bekleme süresi tanımlıysa erken satan kilitli ödülünü kaybeder.

## Ön Satış (gizli teklifler)

`/presale`. [`PQLaunchpad`](contracts/bnb/PQLaunchpad.sol), toplanan parayı yalnızca en az 2 imzalı bir Mua kasasına ödeyebilen gizli satış sözleşmesidir. **BSC testnet, denetlenmedi**; [sözleşme](https://testnet.bscscan.com/address/0x88E792a8Da3F2b795Bc6E33B131Adc06A44363BB).

- Herkes aynı depozitoyu, gerçek teklifinin özetiyle yatırır; tutarlar ancak kapanıştan sonra açıklanır. ML-DSA-65 imzası teklifi cüzdana bağlar ve iade adresini sabitler.
- Alt hedef tutmazsa herkes iade alır; fazla talepte oransal dağıtılır. İadeyi herkes tetikleyebilir; para yalnızca teklifte sabitlenen adrese gider.
- Kasa güncel Mua sözleşmesi (v3) olmalıdır.
- Henüz yok: Zama FHE ile teklif (şimdilik commit-reveal), ajan ödeme tavanlarının zincirde zorunlu olması, token dağıtımı ve ana ağ.

## Geliştirici SDK'sı

[`@qpagents/sdk`](lib/sdk) (npm için paketlendi, henüz npm'de yayımlanmadı): PQ Safe Wallet'ı EIP-6963 ile bulur, wagmi bağlayıcısı sağlar, ML-DSA-65 imzasını zincir dışında doğrular, `0x71` girdisini hazırlar ve zincirde ön derleyiciyi yoklar. Hızlı başlangıç: sitedeki `/sdk` sayfası.

## BEP-736 / Hooke uyumluluğu

Girdi `açık anahtar || 32 baytlık mesaj || imza` (ham; seçici ya da dolgu yok); geçerliyse çıktı 32 baytlık `1`.

| Algoritma | Adres | Gas | Anahtar / imza (bayt) |
| --- | --- | --- | --- |
| ML-DSA-65 | `0x71` | 9.000 | 1952 / 3309 |
| SLH-DSA-SHA2-128s | `0x72` | 30.000 | 32 / 7856 |

Bu proje sahip, ajan ve kasa imzaları için `0x71`, v6 soğuk anahtarı için `0x72` kullanır ve **yalnızca BSC testnetinde** (Hooke 21 Aralık 2026'dan beri). **BSC ana ağında etkin değil, kesin tarih yok** (BNB belgeleri Ocak 2027 ortası–sonunu hedefliyor; PQC takip sitesi "belirlenecek" diyor). opBNB'de bu ön derleyiciler yok. Sözleşmeler denetlenmedi.

Bilinen nokta: `PQLaunchpad` v1'de sıfır taahhüt `AlreadyCommitted` (yanıltıcı ad) hatasıyla reddedilir; sonraki sözleşme sürümünde ayrı hata verilmeli.

## Fikir

Ajanın post-quantum bir anahtarı vardır. Bir niyet imzalar (kime, ne kadar, hangi zincirde, hangi sıra numarasıyla, ne zamana kadar). Doğrulayıcı hem imzayı hem harcama kurallarını kontrol eder; hepsi geçerse işlem yapılır.

## Zincirlerin durumu (24 Aralık 2026)

| Zincir | Algoritma | Yerleşik doğrulama | Bu depoda |
|---|---|---|---|
| Solana | ML-DSA-44 | Yalnızca öneri aşamasında (SIMD-0759, SIMD-0772) | Zincir dışı imza ve doğrulama |
| BNB Chain | ML-DSA-65 | BSC testnet, `0x71` (BEP-736); ana ağda etkin değil, kesin tarih yok | Demo, Solidity hesap ve kasa sözleşmeleri |
| Robinhood Chain | ML-DSA-65 | Yok; Arbitrum yol haritası 2027'yi hedefliyor | Zincir dışı imza ve doğrulama |

## Çalıştırma

Node.js 24 ve pnpm 10 gerekir.

Proje ayarları Linux x64 içindir. macOS, Windows veya ARM üzerinde kurmadan önce `pnpm-workspace.yaml` içindeki `overrides` bölümünde `"-"` veya `'-'` ile biten satırları silin.

```bash
pnpm install
PORT=5173 BASE_PATH=/ pnpm --filter @workspace/post-quantum-agents run dev
pnpm --filter @workspace/post-quantum-agents test
```

## BNB sözleşmesini gerçek testnette kontrol etme

Sadece okuma yapar: özel anahtar ve gas gerekmez, hiçbir şey yayınlanmaz.

```bash
pnpm install            # önce depo kök dizininde
cd contracts/bnb
npm install
npm run verify
```

Ayrıntılı teknik belge: [docs/PQA-0001](docs/PQA-0001-post-quantum-agents.md). Lisans: [MIT](LICENSE).

## Cüzdan kontrolü

`/check` sayfası herkese açık RPC'lerden okuyarak bir adresin açık anahtarının görünür olup olmadığını gösterir. Güvenlik garantisi değildir.

Tanıtım makalesi: [docs/article/makale.tr.md](docs/article/makale.tr.md)
