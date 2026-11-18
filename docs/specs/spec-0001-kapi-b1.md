# spec-0001 · B1 kapısı (T-32)

- Tarih: 2026-11-18 · Dal: `feat/backend-b0` (HEAD `e8e7f77`) · Yöntem: salt okur; komutlar bu oturumda taze çalıştırıldı, kod keşfi graphify + hedefli satır okumasıyla.
- Ölçüt: spec-0001 §15 (KA), §16 T-32; backend-mimarisi §11 "B1 çekirdek" çıkış ölçütü.

## Özet hüküm: KOŞULLU

Kod ve test düzeyinde B1'i engelleyen bulgu yok. Koşullar: (1) tarayıcı düzeyinde "ana sayfa < 1 sn, 5 bin kayıt" ölçümü yok (yalnız API düzeyi ölçüm var); (2) KA-23 gitleaks taraması hiçbir yerde bağlı değil; (3) host/Colima kurulum kanıtları (KA-24, 26, 27 host yarısı, 30, 31, 34 host yarısı, appsec 9 maddelik liste) henüz yok; (4) dev bağımlılık audit'i (N-4) açık; (5) yük altında web/E2E flaky'liği.

## 1. QA — koşullu

### Taze çıktılar

| Komut | Sonuç |
|---|---|
| `npx tsc -b` | geçti (0 hata) |
| `npm run lint` | geçti: 0 hata, 19 uyarı (`react-refresh/only-export-components`, web) |
| `npm test` | domain 106/106, api-contract 49/49, server 503 geçti + 1 atlandı (49 dosya), web 438/438 (40 dosya). İlk koşuda (makine yükü 52) web'de 6 test 5 sn zaman aşımına düştü; yük düşünce yeniden koşuda 438/438 yeşil. |
| `npm run build` | geçti |
| `npm run e2e` | 11 geçti, 2 kaldı (yük ~50); iki kalan test (`approvals-expectations` KA-28 "Yaptım", `customer-view` KA-7) yük düşünce yeniden koşuda 4/4 yeşil |
| `scripts/count-tests.ts` | toplam 924 test (KA-29 tabanı `spec-0001-test-tabani.json`; azalma yok) |
| `npm audit --omit=dev` | 0 açık; dev dahil 16 (4 orta, 12 yüksek) |

### B1 çıkış ölçütleri (mimari §11)

| Ölçüt | Durum | Kanıt |
|---|---|---|
| F-1..F-6 API testleri | Geçti | `S/api/lifecycle.test.ts`, `signing.test.ts`, `validation.test.ts` (KA-4, 8, 9, 10) |
| Ajan token'ıyla imza/cevap/onay → `403` + denetim | Geçti | `apps/server/test/records/agent-forbidden.test.ts` (24 vaka, tek `denied` satırı, `token_id`), `S/mcp/agent-forbidden.test.ts` (KA-11, KA-12) |
| İmzalı spec'te tek karakter → imza geçersiz | Geçti | `S/records/specs.test.ts`, `S/api/lifecycle.test.ts` (revize, `signatureValid:false`, TR-4); `D/hash.test.ts` |
| `rules.test.ts` domain + API | Geçti | `D/rules-*.test.ts` (8 dosya, 106 test) ve karşılığı `S/**` (test haritası §1; K-25, 28, 33 yalnız sunucu tarafında, haritada belirtilmiş) |
| Ana sayfa < 1 sn, 5 bin kayıt | Koşullu | `perf.test.ts` (10 000 iş + 2 000 soru) bu oturumda yeniden koşuldu: 3/3 geçti; liste p95 ≈ 17 ms, `/counters` 0,2 ms (test haritası §4; hedef 150 ms). Pano ilk yüklemesi 23 istek (`e2e/reports/api-calls.md`), sunucu toplamı < 100 ms. **Tarayıcıda uçtan uca (5 bin kayıtlı tohumla ilk boyama) ölçüm yok**; ölçüt metni sayfa süresini istiyor. |

### KA → test eşlemesi

Test haritası ile çapraz kontrol: KA-1..22, 28 (E2E yarısı dahil), 29, 32, 33, 35 haritada dosya karşılığıyla var ve koşular yeşil. KA-25b: `e2e/tests/01-screens-csp.spec.ts` + lint kuralı `apps/web/eslint.config.js:27` (`style` yasağı). KA-6/7/13/21/23/35 E2E: `sign.spec.ts`, `customer-view.spec.ts`, `mcp-question.spec.ts`, `mcp-transport.spec.ts`, `mcp-connect.spec.ts`, `gate-independence.spec.ts`.

### Boşluklar

