Status: Done (PR #26 merged 2026-12-05, 880f18c)
- İmza: CEO, 2026-12-05, sohbet; A-1, A-2, A-4, A-6 onaylandı
Lane: 2 (AppSec kararı: yerel kip yalnız yapılandırmadan gelir, `config.ts:236,291-297`; istekten değil. İstemci kipi seçemez, yeni güven sınırı yok)
Sensitive area: kimlik doğrulama sınırı (oturum çerezi; giriş/çıkış; CSRF/oturum yenileme)
Unlocks: none

# spec-0010 · Yerel http kipinde oturum çerezi: `Secure`/`__Host-` olmadan (WebKit/Safari girişi çalışsın)

- Tarih: 2026-12-05 · İstek: CEO bulgusu (§1). Bağlam: spec-0009 (REQ-1/2 yerel kip, REQ-3 Origin), ADR-0008 (parola girişi), spec-0001 §20 (Origin + CSRF).
- Kanıt ve katlama tabloları: `docs/kanit/0010-folds.md` (§2 kod kanıtı, §14 tur 1 katlama tablosu).

## Summary

**Sorun.** Playwright WebKit 1.65.1, `npm run dev:http`, `TABTAB_ORIGIN=http://localhost:5186`: parola girişi `POST` 200, WebKit çerezi **saklamaz**, yenilemede `/giris`. `localhost` ve `127.0.0.1` için aynı; Chromium oturumu korur. Sebep: oturum çerezi her zaman `__Host-tt_sid` + `Secure` (`auth/routes.ts:27`, `sessions.ts:9`); WebKit düz `http` sayfada `Secure` çerezi reddeder. **Önerme doğrulandı (probe, ana oturum, 2026-12-05):** yerelde kurulu Playwright WebKit 1.65.1 ile aynı sonuç (POST 200, `context.cookies()` boş, yenilemede `/giris`; iki adreste de).

**Hedef.** Yalnız **yerel kipte** (`config.localMode`, spec-0009 REQ-2) çerez `tt_sid_<port>`, `HttpOnly`, `SameSite=Strict`, `Path=/`, `Secure`/`Domain` yok. **Ağ/https kipi değişmez** (`__Host-tt_sid`, `Secure`). Sunucu yalnız kendi kipinin adını okur (geri düşüş yok).

**Kapsam.** Tek çerez: oturum. CSRF belirteci çerez değil, yanıt gövdesi. `Set-Cookie`: `routes.ts:30` (çağrılar `:69,77,123,144`), `routes.ts:152` (logout), `dev-login.ts:30`. Okuma: `http/api.ts:105`, `mcp/route.ts:56-58`. Oturum "yenileme": önceki oturumu yalnız **parola** (`password-auth.ts:180`) ve **passkey** girişi (`identity.ts:305`) iptal eder; setup-admin (`password-auth.ts:127`), dev-login (`dev-login.ts:29`), kayıt (`identity.ts:253-262`) iptal etmez ve değişmez (§2).

**Çözüm.** Tek kaynak: yeni `auth/session-cookie.ts` + `Config.sessionCookie = { name, secure }` (`localOriginSet` yanında). `COOKIE_NAME` kalkar. Ad `tt_sid_<port>`: aynı makinede iki TabTab aynı `localhost` çerez kabını paylaşır; port eki birbirini çıkış yaptırmaz. Aynı adı birden çok gönderen istek (gölge çerez) her değer denenerek çözülür (REQ-3a).

**Kalıntı risk (§8).** Yerel kipte çerez makinedeki **başka portlara** da gider; oradan ezilebilir (yalnız DoS) ya da, o porttaki uygulama başlıkları yansıtırsa, okunabilir. Güven varsayımı A-1.

**Etki.** `config.ts`, `auth/session-cookie.ts` (yeni), `auth/sessions.ts`, `auth/routes.ts`, `auth/dev-login.ts`, `http/api.ts`, `mcp/route.ts`, `apps/server/eslint.config.js`; testler; e2e `webkit` projesi + test; belgeler. Veri modeli, migration, bağımlılık, env, API sözleşmesi yok.

**Teslim zinciri.** spec-critic ‖ appsec (spec) → CEO imzası → P2 kırmızı → go/no-go → P1 → P2 yeşil → P3 → [qa-engineer ‖ appsec durağı B (kod incelemesi)] → internal-auditor.

## 1. CEO'nun kendi cümleleri (kayıt)

> Playwright WebKit 1.65.1 ile `npm run dev:http`, `TABTAB_ORIGIN=http://localhost:5186`: parola girişi POST 200 döner ama WebKit çerez saklamıyor; yenilemeden sonra giriş formu yine görünüyor. `http://localhost` (kanonik) ve `http://127.0.0.1` için de aynı. Chromium oturumu tutuyor. Oturum çerezi `__Host-tt_sid`, Secure, HttpOnly, SameSite=Strict. CSRF çerezi/belirteci de aynı sorunu yaşayabilir: tüm Set-Cookie yerlerine bak.
> Hedef: yalnız yerel kipte (spec 0009 `config.localMode`) `Secure`'suz ve dolayısıyla `__Host-` önekisiz çerez (örn. `tt_sid`); HttpOnly, SameSite=Strict, Path=/, Domain yok. Ağ/https kipi değişmesin. Sunucu yalnız kendi kipinin çerez adını okusun (öteki adı kabul etme). Logout/clear, CSRF çerezi, başka çerez, oturum yenileme dahil. Başka loopback portundaki saldırgan `Secure`'suz, `__Host-`suz çerezi okuyup ezebilir: değerlendir, kalıntıyı yaz; MCP/ajan yolları. Kanıt: Set-Cookie öznitelikleri için sunucu testleri + e2e harness WebKit koşabiliyorsa Playwright WebKit testi, ajan oturumuyla kanıtlanabilir.

**Yorumum.** (1) Yalnız çerez adı ve `Secure` kipe bağlanır. (2) Ad `tt_sid_<port>` (CEO "örn. `tt_sid`"; port eki çakışmayı önler, A-2). (3) Okuma tarafı da aynı tek kaynaktan gelir; iki ad hiçbir yerde birlikte kabul edilmez.

## 2. Mevcut durum

Tam kod kanıtı tablosu (satır numaralarıyla, test yardımcı adları, ESLint durumu, probe kaydı): `docs/kanit/0010-folds.md` §2. Özet: ad sabit `__Host-tt_sid`+`Secure` (`sessions.ts:9`, `routes.ts:27`); yerel kip bayrağı yalnız `config.ts:236,291-297`; CORS yok; e2e yalnız Chromium; çerez adı 8 test dosyasında sabit. **Probe (ana oturum, 2026-12-05):** Playwright WebKit 1.65.1, `dev:http`, `http://localhost:5186` ve `http://127.0.0.1:5186`: giriş 200, çerez kabı boş, yenilemede `/giris`.

## 3. Gereksinimler (EARS)

- **REQ-1** **Yerel kipte** sunucu oturum çerezini `tt_sid_<port>`, `HttpOnly`, `SameSite=Strict`, `Path=/`, `Max-Age=604800` ile verir; `Secure` ve `Domain` yoktur. `<port>` `TABTAB_ORIGIN` portu; belirtilmemişse `80`.
- **REQ-2** **Ağ kipinde** (spec-0009 REQ-2: yerel kip dışı her şey) bugünkü gibi `__Host-tt_sid`, `Secure`, `HttpOnly`, `SameSite=Strict`, `Path=/`, `Max-Age=604800`, `Domain` yok.
- **REQ-3** Sunucu çerezi yalnız **kendi kipinin adıyla** okur. Öteki kipin adı (`__Host-tt_sid` yerelde; `tt_sid_*` ağda) ve başka port eki (`tt_sid_7301`, yapılandırma 7300 iken) yok sayılır: kimlik yok → `401`.
- **REQ-3a** Kendi adı istekte birden çok kez gelirse (örn. `Path=/api` gölgesi, `Domain=localhost` çerezi) her değer denenir: tam bir geçerli oturum → o oturum; sıfır → `401`; birden çok geçerli → `400 ambiguous_auth`.
- **REQ-4** `POST /auth/logout` yalnız **mevcut kipin** adını, aynı öznitelik kümesiyle (`Path=/`, `Secure` yalnız ağ kipinde) `Max-Age=0`/geçmiş `Expires` ile siler; oturum iptal edilir. Öteki kipin adı silinmez (A-4).
- **REQ-5** Oturum çerezi dışında `Set-Cookie` yoktur; CSRF belirteci yanıt gövdesindedir.
- **REQ-6** Her yeni oturum (parola, passkey, kurulum, kayıt, dev-login) yeni rastgele kimlik alır ve çerez **aynı ad/öznitelikle yeniden verilir**. Önceki oturumu yalnız parola girişi ve passkey girişi iptal eder (bugünkü); setup-admin, dev-login, kayıt iptal etmez (değişmez).
- **REQ-7** Bearer ile birlikte **kendi kipinin** adıyla çerez → `400 ambiguous_auth` (REST ve `/mcp`); öteki kipin adı tetiklemez.
- **REQ-8** Çerez kararı tek yerden (`config.sessionCookie`, `auth/session-cookie.ts`); `session-cookie.ts` istek başlığı/şema/ana makine okumaz; `__Host-` öneki `Secure` olmadan, `tt_sid_*` `Secure` ile verilmez.
- **REQ-9** WebKit'te yerel kipte `http://localhost:<port>` ve `http://127.0.0.1:<port>` üzerinden parola girişi sonrası yenilemede oturum sürer; çıkış çerezi siler, yenilemede giriş formu görünür.
- **REQ-10** Chromium e2e takımı değişmeden geçer.

## 4. Ekran durumları

Yeni ekran yok; görünür davranış: WebKit/Safari'de yerel girişin işlemesi. Giriş ekranı durumları (boş, yükleniyor, hata, başarı) değişmez; yetkisiz = `401`/giriş formu (AC-4, AC-10). Metin değişikliği yok (`ux-writer` gerekmez).

## 5. Teknik karar (alternatifler)

| Seçenek | Karar |
|---|---|
| **A. Kipe bağlı ad + `Secure` (yerel `tt_sid_<port>` `Secure`'suz; ağ bugünkü)**: WebKit çalışır, ağ kipi aynen, tek kaynak; yerelde `__Host-` Path/Domain sabitlemesi yok | **Seçildi** |
| B. `__Host-`+`Secure` korunur, WebKit'in kabulü beklenir: tarayıcı kuralı, düzelmez | Reddedildi |
| C. Yerelde https (mkcert): son kullanıcıya kurulum, spec-0009 "env düzenlemesi yok" ilkesine ters | Reddedildi |
| D. Her yerde `Secure`'suz `tt_sid`: ağ/https kipi zayıflar | Reddedildi |
| E. İki adı da kabul et: düşürme/gölge saldırısı, CEO "kabul etme" dedi | Reddedildi |
| F. Ad sabit `tt_sid` mi `tt_sid_<port>` mi: port eki iki yerel TabTab'ın birbirini çıkış yaptırmasını önler | **`tt_sid_<port>`** (A-2) |

**Tasarım.** `auth/session-cookie.ts`: saf `sessionCookiePolicy(origin, localMode) → { name; secure }`; `issue(reply, config, id)`, `clear(reply, config)`; `sessionCandidates(header, name): string[]` (ham `cookie` başlığını `;` ile böler, `i = p.indexOf('=')`, `i > 0 && p.slice(0, i).trim() === name` ise değeri alır; `cookie` paketi yeni import edilmez) ve `hasSessionCookie`. `setCookie`/`clearCookie` yalnız burada. `api.ts:105` `request.cookies[...]` yerine `sessionCandidates(request.headers.cookie, config.sessionCookie.name)`: 0 aday → kimlik yok; her aday `sessions.authenticate` (`api.ts:127`) ile denenir (REQ-3a); `mcp/route.ts` `hasCookie` = `hasSessionCookie` (ad `=` ile biter: `tt_sid_5186` ≠ `tt_sid_51860`). `Config` yeni alan zorunlu: `Pick<Config,…>` test sahteleri güncellenir.

## 6. Veri ve API sözleşmesi

- Veri modeli, migration, env, gövde: **değişmez**; hata kodları aynı (`401 unauthenticated`, `400 ambiguous_auth`).
- `Set-Cookie: tt_sid_<port>=<43 kr b64url>; Max-Age=604800; Path=/; HttpOnly; SameSite=Strict` (yerel) | `__Host-tt_sid=…; Max-Age=604800; Path=/; HttpOnly; Secure; SameSite=Strict` (ağ). Silme: aynı ad/öznitelikler + `Expires=Thu, 01 Jan 1970 00:00:00 GMT`.
- OpenAPI `cookieAuth.name` (`openapi.ts:79`) ağ adını belgeler; **üretilmiş `openapi.json` değişmez**; yerel ad kılavuzda (A-5). Ad deseni: `^(__Host-tt_sid|tt_sid_[0-9]{1,5})$`.

## 7. Notlar (davranış değişikliği yok)

- Mevcut yerel kullanıcılar **bir kez yeniden giriş yapar** (eski `__Host-tt_sid` sunucuda yok sayılır; tarayıcıda süresi dolana dek durur, zararsız; A-4).
- **Kip değişince açık oturumlar geçerli kalır (boşta 12 sa); kip değiştiren kullanıcıya tüm oturumları kapatması önerilir (kılavuz).**
- Passkey/WebAuthn, Origin/Host (spec-0009 REQ-3, REQ-6), CSRF, hız sınırı değişmez. `localhost` ve `127.0.0.1` ayrı çerez kabı (tarayıcı kuralı): ayrı oturum.
- Ajan/MCP Bearer kullanır; çerez kimlik sayılmaz, yalnız `ambiguous_auth` kipin adına bakar (REQ-7).

## 8. Tehdit modeli

| Tehdit | Savunma / değerlendirme |
|---|---|
| WebKit'te oturum kurulamaması | REQ-1, AC-10..12 |
| `Secure` kalkınca çerez düz `http`'de gider | Yerel kipte şema zaten `http:`; trafik loopback'ten geçer. LAN adresi Origin reddi alır (spec-0009 REQ-3), orada çerez hiç verilmez. Ağ kipi `__Host-`+`Secure` aynı (AC-2). |
| Başka **portlu uygulama** çerezi alır (çerezler port yalıtımsız) | **Bugün de geçerli** (Chromium/Firefox `localhost`'a `Secure` çerezi gönderir; önek port değil Domain/Path korur). **Yerel kip güven varsayımı yalnız süreçleri değil, bu makinede herhangi bir loopback portunda sunulan her web uygulamasını (ve onun XSS'ini) kapsar; bu uygulamalardan biri istek başlıklarını yansıtıyorsa oturum çalınabilir. Chromium/Firefox'ta bugün de böyle; WebKit için yeni.** Savunma yok, tasarım gereği (A-1). Ağ kipinde yok. |
| Başka porttaki **sayfa** çerezi okur | `HttpOnly`: JS okuyamaz. Yanıt çapraz kaynak okunamaz (CORS yok); yazma isteği Origin port eşitliği (spec-0009 REQ-3) + CSRF ile reddedilir. |
| Başka porttaki sayfa çerezi **gölgeler/ezer** (`tt_sid_7300=x; path=/api`, `Domain=localhost`; `*.localhost` alt alanı `Domain=localhost` ile çerez tossalayabilir) | Gölge ayrı çerez olarak gelir: REQ-3a değerleri tek tek dener, gerçek oturum bulunur (AC-4). Aynı ad+`Path=/`+aynı çerez kabı ile **üzerine yazma** gerçek çerezi değiştirir: giriş döngüsü, **yalnız DoS**; kurtarma kılavuzda ("site verisini temizle"). Ağ kipinde `__Host-` engeller. |
| Oturum sabitleme | **İmkânsız**: kimlikler yalnız sunucuda 32 bayt rastgele üretilir (`sessions.ts:38-39`), DB'de yalnız özet; istemci değeri hiç benimsenmez, planted değer yok/geçersiz → `401`. (Önceki iptal yalnız parola/passkey girişinde, REQ-6; sabitleme savunması buna dayanmaz.) |
| İki kipin adını karıştırma / düşürme | REQ-3: öteki ad kabul edilmez; REQ-7 yalnız kendi adına bakar. |
| Ad tahmini | Ad gizli değil; güvenlik değerde (256 bit). |
| Silmede öznitelik uyuşmazlığı | REQ-4: verme ile silme aynı kaynaktan; AC-6. |
| `COOKIE_NAME` unutulmuş yer / sunucunun istekten kip türetmesi | Dışa aktarım kalkar + ESLint (AC-9); `session-cookie.ts` istek/protokol/ana makine okumaz, `X-Forwarded-Proto`/`Host` etkisiz (AC-2). |

**Kalıntı riskler.** (1) Port yalıtımsızlığı (okuma, A-1 güven varsayımı; `__Host-` ile de vardı). (2) Üzerine yazma DoS, LOW. (3) Başka porttan `GET /api/v1/me` CSRF belirtecini döndürür (yalnız DoS) ve `GET /dev/login` login-CSRF'i (yalnız dev): ikisi de mevcut, bu spec değiştirmez. Hiçbiri ağ kipinde yok.

Sensitive area: kimlik doğrulama sınırı. Lane 2 (yeni güven sınırı yok: kip yalnız yapılandırmadan; ağ kipi bayt bayt aynı); `appsec` iki durak: spec (kapı) ve kod incelemesi (durak B, qa-engineer ile paralel); yeni sınır bulursa Lane 3.

## 9. Kabul ölçütleri ve test haritası

Sunucu testleri `apps/server/test/auth/` (vitest, `identityEnv`; yerel `TABTAB_ORIGIN=http://localhost:7300`, ağ `https://tabtab.home.arpa`). `Set-Cookie` **ham başlık dizesi** + `r.cookies` birlikte denetlenir. Yardımcılar: `identityEnv().passwordLogin/setupAdmin/enroll(auth)/login(auth)`, `FakeAuthenticator` (`auth.assertion(challenge)`), ajan Bearer `mcpEnv().agent(name, scopes).token`, ham `m.raw(headers)`.

| # | Ölçüt | Test |
|---|---|---|
| AC-1 | Yerel: `Set-Cookie` her verme noktasında (`/auth/setup-admin`, `/auth/login`, `/auth/register/verify` oturumlu (`env.enroll`), `/auth/login/verify` (`env.login(auth)`), `POST`+`GET /dev/login`) tam **bir** çerez; ad `tt_sid_7300`; `HttpOnly`, `SameSite=Strict`, `Path=/`, `Max-Age=604800` var; `Secure`, `Domain`, `__Host-` yok. `http://127.0.0.1:5186` → `tt_sid_5186`; `http://localhost` → `tt_sid_80`. | `test/auth/session-cookie.test.ts` (yeni) |
| AC-2 | Ağ (`https://tabtab.home.arpa`, `https://localhost:7300`, `http://tabtab.lan:7300`, `http://127.0.0.1.evil.test:7300`): aynı noktalarda `__Host-tt_sid`; `Secure`, `HttpOnly`, `SameSite=Strict`, `Path=/`, `Max-Age=604800`; `Domain` yok. (`/dev/login` `NODE_ENV=development` + loopback `HOST` ister, `dev-login.ts:15-18`; ağ sınaması `https://tabtab.home.arpa` + `HOST=127.0.0.1`.) **Ek:** ağ kipi sunucuya `Host: localhost:7300`, `X-Forwarded-Proto: http`, `Origin: http://localhost:7300` ile giriş → `Set-Cookie` yine `__Host-tt_sid; Secure`. | `session-cookie.test.ts` |
| AC-3 | `config.sessionCookie`: `http://localhost:7300`, `http://127.0.0.1:5186`, `http://[::1]:7300`, `http://localhost` → (`tt_sid_7300`/`_5186`/`_7300`/`_80`, false); `https://localhost:7300`, `http://192.168.1.5:7300`, `http://127.0.0.2:7300`, `https://tabtab.home.arpa` → (`__Host-tt_sid`, true). Ad deseni (§6); değişmez `name.startsWith('__Host-') ⇔ secure`. | `test/config.test.ts` + `session-cookie.test.ts` |
| AC-4 | Yalnız kendi ad: yerel sunucuda geçerli değer `__Host-tt_sid` ile `GET /api/v1/me` → `401`; `tt_sid_7301` → `401`; `tt_sid_7300` → `200`. Ağ sunucusunda `tt_sid_7300` → `401`, `__Host-tt_sid` → `200`. **REQ-3a** (ham çift `cookie` başlığı, `identityEnv().app.inject`; yerel): `tt_sid_7300=<geçersiz>; tt_sid_7300=<geçerli>` (planted `Path=/api` gölgesi tarayıcıda böyle gelir) → `200`; iki geçersiz → `401`; iki geçerli (iki ayrı `passwordLogin`) → `400 ambiguous_auth`. | `session-cookie.test.ts` |
| AC-5 | `ambiguous_auth`: Bearer + **kendi** adıyla çerez → `400` (`/api/v1/*` ve `/mcp`); Bearer + **öteki kipin** adı → `400` değil. Ayrıştırma: `tt_sid_7300 =v` (ad sonrası boşluk) kendi ad sayılır → `400`; `tt_sid_73000=v`, `x_tt_sid_7300=v`, `=v`, `tt_sid_7300` (eşitliksiz) tetiklemez. `transport.test.ts:21-22` yeni adla; yerel+ağ. | `test/mcp/transport.test.ts` + `session-cookie.test.ts` |
| AC-6 | `POST /auth/logout` (oturum + CSRF + Origin): `204`; `Set-Cookie` aynı ad, `Path=/`, `Max-Age=0`/geçmiş `Expires`, boş değer; yerelde `Secure` ve `__Host-` yok, ağda `Secure` var; eski değerle `GET /me` → `401`. `identity.test.ts:141` kalıbı iki kip. | `session-cookie.test.ts` + `identity.test.ts` |
| AC-7 | REQ-6: mevcut çerezle ikinci parola girişi ve passkey girişi (`previous` ile) → yeni `Set-Cookie` aynı ad/öznitelik, değer farklı, eski değerle `/me` → `401`, yeni `200`; `setupAdmin`, `/dev/login`, `enroll` önceki oturumu **iptal etmez** (eski değer `200` kalır). Yerel + ağ. | `session-cookie.test.ts` |
| AC-8 | Giriş yanıtı = 1 çerez, `/me` = 0, logout = yalnız silme; CSRF belirteci gövdede (`csrfToken`); adı `csrf` içeren çerez yok. | `session-cookie.test.ts` |
| AC-9 | Tek yer, **ESLint `no-restricted-syntax`** (`apps/server/eslint.config.js`, yeni blok `src/**/*.ts`, ignore `src/auth/session-cookie.ts`; `src/work/**` bloğuna da yinelenir, sonraki blok öncekini ezer): `CallExpression[callee.property.name=/^(setCookie\|clearCookie)$/]`, `Identifier[name='COOKIE_NAME']`, `MemberExpression[property.name='cookies']`, `MemberExpression[object.property.name='headers'][property.name='cookie']`. `session-cookie.ts` için ayrı blok: `request`/`req` üyeleri, `protocol`, `hostname`, `host`, `x-forwarded-*` yasak; `cookie` paketi import yasak (`no-restricted-imports`). `eslint` yeşil; yasak desenli geçici dosya kırmızı. Metin taraması `test/auth/cookie-sites.test.ts` yalnız ek. | `npx eslint` + `tsc -b` (+ yeni test) |
| AC-10 | **WebKit**, yerel kip, `E2E_ORIGIN`: `loginViaUi` (200 yanıtı beklenir) → kabuk (`Hesap`) görünür; `context.cookies()` içinde `tt_sid_<port>`, `httpOnly: true`, `secure: false`, `sameSite: 'Strict'`, `path: '/'`; `page.reload()` sonrası kabuk, giriş formu yok; `page.request.get('/api/v1/me')` → 200. | `e2e/tests/webkit/session-cookie.spec.ts` (yeni) |
| AC-11 | Aynısı `127.0.0.1`: URL `E2E_ORIGIN`'den (`new URL`, `hostname='127.0.0.1'`) türetilir; `browser.newContext({ baseURL })` taze bağlam, `storageState` yok; origin `loginViaUi(page, creds, origin)` üçüncü parametresine geçer (mutlak `goto`). | aynı |
| AC-12 | WebKit çıkış: menüden Çıkış → `tt_sid_<port>` çerez kabında yok, `reload` → giriş formu, `GET /api/v1/me` → 401. **A-3 kanıtı** (yerelde `Secure`'suz silme çalışır). | aynı |
| AC-13 | **Önce kırmızı**, sıra §10: P2 testi + config, P1 olmadan ana başta koşar; kırmızı **yalnız** "giriş `POST` 200 **ve** `context.cookies()`'te `tt_sid_<port>` yok (kap boş)" ise sayılır (locator zaman aşımı/başka hata sayılmaz); komut, 200 kanıtı, çerez listesi `docs/kanit/0010-red.md`'ye. Değilse **dur** (no-go, A-7). P1 sonrası aynı komut yeşil. | `npx playwright test --project=webkit` (e2e/) |
| AC-14 | Regresyon: `harness/bin/check --fast` yeşil; tam `check` PR başında bir kez; Chromium e2e (`--project=chromium --project=mobile`, özellikle `mcp-transport.spec.ts`, `sign.spec.ts`) yeşil; `logger.test.ts` değişmez. | `check`, e2e |
| AC-15 | Belgeler (ADR-0008 satır 13, `backend-mimarisi.md:221`, `kilavuz/api-anahtarlari.md:53`): metinde `tt_sid_<port>` ve `__Host-tt_sid` geçer; `grep -n "__Host-tt_sid"` çıktısındaki **her satır** "ağ kipi" içerir. Kılavuz ayrıca: S-01 güven cümlesi (§8 kalın cümle, aynen), S-05 cümlesi (§7), kurtarma ("giriş döngüsünde tarayıcıda `localhost` site verisini temizle") ve port eki açıklaması. | `grep` (qa-engineer) |

Tümü ajan oturumuyla kanıtlanabilir (vitest + yerelde kurulu Playwright WebKit). WebKit kurulamaz/açılamazsa AC-10..13: **"toolchain not installed"** bildirilir, durulur; Chromium ya da başka ikame yok. CI kapsamı A-6.

## 10. Work packets

Sıra: **P2 kırmızı** (AC-13) → go/no-go (ana oturum) → **P1** → **P2 yeşil** → **P3**.

| # | Paket | Dosyalar | AC | Bağımlılık |
|---|---|---|---|---|
| P1 | Sunucu: tek çerez kaynağı | `config.ts`, `auth/session-cookie.ts` (yeni), `auth/sessions.ts`, `auth/routes.ts`, `auth/dev-login.ts`, `http/api.ts`, `mcp/route.ts`, `apps/server/eslint.config.js`; testler `test/auth/session-cookie.test.ts`, `cookie-sites.test.ts` (yeni), `test/auth/env.ts`, `identity.test.ts`, `password-auth.test.ts`, `dev-login.test.ts`, `test/api/validation.test.ts`, `test/events/sse.test.ts`, `test/mcp/transport.test.ts`, `test/config.test.ts` | AC-1..AC-9 | P2 kırmızı + go |
| P2 | E2E WebKit | `e2e/playwright.config.ts` (`webkit` projesi `devices['Desktop Safari']`, `testMatch: /webkit\/.*\.spec\.ts/`; `chromium` `testIgnore`'a `/webkit\//`; yorum `:22`), `e2e/support/admin.ts` (`loginViaUi` opsiyonel `origin`), `e2e/tests/webkit/session-cookie.spec.ts` (yeni), `docs/kanit/0010-red.md` | AC-10..AC-13 | kırmızı: yok; yeşil: P1 |
| P3 | Belgeler | ADR-0008, `docs/mimari/backend-mimarisi.md`, `docs/kilavuz/api-anahtarlari.md` | AC-15 | P1 |

≈ 23 dosya: **büyük iş** (>8 dosya); dosya kümeleri ayrık; kırmızı adım P1'e bağımlı olmadığı için P2 önce. Bölme kararı `delivery-manager` + ana oturum (Type 2). `harness/` yolu yok, kilitli yol yok. Model `sonnet`. Bütçe (dosya başına 15, en az 20): P1 ≈ 18 dosya → 270; P2 4 → 60; P3 3 → 45.

## 11. Teslim ve geri alma

Yerel/kendi sunucu TabTab; altyapı değişikliği yok. Ağ kipi çerezi **bayt bayt aynı**. Doğrulama: mühendis → `qa-engineer` ‖ `appsec` (durak B, kod) → `internal-auditor`. Geri alma: commit'i geri al; veri/migration/env yok; yerel kullanıcılar bir kez daha giriş yapar.

## 12. Varsayımlar (CEO düzeltebilir)

- A-1 Yerel kip = tek kullanıcılı, **bu makinede loopback portunda sunulan her web uygulamasının (ve XSS'inin) güvenilir olduğu** makine. Yerel kip güven varsayımı yalnız süreçleri değil, bu makinede herhangi bir loopback portunda sunulan her web uygulamasını (ve onun XSS'ini) kapsar; bu uygulamalardan biri istek başlıklarını yansıtıyorsa oturum çalınabilir. Chromium/Firefox'ta bugün de böyle; WebKit için yeni. Paylaşımlı makinede ağ kipi (https) önerilir.
- A-2 Yerel ad `tt_sid_<port>` (CEO "örn. `tt_sid`"). Sabit `tt_sid` istenirse yalnız `sessionCookiePolicy` ve AC-1/3 değişir.
- A-3 Silme çerezi yerelde `Secure`'suz gönderilir; tarayıcı davranışı AC-12 ile kanıtlanır.
- A-4 Eski `__Host-tt_sid` ve öteki kipin çerezi temizlenmez (okuma yok = geri düşüş yok); bir kez yeniden giriş.
- A-5 `openapi.json`/`openapi.ts` `cookieAuth.name` ağ adı kalır; yerel ad kılavuzda.
- A-6 WebKit e2e **yerel** kanıt (`--project=webkit`); CI'ya `playwright install webkit` + iş eklemek ayrı (`ci.yml:103`; devops, CEO kararı). Regresyonu CI'da sunucu testleri (AC-1..9) korur.
- A-7 WebKit'in `Secure` reddi probe ile doğrulandı (§2); AC-13 bunu repoda yeniden üretir. Kırmızı değilse P1 başlamaz, ana oturuma dönülür (Type 1).
- A-8 Çerez ömrü (`Max-Age=604800`), boşta süre (12 sa), CSRF, Origin/Host değişmez.

## 13. Açık sorular

Yok. **A-1, A-4, A-6 CEO tarafından imzada onaylanır** (itiraz yoksa imza ile geçerli olur).
