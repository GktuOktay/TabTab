# spec-0010 · Taşınan kanıt ve katlama tabloları

Kaynak: `specs/done/0010-yerel-http-oturum-cerezi.md` (spec 25 KB sınırı: §2 kod kanıtı ve tur 1 katlama tablosu buraya taşındı). Satır numaraları 2026-12-05 başında kodda doğrulandı.

## 2. Mevcut durum (kod kanıtı)

| Olgu | Kanıt |
|---|---|
| Ad `__Host-tt_sid` sabit, kipten bağımsız | `auth/sessions.ts:9` |
| Seçenekler `secure: true` sabit; verme `setSessionCookie`, silme `clearCookie(…, cookieOpts)` | `auth/routes.ts:27,29-31,152` |
| Verme çağrıları: setup-admin, login, register/verify, login/verify | `auth/routes.ts:69,77,123,144` |
| dev-login ayrı `setCookie`, `secure: true` | `auth/dev-login.ts:30` |
| Okuma (kimlik): `request.cookies[COOKIE_NAME]`, tek değer; Bearer ile birlikte → 400 `ambiguous_auth`; sonra `sessions.authenticate(sid)` | `http/api.ts:105-106,126-127` |
| Okuma (MCP): yalnız `ambiguous_auth` için ham `cookie` başlığı, `startsWith(`${COOKIE_NAME}=`)`; çerez kimlik sayılmaz | `mcp/route.ts:56-58,86-88` |
| CSRF belirteci gövdede; `/me` her çağrıda yeniler; çerez yok | `auth/routes.ts:70,78,124,146,162`; `sessions.ts:64,80` |
| Yeni oturumda yeni rastgele kimlik (sunucu üretir) | `sessions.ts:38-39` |
| Önceki oturumu iptal eden yalnız: parola girişi, passkey girişi | `password-auth.ts:180`, `identity.ts:305` |
| Önceki oturumu iptal ETMEYEN yeni oturumlar: setup-admin, dev-login, kayıt (enroll) | `password-auth.ts:127` (+ `routes.ts:67-69`), `dev-login.ts:29`, `identity.ts:253-262` |
| Yerel kip bayrağı yalnız yapılandırmadan (istekten değil): çağrı `config.ts:236`, hesap `config.ts:291-297` (`http:` + `localhost`/`127.0.0.1`/`[::1]`) | `config.ts:155,236,291-301` |
| CORS başlığı yok (çapraz kaynak yanıt okunamaz) | `apps/server` taraması: `access-control`/`@fastify/cors` yok |
| e2e yığını `NODE_ENV=development`, `TABTAB_ORIGIN=http://localhost:<port>` → yerel kip | `e2e/support/stack.ts:63,67,70` |
| e2e yalnız Chromium: proje `chromium`/`mobile`/`perf`; globalSetup `chromium.launch()`; CI `playwright install chromium` | `e2e/playwright.config.ts:3,20-25`; `e2e/global-setup.ts:17`; `.github/workflows/ci.yml:103` |
| `loginViaUi(page, creds)` göreli `page.goto('/giris')`; `ADMIN` | `e2e/support/admin.ts:4,22-23` |
| Çerez adını sabit yazan testler/yardımcılar | `test/auth/env.ts:9,45,52`; `identity.test.ts:2,37-38,141`; `password-auth.test.ts:54`; `dev-login.test.ts:3,69-99`; `validation.test.ts:2,93`; `sse.test.ts:3,83`; `mcp/transport.test.ts:2,21-22`; `logger.test.ts:9-10` (yalnız örnek metin, dokunulmaz) |
| Test yardımcıları: `identityEnv()` → `req`, `passwordLogin`, `setupAdmin`, `enroll(auth)`, `login(auth)`, `signed`, `cookieOf`; WebAuthn assertion için `FakeAuthenticator` (`auth.assertion(challenge)`); ajan Bearer: `mcpEnv().agent(name, scopes)` → `{id, token, tokenId}`, ham istek `m.raw(headers)` | `test/auth/env.ts:28-106`; `test/auth/identity.test.ts:130,185-190`; `test/mcp/transport.test.ts:17-24` |
| ESLint: `no-restricted-syntax` yalnız `src/work/**` bloğunda; düz yapılandırmada sonraki blok öncekini ezer (yineleme gerekir) | `apps/server/eslint.config.js:8-21` |
| e2e `mcp-transport` çerezi `httpOnly` ile bulur, ada bağlı değil | `e2e/tests/mcp-transport.spec.ts:9-12` |
| Çerez adı belgelerde | ADR-0008 satır 13; `docs/mimari/backend-mimarisi.md:221`; `docs/kilavuz/api-anahtarlari.md:53`; `api-contract/src/openapi.ts:79,137,143` |
| **Önerme (probe, ana oturum, 2026-12-05)** | Playwright WebKit 1.65.1 yerelde kurulu ve çalışıyor. `npm run dev:http`, `TABTAB_ORIGIN=http://localhost:5186`: parola girişi `POST` 200, `context.cookies()` boş, yenilemede `/giris`; `http://localhost:5186` ve `http://127.0.0.1:5186` için aynı. |

