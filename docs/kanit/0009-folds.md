# spec-0009 · Taşınan kanıt ve katlama tabloları

Kaynak: `specs/active/0009-yerel-loopback-origin.md`. Aşağıdaki tablolar spec'ten aynen taşındı (spec 25 KB sınırı; §2 kod kanıtı ve §14 katlama tablosu).

## 2. Mevcut durum (kanıt)

| Konu | Yer |
|---|---|
| Origin denetimi: yazma + (oturum **ya da** `/auth/*`) ise `request.headers.origin !== config.origin` → `403 origin` | `apps/server/src/http/api.ts:126-132` |
| `config.origin` = `TABTAB_ORIGIN` (`new URL(u).origin === u`, yani `:80` açık yazılamaz); `rpId` = `TABTAB_RP_ID` ya da ana makine | `config.ts:56-61, 235-236` |
| Loopback yardımcısı (`localhost`, `::1`, `127.x`) | `config.ts:47-49` |
| `trustProxy: config.trustedProxy` (`request.hostname`/`X-Forwarded-Host` vekile bağlı) | `apps/server/src/app.ts:42` |
| WebAuthn `clientData.origin` katı eşitlik | `auth/webauthn.ts:97-102, 139-140, 173-174` |
| MCP: Host izinli küme + Origin tam eşitlik | `mcp/route.ts:63, 71-83` |
| MCP testi: yanlış Origin 403; `mcpEnv(configOver)` yapılandırmayı geçersiz kılar | `test/mcp/transport.test.ts:55-57`, `test/mcp/env.ts:16` |
| Kimliksiz durum ucu (hız sınırlı, `no-store`); şema `strictObject` | `auth/routes.ts:47-52`; `api-contract/src/system.ts:83` |
| Çerez `__Host-tt_sid`, `Secure`, `SameSite=Strict` (ana makineye özgü) | `auth/sessions.ts:9`, `auth/routes.ts:27` |
| Hata kodu `Result.code` ayrı alan; metin `messages.ts:20` | `web/src/repo/types.ts:37`, `http-client.ts:243-249` |
| Web `AuthStatus` tipi elle yazılı | `web/src/repo/types.ts:45-49`; `repo/http.ts:56` |
| `LoginPage` `auth.status()` çağırır; hatayı yalnız `r.reason` olarak saklar | `features/auth/LoginPage.tsx:19-27, 42, 50, 57` |
| `RecoveryPage` `auth.status` **çağırmaz**; hata `r.reason` | `features/auth/CodeFlowPage.tsx:28-30, 49` |
| `SetupWizard` `AuthLayout` kullanmaz; süper admin formu `AdminPanel` (kendi `auth.status()` çağrısı, `setErr(r.reason)`) | `features/setup/SetupWizard.tsx:34-55`, `setup/panels.tsx:203-244` |
| Rotalar `giris`, `kurtarma`, `baslangic`, `baslangic/aktarim`, `baslangic/penpot` oturumsuz rota; `BrowserRouter`, basename yok | `web/src/app/App.tsx:22-29, 48-53` |
| Vite vekili `changeOrigin` kullanmaz (Host aynı kalır); sunucu varsayılan `HOST=0.0.0.0` | `vite.config.ts:10`, `config.ts:53` |

## 14. Katlama tablosu (gate tur 1): bulgu -> değişen bölüm/AC

| Bulgu | Değişen yer |
|---|---|
| AppSec S-01 | REQ-12, §5 Normalizasyon, §8 rebinding, AC-4, AC-5 (`X-Forwarded-Host`/`Forwarded`, `localhost.`) |
| AppSec S-02 | REQ-1, §5, §8 port 80, AC-3 |
| AppSec S-03 | REQ-8, REQ-10, §4, §8 LAN bağlantısı, AC-13, AC-14, A-8 |
| AppSec S-04 | §6 `canonicalLink`, §8 açık yönlendirme, AC-13 |
| AppSec I-01 | Summary Kararlar, §8 LAN satırı |
| AppSec I-03 | §8 rebinding `GET /auth/status` |
| AppSec tekil Host/Origin | REQ-3, §5, §8, AC-5, AC-8 |
| Critic 1 (HIGH) | §2, §4 kapsam, §6 yeni kanca/bileşen, §10 P2, AC-15 |
| Critic 2 (HIGH) | §2, REQ-8, §4, §6 web `AuthStatus`, AC-12, AC-15 (`code==='origin'`) |
| Critic 3 | §6 formül + örnek + `BrowserRouter`, AC-12, AC-13 |
| Critic 4 | REQ-1, AC-3 |
| Critic 5 | §5 Normalizasyon, AC-8 kabul/red tablosu |
| Critic 6 | REQ-12, §5, AC-5 |
| Critic 7 | Summary Hedef, §8 Kalıntı riskler, A-4 |
| Critic 8 | A-8 (S-03 benimsendi), REQ-8, §4 |
| Critic 9 | REQ-10, §4, §7, AC-14 |
| Critic 10 | AC-9 |
| Critic 11 | REQ-4, §8 Kalıntı riskler |
| Critic 12 | §2, AC-11 (`test/mcp/transport.test.ts`, `mcpEnv(configOver)`) |
| Critic 13 | AC-10 (`packages/api-contract/test/auth-status.test.ts`, `ftp://h`) |
| Critic 15 | §10 bütçe (dosya başına 15) |
