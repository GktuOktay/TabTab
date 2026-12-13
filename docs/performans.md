# Yük testi (`npm run load`)

Spec 0018. Hızlı CI'da ve `verify:quick` içinde ÇALIŞMAZ; elle ya da ölçüm adımında koşulur.

## Çalıştırma

```
npm run load                                   # tam ölçek: 50 proje (10 arşivli), 250 bin soru, 250 bin iş; dakikalar sürer
npm run load -- --scale=small                  # küçük ölçek (betiğin kendisini denemek için); rapor e2e/reports/yuk-testi-small.md
npm run load -- --report=<yol> --mixed-seconds=<sn>
```

- Betik kendi sunucusunu `127.0.0.1`'de, boş bir portta başlatır (config.ts `PORT >= 1` ister; port 0 yerine bağla-bırak ile boş port seçilir). Canlı örneğe, Docker'a, 7300 portuna, `.dev-data`'ya dokunmaz.
- Tüm veri, veritabanı, dosya, aktarım, çapa, spool ve yedek dizinleri tek `mkdtemp` kökü altındadır; dışı reddedilir. Çıkışta, SIGINT ve SIGTERM'de kök silinir, çocuk süreç öldürülür.
- Çocuk ortamı boş listeden kurulur (devralınan değişken yok; SMTP/NTFY/GITHUB/PENPOT yok). İşler ve özet kapalı, git yürütücüsü sahte. Dev login ve `TABTAB_CEO_RATE_PER_MIN` yükseltmesi yalnız çocuk süreçtedir; `.env` örneklerine, compose dosyalarına ya da `package.json`'a yazılmaz (`scripts/load/load.test.mjs` denetler).
- Rapor: `e2e/reports/yuk-testi.md` (klasör `.gitignore`'da). Baş commit, makine, tohum sayıları ve her uç noktanın p50/p95 değeri yazılır.

## Eşikler

`scripts/load/thresholds.json` (spec §9; düzenlenmez). Ölçüm: 1 ısınma + 30 örnek (en az 20), tek istemci HTTP, p95.

| Uç nokta | p95 eşiği (ms) |
|---|---|
| soru listesi (tümü, tek proje, açık) | 50 |
| sayaçlar | 20 |
| pano | 250 |
| proje özetleri | 100 |
| iş listesi, duruma göre iş listesi | 50 |
| soru listesinde metin süzgeci | 500 |
| arama, en yaygın kelime | 300 |
| `/healthz`, en yaygın kelime aranırken | 350 |

10 istemcili kısa karma koşu raporlanır, eşiği yoktur. Eşik tutmazsa K-5'teki yol izlenir; eşik dosyası düzenlenmez.

## Çıkış kodları

| Kod | Anlam |
|---|---|
| 0 | Her eşik içinde, hata yok |
| 1 | En az bir p95 eşiği aştı (ya da bir istek 2xx dönmedi) |
| 2 | Geçersiz koşu: yük ortalaması çekirdek başına 1,5'in üstünde (başta ya da sonda); makineyi boşaltıp yeniden çalıştırın |
| 3 | Beklenmeyen hata (sunucu açılmadı vb.) |
| 130 / 143 | SIGINT / SIGTERM ile kesildi; temizlik yapıldı |

## Notlar

- Her indeks ya da sorgu değişikliğinden sonra bütün uç noktalar yeniden ölçülmelidir (kanıt: `docs/kanit/0018-yuk-testi.md` §3, benzer bir indeks iş listesini 4,5 ms'den 342 ms'ye çıkardı).
- Sonuçlar makineye bağlıdır; eşikler Apple M5 Pro 24 GB, Docker dışı ölçüme göre konmuştur.