| # | Önem | Bulgu | Yer |
|---|---|---|---|
| Q-1 | Orta | Tarayıcı düzeyinde 5 bin kayıtlı ana sayfa süresi ölçülmüyor; yalnız API. T-32 koşulu: Playwright ile 5 bin kayıt tohumlu pano ölçümü ve rapor. | `e2e/tests/` (yok); `apps/server/test/api/perf.test.ts` |
| Q-2 | Orta | KA-23 "README'de düz token yok (gitleaks taraması temiz)": gitleaks ne `ci.yml`'de ne betikte var; yalnız belgelerde geçiyor. | `.github/workflows/ci.yml`; `docs/checklists/ka-23.md` |
| Q-3 | Orta | Yük altında zaman aşımı flaky'liği: web (6 test, 5 sn `findBy`), E2E (2 test). Son commit `e8e7f77` zaman aşımlarını artırmış ama makine yoğunken yine düşüyor. Temiz makinede yeşil; CI'da paralel yükte risk. | `apps/web` testleri, `e2e/tests/customer-view.spec.ts:26`, `approvals-expectations.spec.ts:78` |
| Q-4 | Düşük | KA-23 kontrol listesi `mcp-connect.spec.ts` ister; dosya mevcut ve yeşil, liste notundaki "henüz yok" ifadesi bayat. | `docs/checklists/ka-23.md:12` |
| Q-5 | Bilgi | Kapsam dışı (host/elle): KA-24, 26, 27 (host), 30, 31, 34 (host), KA-23 elle kısmı. Kurulum yapılmadan kapanmaz. | test haritası sonu |

## 2. AppSec — koşullu

Kapsam: `apps/server/src/http/api.ts`, `auth/*`, `mcp/route.ts`, `http/proxy-guard.ts`, `deploy/Caddyfile`, `deploy/compose.yaml`, ilgili testler.

| Alan | Sonuç |
|---|---|
| Authn/authz | Yalnız passkey; CEO eylemleri `authz.ts` tablosunda `C`/`C+W`, ajan token'ı `403 agent_not_allowed` + `denied` (tablo güdümlü testler, KA-11). Karar kabulü C+W (B-11). Bulgu yok. |
| CSRF / Origin | Yazma isteğinde Origin tam eşit (`http/api.ts:118-123`), oturumlu yazmada `X-CSRF-Token` (`api.ts:125-129`), giriş uçları muaf (`csrf:false`) ama Origin zorunlu. MCP'de Host/Origin kimlikten önce (`mcp/route.ts:63-80`). Bulgu yok. |
| Token | Düz token saklanmaz, idempotency'de sırlı yanıt `409 idempotent_replay_secret`; ajan başına token dosyası 0600; çerez+Bearer `400 ambiguous_auth`. Bulgu yok. |
| MCP untrusted | Serbest metin `untrusted` altında; `tools/list` anlık görüntü testi; MCP modülünde DB importu yok (`no-db.test.ts`). Bulgu yok. |
| Hız sınırı | Token 120/60 sn, 5. CEO-eylem reddi `paused`, kimliksiz options IP sınırı (KA-20 testleri yeşil). Bulgu yok. |
| CSP | `deploy/Caddyfile:38`: `default-src/script-src/style-src 'self'`, `object-src 'none'`, `frame-ancestors 'none'`, Trusted Types; `style=` lint ile yasak; E2E CSP ihlali testi yeşil. Bulgu yok. |
| Denetim zinciri | Tetikleyici korumalı, doğrulama işi + `/readyz`, host çapası (spool + WatchPaths); testler yeşil. Çapa gerçek host'ta doğrulanmadı (kurulum). |
| Proxy guard | `proxy-guard.ts` + `proxy-guard.test.ts` yeşil; Caddy portları `127.0.0.1:443/444` olarak sıkılaştırılmış (`compose.yaml:84-85`). |

### Önceki bulgular

| # | Durum | Kanıt |
|---|---|---|
| N-1 | Kısmen kapandı | Port yayını artık `127.0.0.1:443:443` / `127.0.0.1:444:444` (`compose.yaml:84-85`); `verify-boundary.sh` LAN denetimi (`--lan-check`, satır 10, 27) var. LAN'dan fiili 403 kanıtı kurulumda hâlâ gerekli. |
| N-2 | Kapandı | `compose.yaml:26` yorumu Caddy'nin kaynağı X-Forwarded-For ile sabitlediğini ve gerçek bağlantı adresini denetlediğini söylüyor; Caddyfile ile uyumlu. |
| N-3 | Kapandı (kod); kurulum kanıtı bekliyor | Proxy guard uygulandı (r1 takip notu); `docker network inspect` kanıtı kurulum kapısında. |
| N-4 | **Açık** | `npm audit` dev dahil 16 açık (r1: 15); üretimde 0. vite/vitest yükseltmesi B1'e verilmişti, yapılmadı. Önem Düşük, ama T-32 "B1'e bırakılan Orta/Düşük kapalı" ölçütü gereği koşul. |
| N-5 | Kapandı | `apps/web/package.json:33` `react-router-dom 7.18.5`; `--omit=dev` 0 açık. |