## 14. Katlama tablosu (gate tur 1): bulgu -> değişen bölüm/AC

| Bulgu | Karar | Değişen yer |
|---|---|---|
| spec-critic F1 (HIGH) | REQ-6 daraltıldı: aynı ad/öznitelikle yeniden verme; önceki iptal yalnız parola/passkey girişi; setup-admin, dev-login, kayıt değişmez; sabitleme gerekçesi "kimlikler sunucu üretir" | REQ-6, §8 sabitleme, AC-7 |
| F2 | Sıra: P2 kırmızı → go/no-go → P1 → P2 yeşil; kırmızı yalnız "yerel kipte giriş 200 + çerez kabı boş" ise sayılır (locator zaman aşımı sayılmaz) | AC-13, §10 |
| F3 | WebKit kurulamıyor/açılamıyor → "toolchain not installed", dur, ikame yok | §9 son paragraf, §10 |
| F5 | `Path=/api` gölge çerezi: REQ-3a + AC-4 testi; kurtarma metni kılavuzda | REQ-3a, AC-4, AC-15, §8 |
| F6 | AC-11: URL `E2E_ORIGIN`'den 127.0.0.1'e çevrilir, `browser.newContext({baseURL})`, origin `loginViaUi`'ye geçer | AC-11, §10 P2 |
| F7 | Yardımcı/fixture adları yazıldı | AC-1, AC-4, AC-5 |
| F8 | AC-9 ESLint `no-restricted-syntax` ile; metin taraması yalnız ek | AC-9, §10 P1 |
| F9 | AC-15 somut grep: `tt_sid_<port>` ve `__Host-tt_sid` var; her `__Host-tt_sid` satırında "ağ kipi" | AC-15 |
| F10 | spec-0009 bölüm/REQ ile anıldı | başlık, REQ-2, §8 |
| F11 | REQ-4 yalnız mevcut kipin adını siler; AC-12 A-3 için kanıt | REQ-4, A-3, AC-12 |
| F12 | §13: A-1, A-4, A-6 CEO tarafından imzada onaylanır | §13 |
| appsec S-01 | Güven varsayımı cümlesi A-1, §8, kılavuza | A-1, §8, AC-15 |
| S-02 | Ağ kipi + `Host localhost:7300` + `X-Forwarded-Proto: http` + `Origin http://localhost:7300` girişi hâlâ `__Host-tt_sid; Secure`; `session-cookie.ts` `request.`/protocol/hostname kullanmaz | AC-2, AC-9 |
| S-03 (Seçenek A) | Kendi ad çok kez: her biri denenir; tam bir geçerli → o oturum; sıfır → 401; birden çok geçerli → 400 `ambiguous_auth`; `Domain=localhost` tosslama §8'de | REQ-3a, AC-4, §8 |
| S-04 | `hasCookie`: `i=p.indexOf('=')`, `i>0 && p.slice(0,i).trim()===name`; AC-5 `name =v`; `cookie` paketi yeni import yok | §5 Tasarım, AC-5, AC-9 |
| S-05 | Kip değişince açık oturumlar geçerli kalır (boşta 12 sa); kılavuz tüm oturumları kapatmayı önerir | §7, AC-15 |
| S-06 | Kalıntı: başka porttan `GET /api/v1/me` CSRF'i döndürür (yalnız DoS); `GET /dev/login` login-CSRF yalnız dev; ikisi de mevcut | §8 kalıntı |
| Lane (appsec) | Lane 2: yerel kip yalnız yapılandırmadan gelir | Lane satırı, §11 teslim zinciri |

