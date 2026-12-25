# Post-Quantum Agents: ajanlar parayı yönetecekse, imzaları yarına da dayanmalı

![Post-Quantum Agents](images/1-cover-tr.png)

Kripto ajanları her seferinde sana sormadan işlem yapabiliyor. Peki bu işlemleri onaylayan imza ne kadar dayanıklı?

Bugün Solana'da Ed25519, BNB Chain ve Robinhood Chain'de ECDSA imzaları kullanılıyor. Yeterince büyük bir kuantum bilgisayar, açık anahtardan özel anahtarı türetebilir. Böyle bir bilgisayarın bugün var olduğu bilinmiyor. Ama geçiş yolunu o gün gelmeden hazırlamak gerekiyor.

**Post-Quantum Agents** bunu denenebilir hale getiren açık bir prototip. Fikir, Solana'daki SIMD-0772 önerisinden ilham aldı. O öneri ağın kesinlik onayını korumayı hedefliyor; bu proje ise ajanın kendi işlemlerini onaylamasına odaklanıyor.

## Çalışma prensibi

![Nasıl çalışır](images/2-how-tr.png)

1. **Anahtar:** Ajan, NIST'in FIPS 204 standardındaki ML-DSA ile bir anahtar çifti üretir.
2. **Niyet:** Ne yapmak istediğini yazar: kime, ne kadar, hangi zincirde, hangi sıra numarasıyla, ne zamana kadar.
3. **İmza:** Bu niyeti gizli anahtarıyla imzalar.
4. **Kontrol:** Doğrulayıcı yalnızca imzaya değil, harcama kurallarına da bakar.

## Ajanın anahtarı tek başına yetmez

![Altı kontrol](images/3-checks-tr.png)

Ajan hata yapsa veya kandırılsa bile doğrulayıcı limitin üstündeki ya da izinsiz alıcıya giden işlemi reddeder. Laboratuvarda altı saldırıyı kendin deneyebilirsin.

## Bedeli: daha büyük imzalar

Ed25519 imzası 64 bayttır. ML-DSA-44 imzası 2.420 bayt, ML-DSA-65 imzası 3.309 bayttır. Kuantuma dayanıklılığın bedeli daha fazla veri ve maliyettir.

## Zincirlerde durum

![Üç zincir](images/4-chains-tr.png)

BNB Chain tarafında depodaki örnek akıllı sözleşme, BSC testnetindeki gerçek doğrulayıcıyla bir simülasyonda denendi: geçerli imzayı kabul etti, bozuk imzayı reddetti. Sözleşme henüz yayınlanmadı ve denetlenmedi.

## Cüzdanın ne durumda?

Uygulamadaki **Cüzdan kontrolü** sayfasına herkese açık adresini yapıştır. Açık anahtarının zincirde görünür olup olmadığını söyler. Cüzdan bağlamaz, imza istemez. "Görünür" demek "çalındı" demek değildir. Kurtarma kelimelerini kimseyle paylaşma.

## Ne değildir?

Bu bir araştırma prototipi. Zincire işlem göndermez, denetlenmemiştir ve bir zinciri tek başına kuantuma dayanıklı yapmaz. Solana, BNB Chain veya Robinhood ile bağlantılı değildir.

---

Geliştiren: [@CemBNB](https://x.com/CemBNB)

Kaynaklar: [SIMD-0772](https://github.com/solana-foundation/solana-improvement-documents/pull/772) · [BEP-736](https://github.com/bnb-chain/BEPs/blob/master/BEPs/BEP-736.md) · [Arbitrum yol haritası](https://blog.arbitrum.io/post-quantum-roadmap-2027) · [FIPS 204](https://csrc.nist.gov/pubs/fips/204/final)
