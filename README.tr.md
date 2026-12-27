# Post-Quantum Agents

Her işlemi kuantuma dayanıklı **ML-DSA** (NIST FIPS 204) imzasıyla onaylayan ajanlar ve ortak kasalar, şifreli ödeme tutarlarıyla, **BNB Chain** üzerinde.

**Canlı site: [pqagents.fun](https://pqagents.fun/)**

Geliştiren: [@CemBNB](https://x.com/CemBNB). [English](README.md)

> Araştırma prototipidir. Denetlenmemiştir. Ajan laboratuvarı işlem göndermez; Ajanım ve Mua yalnızca BSC testnetini kullanır. Gerçek para ile kullanmayın.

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

## Fikir

Ajanın post-quantum bir anahtarı vardır. Bir niyet imzalar (kime, ne kadar, hangi zincirde, hangi sıra numarasıyla, ne zamana kadar). Doğrulayıcı hem imzayı hem harcama kurallarını kontrol eder; hepsi geçerse işlem yapılır.

## Zincirlerin durumu (24 Aralık 2026)

| Zincir | Algoritma | Yerleşik doğrulama | Bu depoda |
|---|---|---|---|
| Solana | ML-DSA-44 | Yalnızca öneri aşamasında (SIMD-0759, SIMD-0772) | Zincir dışı imza ve doğrulama |
| BNB Chain | ML-DSA-65 | BSC testnet, `0x71` (BEP-736); ana ağ hedefi Ocak 2027 | Demo, Solidity hesap ve kasa sözleşmeleri |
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