Yeni bulgular:

| # | Önem | Bulgu |
|---|---|---|
| S-1 | Düşük | KA-23 gitleaks taraması bağlı değil (Q-2); CI'da gizli değer taraması yok. |
| S-2 | Düşük | Kurulum gerektiren 9 maddelik doğrulama listesi (appsec-kod-r1) hâlâ kanıtsız. |

Hüküm: **Koşullu** — N-4 kapatılmalı, gitleaks bağlanmalı, kurulum kanıtları B1 canlıya alınmadan toplanmalı. Engelleyici kod bulgusu yok.

## 3. İç denetim — koşullu

| Konu | Sonuç |
|---|---|
| Spec ↔ kod uyumu | KA-4..22, 28, 29, 32, 33, 35 testle eşlenmiş ve yeşil; KA-1..3, 25b doğrulandı. Sapma saptanmadı. |
| R2.1 değişiklikleri | Belgeli: spec §21 satır 1221-1223 (KA-5 `wrong_stage`, KA-7 `specRef:"spec_pending"`, sözleşme uyumu). Kod davranışı testlerle uyuşuyor. |
| R2.2 çoklu modül | Belgeli: spec §21 satır 1224 (kapandı); commit `cd00675`. |
| Kararlar | CEO R2 kararları spec başlığında ve mimari "CEO kararları" tablosunda kayıtlı; KR-1 kabulü §19.1. |
| Eksik: kapı belgeleri | `docs/specs/` altında B0 kapı raporu ve `docs/mimari` ADR indeksine bu kapının kaydı yok; bu dosya ilk. T-32 zinciri (qa → appsec → iç denetim → kalite) bu raporla kayda geçiyor. |
| Eksik: bayat not | `docs/checklists/ka-23.md:12` "henüz yok" notu güncel değil (Q-4). Spec başlığı hâlâ "sürüm R2"; R2.1/R2.2 değişiklikleri satır notu olarak duruyor, sürüm etiketi buna göre güncellenmeli. |
| İmza sınırı | R2.1/R2.2 metin değişiklikleri spec gövdesini değiştirdi; imzalı R2 üzerine "Düşük" düzeltmeler olarak işlenmiş. Kendi kuralımıza göre (sürüm değişince imza düşer) CEO'ya bildirilmeli: R2.1/R2.2 için onay kaydı bu incelemede bulunamadı. |

Bulgular: I-1 Orta, R2.1/R2.2 sonrası spec sürümü ve CEO onayı kayıtta yok. I-2 Düşük, bayat kontrol listesi notu.

## 4. Kalite ofisi — KOŞULLU GEÇTİ

B1 çekirdeği teknik olarak hazır: tip, lint, build, 1 096 test (domain 106 + contract 49 + server 503 + web 438), 13 E2E yeşil (yük dışında), üretim bağımlılığında 0 açık, F-1..F-6 ve ajan sınırı kanıtlı.

Koşullar (B1 "tamam" ilanından önce):

