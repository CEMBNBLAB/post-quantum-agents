# Post-Quantum Agents

Her işlemini kuantuma dayanıklı **ML-DSA** (NIST FIPS 204) imzasıyla onaylayan ajanlar: **Solana**, **BNB Chain** ve **Robinhood Chain**.

**Canlı site: [pqagents.fun](https://pqagents.fun/)**

Geliştiren: [@CemBNB](https://x.com/CemBNB). [English](README.md)

> Araştırma prototipidir. Denetlenmemiştir. Web uygulaması zincire işlem göndermez. Gerçek para ile kullanmayın.

## PQ Safe Wallet: "BNB is Safe Now"

[pqagents.fun/wallet](https://pqagents.fun/wallet). Bir BNB cüzdanının açık anahtarının görünür olup olmadığını kontrol edin, ardından yalnızca ML-DSA-65 imzasıyla harcayan bir cüzdan oluşturun. **Yalnızca BSC testnetinde** çalışır; ana ağ BEP-736 etkinleşene kadar ML-DSA doğrulayamaz. İşlem başı limit, 24 saatlik kayan tavan, isteğe bağlı gecikmeli vasi kurtarma, parolayla şifreli anahtarlar. [/verify](https://pqagents.fun/verify) imzaları ve sözleşme kodunu bağımsız doğrular. Denetlenmedi: gerçek para kullanmayın.

Yeni: BEP-20 token'ları için ayrı limitler, `RELAYER_PRIVATE_KEY` tanımlandığında gazsız aktarıcı ve [/check](https://pqagents.fun/check) adresinde paylaşılabilir rozetli BNB Kuantum Risk Tarayıcısı.

Otonom ajanlar: PQ Safe Wallet sahibi, bir bota limitli, süreli ve tek tuşla iptal edilebilen kendi ML-DSA-65 anahtarını verebilir ([Ajan Stüdyosu](https://pqagents.fun/agent)). Ajanlar ve cüzdanlar [kayıt defterinde](https://pqagents.fun/hub) isteğe bağlı olarak listelenir.

## Fikir

Ajanın post-quantum bir anahtarı vardır. Bir niyet imzalar (kime, ne kadar, hangi zincirde, hangi sıra numarasıyla, ne zamana kadar). Doğrulayıcı hem imzayı hem harcama kurallarını kontrol eder; hepsi geçerse işlem yapılır.

## Zincirlerin durumu (24 Aralık 2026)

| Zincir | Algoritma | Yerleşik doğrulama | Bu depoda |
|---|---|---|---|
| Solana | ML-DSA-44 | Yalnızca öneri aşamasında (SIMD-0759, SIMD-0772) | Zincir dışı imza ve doğrulama |
| BNB Chain | ML-DSA-65 | BSC testnet, `0x71` (BEP-736); mainnet tarihi yok | Demo ve Solidity hesap sözleşmesi |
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