## Kod turu 1 (appsec stop B): bulgu -> değişiklik / test

| Bulgu | Değişiklik | Test |
|---|---|---|
| S-07 (LOW) | `apps/server/eslint.config.js` COOKIE_RULES: `MemberExpression[property.name='cookie']`, `MemberExpression[computed=true][property.value='cookie']`, `CallExpression[callee.property.name='header'][arguments.0.value=/^set-cookie$/i]` (src/** ve src/work/** blokları aynı listeyi kullanır) | `npx eslint --stdin` ile `src/http/x.ts` ve `src/work/x.ts`: `r.headers['cookie']`, `const h=r.headers; h.cookie`, `reply.header('Set-Cookie',…)` hata verir; `npm run lint` temiz |
| S-08 (INFO) | `session-cookie.ts`: tek `ownValues` tarayıcısı; `sessionCandidates` boş değeri de içerir, `hasSessionCookie` aynı kaynaktan; boş değer belirsizlik sayılır, geçerli oturum değildir (`SID_RE` reddeder) | `session-cookie.test.ts` "S-08": REST ve /mcp Bearer + `tt_sid_7300=` 400 ambiguous_auth; tek başına çerez 401 |
| S-09 (INFO) | `tooManySessionValues` (ham sayı > `MAX_SESSION_VALUES`=4); `api.ts` onRequest'te DB aramasından önce 400 `ambiguous_auth` | `session-cookie.test.ts` "S-09": 5 değer 400, 4 değer 401 |

## Denetim sonrası kalıntılar (internal-auditor, f62af4c, 2026-12-05)

| # | Önem | Konu | Karar |
|---|---|---|---|
| A-1 | LOW | AC-7: enroll'un önceki oturumu iptal etmediği ayrıca test edilmiyor; iptal kodu değişmedi | Kapatıldı (6e78de6) |
| A-2 | INFO | session-cookie.ts yardımcıları tüm başlıkları alıyor; hesaplanmış `headers['host']` lint'ten kaçabilir; kip yalnız config'ten | Kapatıldı (6e78de6) |
| A-4 | INFO | Belirsiz (400) istekte de aday oturumların son görülme zamanı yenilenebilir; 4 değer sınırı bunu sınırlar | Kabul |
| S-10 | INFO | >4 değer → 400, yalnız istemcinin kendini kilitlemesi | Kabul (AppSec) |
| Q-1 | INFO | /mcp'de değer sınırı yok; orada çerez kimlik için kullanılmıyor, DB sorgusu yok | Kabul (QA) |
| A-6 | INFO | Sunucu test takımında bir kez görülen başarısızlık | Tekrarlanmadı: 21fb428 üzerinde 10 tam koşu + 2 karışık sıra koşusu yeşil, son 30 CI koşusunda sunucu testi hatası yok. Şüpheli (doğrulanmadı): test/audit/verify-job.test.ts:122-131 zamanlamaya duyarlı. Tekrarlarsa dosya adı yakalanacak. Kapatıldı (izleniyor). Sertleştirme: ee601b3 (olay döngüsü testi setImmediate sayacıyla belirlenimci; 20 ardışık koşu yeşil) |
| A-7 | INFO | backend-mimarisi.md "passkey; parola yok" ifadesi ADR-0008 ile çelişiyor (0010 öncesi) | Kapatıldı (6e78de6) |
| E2E | INFO | tab-shortcuts.spec.ts:42 main'de de başarısız (0f54708) | Kapsam dışı, ayrı iş |

A-6 (WebKit CI'da yok) çözüldü: 381c263 ile `webkit` projesi CI e2e matrisine eklendi.