1. **Q-1:** Tarayıcı düzeyinde 5 bin kayıt ana sayfa < 1 sn ölçümü (Playwright, rapor `e2e/reports/`).
2. **Q-2 / S-1:** gitleaks'i CI'ya bağla; KA-23 taramasını temiz göster.
3. **N-4:** vite/vitest dev bağımlılık yükseltmesi ya da CEO'nun yazılı risk kabulü.
4. **I-1:** R2.1/R2.2 sonrası spec sürümünü güncelle, CEO'ya bildir/onaylat.
5. **Q-3:** Yük altında flaky testleri sağlamlaştır (CI'da tek işçi ya da zaman aşımı) ve CI'da üç ardışık yeşil koşu göster.
6. **S-2 / Q-5:** Colima kurulum kanıtları (verify-boundary, LAN 403, çapa, CA, WebAuthn gerçek cihaz) B1 canlıya alma kapısında.
7. **Q-4 / I-2:** `ka-23.md` bayat notunu düzelt.

Engelleyici (kaldı) bulgu yok.

## 5. Koşul kapanışı (2026-11-18)

Kapsam: bu kapıdaki yedi koşulun kod/belge tarafı. Taze çıktılar bir sonraki alt bölümdedir.

| Koşul | Durum | Ne yapıldı / kanıt |
|---|---|---|
| Q-1 Pano, 5 bin kayıt, tarayıcı ölçümü | **Kapandı (ölçüm sakin makinede)** | `e2e/tests/perf/pano-5k.spec.ts`, Playwright `perf` projesi (öteki testlerden sonra koşar; yalnız çalıştırmak için `E2E_PERF_ONLY=1 npx playwright test --project=perf`). Tohum: 3 500 iş + 1 500 soru toplu SQL (2 proje). Ölçüt: gezinmeden "Açık sorular" KPI'ı görünene kadar `performance.now()`; 1 ısınma + 3 ölçüm, medyan. Sakin makinede (tek başına): **408 ms medyan** (399, 408, 414), hedef < 1 000 ms. Çıktı `e2e/reports/pano-5k.md`. Yük altında (makine yükü çekirdek başına > 1,5; bu oturumda başka ajanlar ve `npm test` ile 20-150) ölçüm 5-7 sn çıktı: geçersiz sayılır; test o durumda sonucu yazar, eşiği uygulamaz (CI'da uygulanır). **Bulgu:** Pano `limit=200` imleçle tüm işleri sırayla çekiyor (3 500 iş ≈ 18 ardışık istek); süre iş sayısıyla doğrusal artar, 5 binde pay dar. B2 öncesi sunucu tarafı sayım/özet ucu önerilir (spec dışı iyileştirme). |
| Q-2 / S-1 gitleaks | **Bağlandı, CI'da henüz koşmadı** | `.github/workflows/ci.yml` `secrets` işi: gitleaks 8.28.0, `linux_x64` arşivi SHA-256 doğrulamalı (`a65b5253…40eb`), tüm geçmiş. `.gitleaks.toml`: varsayılan kurallar + `tabtab-agent-token` kuralı; izin listesi yalnız test fixture yolları. `npm run secrets:scan` (`scripts/secrets-scan.sh`): gitleaks yoksa uyarıp atlar, `SECRETS_SCAN_STRICT=1` ile hata verir. `docs/checklists/ka-23.md` adım 3 buna bağlandı. **Doğrulanmadı:** bu oturumda gitleaks ikilisi indirilemedi (izin verilmedi); yerel ve CI taraması yeşil kanıtı yok, ilk CI koşusu kanıtı bekleniyor. Ayrıca `npm audit --omit=dev` adımı CI'ya eklendi. |
| Q-4 / I-2 bayat not | Kapandı | `ka-23.md` madde 5: "henüz yok" ifadesi düzeltildi (dosya var, yeşil). |
| N-4 picomatch zinciri | **Risk kabulü — CEO, 2026-11-18 (sohbet)** | Yamalı sürüm yok (`npm audit`: tek düzeltme `vite@6.2.7` geri sürümü). Dev-only: Dockerfile `deps` aşaması `npm ci --omit=dev -w apps/server`, çalışma imajı yalnız bunu kopyalar; `npm audit --omit=dev` = 0 açık. İzleme planı ve gerekçe: `spec-0001-appsec-kod-r1.md` "Takip notu: N-4". Yamalı sürüm çıkınca yükseltilecek. |
| I-1 spec sürüm kaydı | Kapandı (CEO yeniden onayı bekliyor) | `spec-0001-backend-b0-b1.md`: başlık satırı ve sürüm satırı "R2.2", §21'e "R2.2 sürüm kaydı" satırı; durum satırına "R2.2 değişiklikleri CEO ön onayı ile uygulandı (2026-11-18, sohbet)". |
| Q-3 flaky e2e | **Kök nedenler giderildi; üç ardışık yeşil CI kanıtı bekliyor** | KA-28 "Yaptım": düğme ilk sorgu turundan sonra yeniden çizilebiliyor, 5 sn'lik yoklama kısaydı → `networkidle` + eylem yanıtı (`waitForResponse`) + 30 sn sınır. KA-7: tıklama/oturum güncellemesi yarışı → `PUT /me/customer-view` yanıtı beklenir, yoklama 30 sn. `playwright.config.ts`: `retries: CI ? 1 : 0` korundu, iz yalnız CI'da `on-first-retry`. Web birim testlerinin yük altındaki 5 sn `findBy` zaman aşımları (Q-3 web yarısı) bu işte değiştirilmedi. |
| S-2 / Q-5 host kanıtları | **Açık** (CEO'nun host kanıtı) | 9 maddelik kurulum listesi, KA-24/26/27/30/31/34 host yarısı: bu işte dokunulmadı. |
