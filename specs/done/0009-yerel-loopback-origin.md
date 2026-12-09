Status: Done (PR #22 merged 2026-12-05, 94bb07d)
- İmza: CEO, 2026-12-05, sohbet
- AC-9 düzeltmesi (422 → 401 unauthenticated) CEO onayı: 2026-12-05, sohbet.
Lane: 2
Sensitive area: kimlik doğrulama sınırı (CSRF / Origin denetimi; oturum açma)
Unlocks: none

# spec-0009 · Yerel kullanımda Origin farkı: loopback adreslerini kabul et, yanlış adreste yol göster

- Tarih: 2026-12-05 · İstek: CEO (aşağıda kendi cümleleriyle).
- Numara: son spec `_yerel/belgeler/specs/spec-0008-tasima-paketi.md`; bu spec 0009 (A-1).
- Bağlam: ADR-0008 parola girişi, ADR-0002 kimlik/WebAuthn, spec-0001 §20 (Origin + CSRF).

## Summary

**Sorun.** `http://127.0.0.1:7300` ile açılan TabTab'da giriş "İstek kaynağı kabul edilmedi." ile düşer: sunucu `TABTAB_ORIGIN=http://localhost:7300` ile **tam eşitlik** arar (`apps/server/src/http/api.ts:128`). Son kullanıcı giriş öncesi ayar yapamaz.

**Hedef (sınırlı).** Origin denetimi, yerel kipte aynı portun üç loopback yazımını kabul eder. Spec yalnız **Origin/Host denetimini** değiştirir; tarayıcının `__Host-` `Secure` çerezini `http://127.0.0.1` / `http://[::1]` üzerinde kabul edip etmediği bu spec'in kanıtı değildir (§8, A-4).

**Çözüm.**
1. Yerel kipte (`TABTAB_ORIGIN` = `http://` + `localhost`/`127.0.0.1`/`[::1]`) aynı **port** üzerindeki üç loopback yazımı Origin olarak kabul edilir; ham `Host` başlığı da aynı üç addan biri + aynı port olmalıdır (DNS rebinding). Ağ/https kipi bugünkü gibi **tam eşitlik**.
2. Uyuşmazlıkta giriş, kurulum (süper admin) ve kurtarma ekranları doğru adresi gösterir: "Bu sayfayı http://localhost:7300 adresinden açın". Bağlantı yalnız sayfa zaten loopback adresindeyse verilir; aksi halde düz metin. Adres yalnız yerel kipte, kimliksiz `GET /auth/status` yanıtında `canonicalOrigin` olarak döner.

**Kararlar.** Yönlendirme yok (§5). Passkey kuralları değişmez (§7). `/mcp` Origin denetimi değişmez. Origin/Host denetimi tarayıcı dışı istemciye karşı savunma değildir.

**Etki.** Sunucu: `config.ts`, yeni `http/origin.ts`, `api.ts`, `auth/routes.ts`; sözleşme: `api-contract/src/system.ts`; web: ortak kanca + bildirim bileşeni (yeni), `LoginPage.tsx`, `setup/panels.tsx` (AdminPanel), `CodeFlowPage.tsx`, `repo/types.ts`, `messages.ts`. Yeni bağımlılık, veri modeli, migration yok.

**Work packets.** §10. Lane 2: spec-critic ‖ appsec → CEO imzası → mühendis → qa-engineer → internal-auditor.

## 1. CEO'nun kendi cümleleri (kayıt)

> Giriş "İstek kaynağı kabul edilmedi." ile düşüyor (sunucu 403 `origin`): tarayıcı Origin'i `TABTAB_ORIGIN`'den farklı olduğunda, örn. `TABTAB_ORIGIN=http://localhost:7300` iken `http://127.0.0.1:7300` açınca ya da farklı portta.
> 1. Yerel erişim "sadece çalışmalı": sunucu yerel kipteyse (TABTAB_ORIGIN ana makinesi localhost/loopback) aynı portta her loopback yazımını (localhost, 127.0.0.1, [::1]) kabul et; son kullanıcı env düzenlemesin. Asla loopback dışına genişletme; https/ağ kipi katı kalsın. DNS rebinding (Host da loopback olmalı) ve WebAuthn rp.id etkisini (passkey localhost'a bağlı) düşün, not et.
> 2. Son kullanıcı girişten önce hiçbir şey ayarlayamaz; hata eyleme dönük olmalı: beklenen adresi göster ("Bu sayfayı http://localhost:7300 adresinden açın") bağlantıyla ve/veya loopback uyuşmazlığını kanonik origin'e yönlendir. Giriş öncesi yapılandırılmış origin'i göstermenin kabul edilebilir olup olmadığına karar ver (yerel kipte gizli değil; gerekçelendir).

**Yorumum.** (1) Origin denetimini yerel kipte "aynı port + loopback adı kümesi" olarak gevşet, başka hiçbir şeyi gevşetme. (2) Doğru adresi göster; yönlendirme yerine bağlantı (§5).

## 2. Mevcut durum (kanıt)

Tablo taşındı: `docs/kanit/0009-folds.md` (bölüm 2, kod kanıtı file:line; repo-göreli yol).

## 3. Gereksinimler (EARS)

- **REQ-1** Sunucu **yerel kipte** ise, yazma isteğinin `Origin` başlığı `http://localhost<:port>`, `http://127.0.0.1<:port>` ya da `http://[::1]<:port>` ve ham `Host` bu üç addan biri + aynı port olduğunda Origin denetimi geçer. `<:port>` `TABTAB_ORIGIN` portudur; **port 80'de portsuz biçim** kullanılır (`:80` yazımı kabul edilmez).
- **REQ-2** **Yerel kip**: `TABTAB_ORIGIN` şeması `http:` **ve** ana makine tam olarak `localhost`, `127.0.0.1` ya da `[::1]`. Diğer her şey (https, LAN adı/IP, `127.0.0.2`, `*.localhost`) **ağ kipi**: tam eşitlik (bugünkü davranış).
- **REQ-3** Yerel kipte bile farklı port, şema, loopback dışı ana makine, `Origin: null`, eksik Origin, yanlış/eksik `Host`, çok değerli (tekrarlı ya da virgüllü) `Origin`/`Host` → `403 origin`.
- **REQ-4** `Origin` tam olarak `config.origin` ise davranış değişmez (ek `Host` denetimi yok; §8 kalıntı risk).
- **REQ-5** CSRF belirteci ve `/auth/*` Origin zorunluluğu değişmez; kabul edilen loopback yazımı CSRF'i atlamaz.
- **REQ-6** WebAuthn doğrulaması değişmez: `clientData.origin` yalnız `config.origin` ile eşit.
- **REQ-7** Kimliksiz `GET /auth/status` yerel kipte `canonicalOrigin` (= `config.origin`) taşır; ağ kipinde alan **yoktur**.
- **REQ-8** Giriş, süper admin oluşturma (`/baslangic` admin adımı) ve kurtarma ekranında istek `code === 'origin'` ile dönerse ve `canonicalOrigin` biliniyorsa ekran "Bu sayfayı `<canonicalOrigin>` adresinden açın" gösterir. Sayfa ana makinesi loopback ise metin `canonicalLink` bağlantısını içerir; değilse bağlantı yoktur ve metin "Sunucuya yalnız kendi makinesinden localhost ile erişilebilir" olur.
- **REQ-9** `canonicalOrigin` bilinmiyorsa (ağ kipi) ekran bugünkü "İstek kaynağı kabul edilmedi." metnini gösterir, bağlantısız.
- **REQ-10** `canonicalOrigin` ana makinesi `localhost` ise, `location.origin` ≠ `canonicalOrigin` ise ve passkey girişi sunuluyorsa ekran passkey için kanonik adresi önerir (bağlantı kuralı REQ-8); parola girişi sürer. Canonical ana makine IP ise (`127.0.0.1`, `[::1]`) ipucu gösterilmez (IP `rpId` kullanılamaz, §7).
- **REQ-11** Sunucu istemciden gelen Origin/Host değerini yanıta yansıtmaz; yönlendirme yapmaz.
- **REQ-12** Yerel kip Host denetimi yalnız ham `request.headers.host` değerine bakar; `request.hostname`, `X-Forwarded-Host`, `Forwarded` ve vekil ayarı karara girmez.

## 4. Ekran durumları

Kapsam: `/giris` (LoginPage), `/baslangic` admin adımı (`AdminPanel`), `/kurtarma` (RecoveryPage). `baslangic/aktarim` ve `baslangic/penpot` kapsam dışı: oturumlu yazma yaparlar, çerez ana makineye özgü; oturumsuz kullanıcı önce yukarıdaki üç ekranı görür; `/auth/*` dışı oturumsuz istekte Origin denetimi yoktur (`api.ts:127`).

| Durum | Davranış |
|---|---|
| Boş / ilk açılış | Değişmez. |
| Yükleniyor | `auth/status` gelene dek bildirim yok; form kullanılabilir. |
| `code==='origin'`, `canonicalOrigin` var, sayfa loopback | `role="alert"`: "Bu sayfayı http://localhost:7300 adresinden açın." + bağlantı. |
| `code==='origin'`, `canonicalOrigin` var, sayfa loopback değil ya da `canonicalLink` null | `role="alert"`: "Sunucuya yalnız kendi makinesinden localhost ile erişilebilir"; bağlantı yok. |
| `code==='origin'`, `canonicalOrigin` yok | "İstek kaynağı kabul edilmedi." (bağlantısız). |
| Başarı / 401 / diğer hatalar | Değişmez (`r.reason` aynen). |
| Passkey, canonical `localhost`, `location.origin` ≠ canonical | Düğme altında tek satır ipucu (+ bağlantı yalnız sayfa loopback ise); düğme kalır. |
| Passkey, canonical ana makine IP | İpucu yok. |

Metin sahibi `ux-writer` (anahtarlar `auth.origin_mismatch`, `auth.origin_mismatch_remote`, `auth.passkey_wrong_host`). Karar dalı mesaj metnine değil `Result.code === 'origin'` değerine bağlıdır.

## 5. Teknik karar (alternatifler)

| Seçenek | Artı | Eksi | Karar |
|---|---|---|---|
| **A. Yerel kipte loopback kümesi + ipucu** | Env düzenlemesi yok; küçük değişiklik | Sunucu yerel kipte üç Origin tanır | **Seçildi** |
| B. `308` ile kanonik origin'e yönlendir | Tek adres | Giriş POST; farklı port başka dinleyici; çerez ana makineye özgü; Host'a güvenen yeni davranış | Reddedildi |
| C. Origin denetimini kaldır | Basit | CSRF savunması gider | Reddedildi |
| D. Yalnız metni iyileştir | En küçük | "Sadece çalışsın" karşılanmaz | Reddedildi |

`canonicalOrigin` `GET /auth/status`'a konur, `403` Problem gövdesine değil: `Problem` `strictObject` (`errors.ts:66`), gövde her rotada ortak.

**Tasarım (sınır).** `config.ts` yerel kipi bir kez hesaplar (`localOrigins`, `localHosts`; ağ kipinde tek elemanlı/boş). Saf `originAccepted(config, originHeader, hostHeader)` (`http/origin.ts`, yeni) `api.ts:128`'in yerine geçer: önce tam eşitlik, değilse aşağıdaki kurallar. MCP dokunulmaz.

**Normalizasyon (kesin).** Girdi ham `request.headers.origin`/`host` (REQ-12). Çözümleme yok (`new URL`, `endsWith`, `includes` yok); yalnız küme üyeliği, değer **kırpılmaz**:
- `typeof !== 'string'` (eksik ya da dizi) → red. Virgül, boşluk, `@`, `/`, `?`, `#`, ASCII dışı içeren değer kümede olmadığından red.
- **Origin**: büyük/küçük harf **duyarlı** tam eşitlik; izinli `http://localhost`, `http://127.0.0.1`, `http://[::1]` + `:<port>` (port 80'de ek yok). `HTTP://localhost:7300`, `http://LOCALHOST:7300` red (tarayıcı küçük harf üretir).
- **Host**: önce `toLowerCase()`, sonra tam eşitlik; izinli `localhost`, `127.0.0.1`, `[::1]` + `:<port>` (port 80'de portsuz). `LOCALHOST:7300` kabul; `localhost.:7300`, `localhost:7300/x`, `user@localhost:7300`, `localhost:80` (port 80'de) red.
- Tekrarlı başlık: Node'un birleştirdiği virgüllü değer kümede yok → red; ayrıştırıcı 400 verirse de kabul olmaz.

## 6. Veri ve API sözleşmesi

- `GET /api/v1/auth/status` → `AuthStatus` (`system.ts:83`): mevcut üç alan + **yeni** `canonicalOrigin?: string` (`z.url()` + `new URL(u).origin === u` + `http:`/`https:`). Yalnız yerel kipte dolu, aksi halde anahtar yok. Hız sınırı, `no-store`, `auth: 'public'` aynı.
- **Web tipi**: `repo/types.ts` `AuthStatus`'a `canonicalOrigin?: string` eklenir (elle yazılı; `http.test.ts:214` `toEqual` beklentisi alan yokken değişmez).
- `403 origin` Problem gövdesi, yeni ortam değişkeni: yok. Hata kodu sahibi sunucu (`origin`); metin sahibi web.
- **Yeni web dosyaları**: `features/auth/useAuthStatus.ts` (kanca: `repo.auth.status()` bir kez → `AuthStatus | null`), `features/auth/originNotice.tsx` (`canonicalLink`, `isLoopbackPageHost`, `<OriginNotice code canonicalOrigin />`).
- **`canonicalLink(canonicalOrigin, pathname)`**: `p = '/' + pathname.replace(/^\/+/, '')`; `u = new URL(p, canonicalOrigin)`; `u.origin !== canonicalOrigin` ise `null`; yoksa `u.origin + u.pathname` (arama ve parça **atılır**). `/giris` → `http://localhost:7300/giris`. `pathname` = `window.location.pathname` (`BrowserRouter`, basename yok). Ek: `^https?://` doğrulaması. `isLoopbackPageHost`: `window.location.hostname` ∈ {`localhost`, `127.0.0.1`, `[::1]`, `::1`}.

## 7. WebAuthn / rp.id notu (davranış değişikliği yok)

Yerel kipte passkey `rpId` = `localhost`; tarayıcı `127.0.0.1`/`[::1]` sayfalarında bunu reddeder (`SecurityError`). **Parola girişi** üç adreste çalışır, **passkey** yalnız kanonik adreste; sunucu bunu gevşetmez (`webauthn.ts:102`). `TABTAB_ORIGIN=http://127.0.0.1:7300` ise `rpId=127.0.0.1` (IP, passkey zaten çalışmaz; mevcut durum) ve ipucu gösterilmez (REQ-10). Çerez ana makineye özgü: `localhost` ve `127.0.0.1` ayrı oturumdur.

## 8. Tehdit modeli

| Tehdit | Savunma |
|---|---|
| Başka site, kurbanın tarayıcısından POST (CSRF) | Tarayıcı `Origin`'i sayfa yazamaz; kümede yalnız loopback + sunucu portu. `SameSite=Strict`, CSRF belirteci sürer. |
| DNS rebinding (`evil.test` → 127.0.0.1:7300) | Origin `http://evil.test:7300` kümede yok → 403; varyantta ham `Host` loopback+port şart. `X-Forwarded-Host`/`Forwarded`/`request.hostname` kullanılmaz (`app.ts:42` `trustProxy`; REQ-12). |
| Rebinding sayfası `GET /auth/status` okur | GET'te Origin denetimi yok (değişmez); gövde `adminExists`, `setupCodeRequired`, `passkeyLogin`, `canonicalOrigin`: gizli değil, kazanç yok. |
| Başka porttaki yerel sayfa | Port eşitliği şart (REQ-3). |
| `localhost.evil.test`, `127.0.0.1.evil.test`, `foo.localhost`, `127.0.0.2`, `localhost.` | Tam metin eşitliği; ayrıştırma yok → red. |
| Port 80 belirsizliği | Kümeler port 80'de portsuz kurulur; `:80` Origin ve Host'ta red. |
| Tekrarlı/virgüllü `Origin`, `Host` | Kümede yok → red. |
| LAN'daki kötü niyetli istemci (`HOST=0.0.0.0`) | LAN Origin'i red. **Origin/Host tarayıcı dışı istemciye karşı savunma değildir**: Origin'i sahtelemek bu istemci için mümkündür, ama CSRF tehdidi değildir (çerez yok); oturumsuz `/auth/*` parola/hız sınırıyla korunur, davranış bugünküyle aynı. |
| `canonicalOrigin` ifşası (giriş öncesi) | Yerel kipte `http://<loopback>:<port>`; gizli değil. Ağ kipinde **hiç dönmez**. |
| LAN kullanıcısı `localhost` bağlantısıyla kendi makinesindeki başka servise gider | Bağlantı yalnız sayfa loopback ise; aksi halde düz metin (REQ-8). |
| Web'de açık yönlendirme / `javascript:` / `//evil` | `canonicalLink` baştaki `/` kümesini tek `/`'e indirger, çıktı origin'i `canonicalOrigin`'e eşit değilse `null`, arama/parça atılır, `^https?://` doğrulanır; sunucu yönlendirmez (REQ-11). |
| WebAuthn Origin gevşemesi | Değişmez (REQ-6, AC-9). |

Yinelenen `Host` başlığı reddedilir: `singleHost` (`apps/server/src/api.ts`) `rawHeaders` üzerinden sayar; birleştirilmiş tek değer kabul edilmez.

**Kalıntı riskler.** (1) REQ-4: kanonik Origin her `Host` ile geçer (bugünkü davranış; rebinding sayfası kanonik Origin üretemez). (2) A-4: `__Host-` `Secure` çerezin `http://127.0.0.1`/`[::1]` ve Safari'de kabulü doğrulanmadı; kabul edilmezse giriş 200 döner ama oturum kurulmaz. LOW; CEO terminali kanıtı aranmaz.

Sensitive area: kimlik doğrulama sınırı. Lane 2 (yeni güven sınırı yok, mevcut sınırın yerel kipte daraltılmış gevşemesi); `appsec` zorunlu; yeni güven sınırı bulursa Lane 3.

## 9. Kabul ölçütleri ve test haritası

Sunucu testleri `apps/server/test/auth/` (vitest, `identityEnv` `{ TABTAB_ORIGIN: 'http://localhost:7300' }`; `Host` `headers` ile). Web testleri `apps/web/src/features/auth/` (vitest + msw; klasörde bugün test yok, dosyalar yeni).

| # | Ölçüt | Test |
|---|---|---|
| AC-1 | Yerel kip `http://localhost:7300`: `POST /auth/login` Origin `http://127.0.0.1:7300` + Host `127.0.0.1:7300`, ve Origin `http://[::1]:7300` + Host `[::1]:7300` → `code !== 'origin'` (doğru parola 200 + çerez; yanlış 401). Kanonik Origin aynı. | `test/auth/origin-local.test.ts` |
| AC-2 | `TABTAB_ORIGIN=http://127.0.0.1:7300` iken Origin `http://localhost:7300` + Host `localhost:7300` kabul. | aynı |
| AC-3 | Farklı port (`http://127.0.0.1:7301`), portsuz (`http://localhost`, port 7300'de), farklı şema (`https://localhost:7300`) → 403 `origin`. **Port 80**: `TABTAB_ORIGIN=http://localhost` iken Origin `http://127.0.0.1` + Host `127.0.0.1` kabul; Origin `http://127.0.0.1:80` ya da Host `127.0.0.1:80` → 403 `origin`. | aynı |
| AC-4 | Red: `http://192.168.1.5:7300`, `http://localhost.evil.test:7300`, `http://127.0.0.1.evil.test:7300`, `http://foo.localhost:7300`, `http://127.0.0.2:7300`, `http://localhost.:7300`, `null`, Origin yok → 403 `origin`. | aynı |
| AC-5 | Origin `http://127.0.0.1:7300` ile, hepsi 403 `origin`: Host `evil.test:7300`; Host `localhost:7301`; Host yok; **`X-Forwarded-Host: localhost:7300` + `Forwarded: host=localhost:7300` + Host `evil.test:7300`**; Host `localhost.:7300`; virgüllü/tekrarlı Origin; tekrarlı Host (ham `http.request`; 403 `origin` ya da ayrıştırıcı 400, kabul değil). Kanonik Origin + herhangi Host değişmez (mevcut testler yeşil). | aynı + mevcut `password-auth`/`identity` testleri |
| AC-6 | Ağ kipi: `https://tabtab.home.arpa`, `https://localhost:7300`, `http://tabtab.lan:7300`, `http://127.0.0.2:7300` → loopback varyantı Origin 403 `origin`; `config.localOrigins` tek elemanlı. | `origin-local.test.ts` + `apps/server/test/config.test.ts` |
| AC-7 | Oturumlu yazma: kabul edilen loopback Origin + geçerli oturum, `X-CSRF-Token` eksik → 403 `csrf`; doğru belirteç geçer. | `origin-local.test.ts` |
| AC-8 | `originAccepted` tablo testi (yapılandırma `http://localhost:7300`). Kabul: (`http://localhost:7300`,`localhost:7300`), (`http://127.0.0.1:7300`,`127.0.0.1:7300`), (`http://[::1]:7300`,`[::1]:7300`), (`http://127.0.0.1:7300`,`LOCALHOST:7300`). Red: Host `localhost.:7300`, `user@localhost:7300`, `localhost:7300/x`, ` localhost:7300`; Origin `HTTP://127.0.0.1:7300`, `http://LOCALHOST:7300`, `http://127.0.0.1:7300 `; dizi ya da `undefined`; AC-3/4/5 girdilerinin tümü. | `apps/server/test/http/origin.test.ts` |
| AC-9 | WebAuthn: `clientData.origin = http://127.0.0.1:7300`, yapılandırma `http://localhost:7300`, Origin `http://127.0.0.1:7300` + Host `127.0.0.1:7300` (Origin denetimi **geçer**: `code !== 'origin'`) → `login/verify` 401 ve `code === 'unauthenticated'` (`code !== 'origin'`). | `origin-local.test.ts` (`FakeAuthenticator`) |
| AC-10 | `GET /auth/status`: yerel yapılandırmada `canonicalOrigin === 'http://localhost:7300'`; ağda anahtar yok; `AuthStatus.parse` geçer; `no-store`. Sözleşme: `javascript:x`, `ftp://h`, `http://h/x`, `http://h/` → parse hatası; `http://localhost:7300`, `https://a.b` geçer. | `origin-local.test.ts` + `packages/api-contract/test/auth-status.test.ts` (yeni) |
| AC-11 | `/mcp` regresyon: `mcpEnv({ TABTAB_ORIGIN: 'http://localhost:7300' })` ile Origin `http://127.0.0.1:7300` hâlâ 403 `origin`. | `test/mcp/transport.test.ts` (ekleme) |
| AC-12 | Web: `status` `canonicalOrigin: 'http://localhost:7300'`, sayfa `localhost`, giriş yanıtı `code:'origin'` (mesaj metni bilerek farklı) → `role="alert"` "Bu sayfayı http://localhost:7300 adresinden açın"; `href` = `canonicalLink` çıktısı (`/giris` → `http://localhost:7300/giris`, arama/parça yok). | `features/auth/LoginPage.test.tsx` (yeni) |
| AC-13 | `canonicalLink` tablosu: `(…7300,'/giris')` → `http://localhost:7300/giris`; `'//evil.test/x'` → `http://localhost:7300/evil.test/x`; canonicalOrigin `javascript:alert(1)` → `null`. Bileşen: `canonicalOrigin` yok + `code:'origin'` → tam "İstek kaynağı kabul edilmedi.", bağlantı yok; `canonicalOrigin` var ama `window.location.hostname` loopback değil (`192.168.1.5`) → "Sunucuya yalnız kendi makinesinden localhost ile erişilebilir", bağlantı yok. | `features/auth/originNotice.test.tsx` (yeni) |
| AC-14 | `passkeyLogin: true`, `canonicalOrigin: 'http://localhost:7300'`, `location.origin` farklı (loopback) → ipucu + bağlantı; eşitse yok; sayfa loopback değilse ipucu düz metin, bağlantısız; `canonicalOrigin: 'http://127.0.0.1:7300'` (IP) → ipucu **hiç** yok; parola formu her durumda kullanılabilir. | `LoginPage.test.tsx` |
| AC-15 | Ortak `useAuthStatus` + `OriginNotice` üç ekranda, ekran başına: (a) `/giris` (AC-12); (b) `/baslangic` admin adımı: `AdminPanel` `create` `{ok:false, code:'origin', reason}` döner, `auth.status()` `canonicalOrigin` verir → aynı uyarı; (c) `/kurtarma`: `resetPassword` `code:'origin'`, sayfa `auth.status` çağırır → aynı uyarı, `canonicalOrigin` yoksa genel metin. `code !== 'origin'` hatalarında bildirim yok, `r.reason` aynen. `baslangic/aktarim`, `baslangic/penpot` kapsam dışı (§4). | `setup/setup.test.tsx` (ekleme), `features/auth/CodeFlowPage.test.tsx` (yeni), `LoginPage.test.tsx` |

Tümü ajan oturumuyla kanıtlanabilir (vitest; ağ/CEO terminali gerekmez).

## 10. Work packets

| # | Paket | Dosyalar | AC | Bağımlılık |
|---|---|---|---|---|
| P1 | Sunucu + sözleşme | `config.ts`, `http/origin.ts` (yeni), `http/api.ts`, `auth/routes.ts`, `api-contract/src/system.ts`; testler `test/auth/origin-local.test.ts`, `test/http/origin.test.ts`, `test/config.test.ts`, `test/mcp/transport.test.ts`, `api-contract/test/auth-status.test.ts` | AC-1..AC-11 | yok |
| P2 | Web | `useAuthStatus.ts`, `originNotice.tsx` (yeni), `LoginPage.tsx`, `CodeFlowPage.tsx`, `setup/panels.tsx` (AdminPanel `create` dönüşüne isteğe bağlı `code`), `repo/types.ts`, `messages.ts` (gerekirse), `ux-writer` anahtarları; testler `LoginPage.test.tsx`, `originNotice.test.tsx`, `CodeFlowPage.test.tsx`, `setup/setup.test.tsx` | AC-12..AC-15 | §6 `AuthStatus` şekli (msw; çalışma zamanı bağımlılığı yok) |

Toplam ≈ 21 dosya: yönlendirme kuralına göre **büyük iş** (>8 dosya); dosya kümeleri ayrık. Bölme/sıra kararı `delivery-manager` planı ve ana oturumun Type 2 kararıyla verilir. Model `sonnet`; `appsec` ön-imza `sonnet` yeter (yeni kripto yok; appsec isterse yükseltir). Bütçe (dosya başına 15 araç çağrısı): P1 ≈ 10 dosya → 150; P2 ≈ 11 dosya → 165.

## 11. Teslim ve geri alma

Hedef: yerel/kendi sunucu TabTab (Compose + Caddy ağ kipi ya da yerel `node`); altyapı değişikliği yok. Geri alma: commit'i geri al; veri/migration/env yok; `canonicalOrigin` isteğe bağlı, eski web ile uyumlu.

## 12. Varsayımlar (CEO düzeltebilir)

- A-1 Numara 0009; dosya `specs/active/` altında (repo'da `specs/` yok, mevcut specler `_yerel/belgeler/specs/`'te). CEO başka yer isterse taşınır.
- A-2 Yerel kip yalnız `http:` + üç tam ad; `https://localhost` ağ kipi sayıldı (CEO: "https katı kalsın").
- A-3 Ağ kipinde `canonicalOrigin` **dönmez** (iç ad sızmasın); o kullanıcı bugünkü genel metni görür.
- A-4 `__Host-` `Secure` çerezin `http://localhost` için kabulü varsayılır (Chrome/Firefox); `127.0.0.1`/`[::1]` ve Safari için **doğrulanmadı** (LOW kalıntı risk, §8). Spec çerez davranışını değiştirmez; kanıt aranmaz. Dev'de Vite vekili Host'u değiştirmez, Host denetimi dev akışını bozmaz.
- A-5 `new URL('http://[::1]:7300').hostname` köşeli parantezli döner; `isLoopbackHost` (`config.ts:47`) parantezsiz bekler, bu yüzden `originAccepted` kendi üçlü kümesini kullanır; `isLoopbackHost`'a dokunulmaz.
- A-6 `/mcp` yalnız Bearer ve tarayıcı dışı istemci içindir; Origin gevşetilmez.
- A-7 Farklı **port** için sunucu bir şey yapamaz (başka dinleyici); yalnız doğru adres gösterilir.
- A-8 Bağlantı yalnız sayfa ana makinesi loopback iken verilir (appsec S-03; Type 1, ana oturum önerisiyle karara bağlandı); aksi halde düz metin.

## 13. Açık sorular

Yok (CEO onayına sunulan öneriler A-2, A-3, A-8; itiraz yoksa imzayla geçerli olur).

## 14. Katlama tablosu (gate tur 1): bulgu -> değişen bölüm/AC

Tablo taşındı: `docs/kanit/0009-folds.md` (bölüm 14, katlama tablosu gate tur 1; bulgu -> değişen bölüm/AC).
