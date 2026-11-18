# spec-0001 · AppSec kod incelemesi r1 (B0 kapısı öncesi)

- Tarih: 2026-11-18 · Dal: `feat/backend-b0` · İnceleyen: appsec (salt okur)
- Kapsam: `apps/server`, `packages/domain`, `deploy/`, `Dockerfile`, `.github/workflows/release.yml`, `apps/web/src/repo/http-client.ts`.
- Not: başka bir ajan eşzamanlı sözleşme düzeltmesi yapıyor; satır numaraları inceleme anına aittir.
- Taze çıktı: `apps/server` içinde `npx vitest run` → **47 dosya geçti, 478 test geçti, 1 atlandı**. `npm audit --omit=dev` → **0 açık**. `npm audit` (dev dahil) → **15 açık (4 orta, 11 yüksek)**, aşağıda değerlendirildi.

## Hüküm

**Koşullu.** Kod düzeyinde B0 kapısını engelleyen bulgu yok. B-1..B-16'nın tamamı kodda/betikte karşılanmış ya da CEO risk kabulüyle kapanmış. Kalan koşullar kurulum (Colima) gerektiren doğrulamalardır (aşağıdaki liste); bunlar geçmeden B0 "temiz" sayılmaz.

## B-n kapanış tablosu

| # | Durum | Kanıt |
|---|---|---|
| B-1 | Kapandı (kod/betik); kurulumda doğrulanacak | `deploy/host/verify-boundary.sh:4,54` (CEO UID'li ajan süreci ve `~/.claude*` token kontrolü); `deploy/host/create-agent-user.sh:2-13` (ayrı standart kullanıcı, admin/docker yok) |
| B-2 | Kapandı (kabul edilen risk) | `docs/specs/spec-0001-backend-b0-b1.md:11,918` KR-1 CEO kararı 2026-11-18; ajan başına token dosyası `create-agent-user.sh:69` |
| B-3 | Kapandı | Gizli karakter reddi `packages/domain/src/rules/validation.ts:42` (`​-‏`, bidi, `⁠-⁤`, `﻿`, `\p{Cc}\p{Cf}`); test `packages/domain/test/hidden-chars.test.ts`; MCP serbest metni `untrusted` altında `apps/server/src/mcp/schemas.ts:8`, `registry.ts:35` |
| B-4 | Kapandı | Sırlı yanıt saklanmaz, tekrar `409 idempotent_replay_secret`: `apps/server/src/idempotency.ts:6,31`, `apps/server/src/core/idempotency.ts:46` |
| B-5 | Kapandı (betik); kurulumda doğrulanacak | `create-agent-user.sh:7,63,84` (ev 0700, token 0600, `HIST_IGNORE_SPACE`, `header.sh` başlık yardımcısı) |
| B-6 | Kapandı | Çapa spool + `WatchPaths` + 300 sn: `deploy/host/install-anchor.sh:8,68-69`; satırda `seq`: `deploy/host/anchor-collect.sh:6,66`; `apps/server/src/audit/anchor-spool.ts` |
| B-7 | Kapandı | Müşteri görünümünde `hiddenInCustomerView` → 404 tek yerde: `apps/server/src/http/api.ts` preHandler (~s.139); `/audit` `misc/routes.ts:52,57`, `/agents` `agents/routes.ts:14,21`, `/credentials` `auth/routes.ts:116,122` |
| B-8 | Kapandı | Uygulama: `bearerAllowed(request.ip)` `http/api.ts:~99`, `TABTAB_BEARER_SOURCES` `config.ts:59-62`, compose `127.0.0.1,::1`; Caddy LAN dinleyicisi `/mcp` ve `Authorization` → 403 `deploy/Caddyfile:97-107`; loopback dinleyicisi XFF sabit `127.0.0.1` |
| B-9 | Kapandı | `release.yml`: `environment: release` (s.26), `id-token: write`, Actions SHA ile sabit (s.37-72), `cosign sign`/`verify` (s.83,92); `Dockerfile:19,28` `--ignore-scripts`, `USER 10001` (s.56); `deploy/stack:46-54` `up` öncesi `cosign verify` |
| B-10 | Kapandı (tasarım değişti) | `.local` bırakıldı, tek ad `tabtab.home.arpa` (RFC 8375): `Caddyfile` başlık yorumu; spec s.11 |
| B-11 | Kapandı | `acceptDecision`/`supersedeDecision` = `C({ webauthn: true })`: `packages/domain/src/authz.ts:38-39` |
| B-12 | Kapandı (betik); kurulumda doğrulanacak | Ad kısıtlı kök + ara CA `deploy/host/ca/make-intermediate-ca.sh`; Caddy dışarıdan verilen CA'yı ister, yoksa başlamaz `Caddyfile` `pki` bloğu |
| B-13 | Kapandı | Kimliksiz options IP başına sınır `auth/routes.ts:41,68`; açık challenge üst sınırı/budama `auth/challenges.ts:89` |
| B-14 | Kapandı | Zarf challenge'ı `projectId`, `specId`, `hashBody(canonicalJson(evidence))` bağlar: `packages/domain/src/hash.ts:60-74`; bekleyen talep sınırı alt kodu `too_many_pending` (spec s.1022) |
| B-15 | Kapandı | Caddy `strict_sni_host on` + diğer Host 421 `Caddyfile:9,136-144`; MCP Host/Origin denetimi kimlikten önce `mcp/route.ts:63-80` |
| B-16 | Kapandı | `type`, `crossOrigin=true` red, origin ön kontrolü, UV/residentKey zorunlu, signCount 0 kuralı: `apps/server/src/auth/webauthn.ts:16-17,97-101,117,126,184` |

## Yeni bulgular

| # | Önem | Senaryo | Kanıt | Öneri |
|---|---|---|---|---|
| N-1 | Orta (kuruluma bağlı) | Caddy portları VM içinde tüm arayüzlere yayınlanır (`"443:443"`, `"444:444"`). Loopback/LAN ayrımı (B-8'in Caddy katmanı) tamamen `lima-override.yaml` port yönlendirmesine dayanır; override uygulanmazsa ya da Colima varsayılanı `0.0.0.0` yönlendirirse LAN'dan 443'e (loopback dinleyicisi: `/mcp` + Bearer açık, XFF `127.0.0.1` sabit yazılıyor) erişilir ve uygulamanın `bearerAllowed` kontrolü de geçer. | `deploy/compose.yaml:78-81`; `Caddyfile:50-53` yorumu | Kurulum kanıtı zorunlu: LAN cihazından `https://<LAN-IP>:8443/mcp` → 403, `lsof -iTCP:8443` yalnız `127.0.0.1` (+ isteğe bağlı LAN 444 eşlemesi). Bunu `verify-boundary.sh`'e ekleyin. |
| N-2 | Düşük | Yanıltıcı belge: compose yorumu "Caddy ayrıca `remote_ip 127.0.0.1` ister" diyor; Caddyfile bunun yapılamadığını ve ayrımın host portunda yapıldığını söylüyor. Bakımcı yanlış güvenceye dayanabilir. | `deploy/compose.yaml:26` vs `Caddyfile:50` | Yorumu Caddyfile ile hizalayın. |
| N-3 | Düşük | `trustProxy` = `172.30.0.2/32`; ağ alt ağı/Caddy adresi sabit değilse ya da aynı ağa başka konteyner eklenirse XFF sahteciliğiyle `request.ip` `127.0.0.1` olur → Bearer kaynak kısıtı aşılır. | `config.ts:7,43,57`; `compose.yaml:23,91` | Kurulumda `docker network inspect` ile alt ağın ve Caddy IP'sinin sabit olduğunu, `tabtab-net`'te yalnız iki servis olduğunu doğrulayın; 3000 portu yayınlanmamalı (şu an yayınlanmıyor). |
| N-4 | Düşük | `npm audit` dev ağacı: vite/vitest/esbuild (GHSA-67mh-4wv8-2f99: dev sunucusuna başka sitenin istek atıp yanıt okuması), picomatch ReDoS, typescript-eslint zinciri. Üretim imajına girmez (`--omit=dev` 0); risk geliştirici makinesinde `vite dev` açıkken. | `npm audit` çıktısı | B1 içinde vite/vitest yükseltmesi; dev sunucusunu yalnız `127.0.0.1`'e bağlayın. |
| N-5 | Düşük | `react-router-dom 6.30.6` web paketinde (tarayıcıya gömülü) GHSA-wrjc-x8rr-h8h6 (`<Link>`/`useNavigate` ters eğik çizgiyle açık yönlendirme) kapsamında; SSR açığı (GHSA-337j) SPA'da geçerli değil. `--omit=dev` raporu bunu göstermiyor (paket dev bağımlılığı olarak çözümleniyor olabilir) ama paket çalışma zamanında kullanılır. | `apps/web/package.json:33` | Kullanıcı/ajan metninden türeyen yolu `navigate()`'e vermeyin; düzeltmeli sürüme geçiş B1'e. `react-router-dom`'un `dependencies` altında olduğunu ve audit'te üretim sayıldığını doğrulayın. |

Hata yanıtı sızıntısı: 5xx gövdesi sabit `internal_error`, ayrıntı yok (`apps/server/src/http/problem.ts:73-77`); red denetimi yalnız alan yolu + kod yazar (`http/api.ts` `auditDenial`). Bulgu yok.

## Kurulum (Colima) gerektiren kontroller — B0 kapısında ayrıca kanıt istenir

1. `verify-boundary.sh --ceo` ve `--agent` çıktısı: CEO UID'li ajan süreci yok, ajan kullanıcısından CEO ev dizini okunamaz (B-1, B-5).
2. Port yayını: host'ta 8443 yalnız `127.0.0.1`; LAN'dan `/mcp` ve Bearer'lı `/api` → 403 (B-8, N-1).
3. Ad kısıtlı CA: `openssl x509 -text` ile kök ve ara sertifikada `Permitted: DNS:tabtab.home.arpa`; başka ad için Caddy sertifika vermez (B-12).
4. Host başlığı: `curl --resolve` ile yanlış Host → 421 (B-15).
5. Çapa: imza/zarf/token olayından ≤5 dk sonra host çapa dosyasında `seq` satırı; geri yüklemede `seq` gerilemesi alarmı (B-6).
6. DB/yedek dosyasında `tt_agent_` araması boş (B-4, KA-27).
7. `./stack up` imzasız ya da yanlış kimlikli imajla başlamıyor (B-9).
8. Docker ağı: Caddy IP sabit, `tabtab:3000` yayınlı değil (N-3).
9. Gerçek cihazda WebAuthn kayıt/giriş/imza (Safari `crossOrigin`, senkron passkey `signCount=0`) (B-16).

## Takip notu: N-3 (uygulandı)

`apps/server/src/http/proxy-guard.ts`: üretimde açılış denetimi (tek tam IP, Caddy adresiyle eşleşme, herkese açık arayüzde dinlememe; ihlalde süreç 78 ile çıkar, geliştirmede uyarı), `/readyz` `proxy_trust` kontrolü (yalnız kod) ve güvenilmeyen kaynaktan gelen `X-Forwarded-For` için 400 + dakikada bir günlük. Testler: `apps/server/test/proxy-guard.test.ts`. Kurulumdaki `docker network inspect` kanıtı (Caddy IP sabit, `tabtab-net`'te yalnız iki servis) hâlâ kurulum kapısında istenir.

## Takip notu: N-4 (2026-11-18, kapı koşulu)

Durum: **açık; risk kabulü CEO onayı bekliyor.** CEO henüz kabul etmedi.

- picomatch zinciri (GHSA-fc5q-39xc-vjpf, ReDoS) için yamalı sürüm yok: `npm audit` düzeltmeyi yalnız `vite@6.2.7` (geri/kırıcı değişiklik) olarak öneriyor; `picomatch`, `fdir`, `tinyglobby`, `@typescript-eslint/*`, `vite` zinciri dev ağacındadır.
- Yalnız geliştirme: kök `package.json` bağımlılıkları dev; `Dockerfile` `deps` aşaması `npm ci --omit=dev --ignore-scripts -w apps/server` ile kurar ve çalışma imajı yalnız bu `node_modules`'u kopyalar (`build` aşamasının devDependencies'i çalışma imajına girmez). Doğrulama: `npm audit --omit=dev` = **0 açık** (2026-11-18).
- Risk yüzeyi: geliştirici makinesinde dev araçları (lint, vite build/dev) ve CI; ReDoS yalnız saldırgan denetimli glob/desen girdisiyle tetiklenir, projede böyle girdi yok.
- İzleme planı: (1) CI'da `npm audit --omit=dev` adımı üretim kapısıdır (bu değişiklikle eklendi); (2) her sürüm öncesi `npm audit` çıktısı rapora eklenir; (3) vite/typescript-eslint yeni sürümünde picomatch yamalı gelince yükselt (haftalık bakış); (4) dev sunucusu yalnız `127.0.0.1`'e bağlı; (5) üretim imajına dev bağımlılığı girmediği her imaj derlemesinde `--omit=dev` ile korunur.
- Karar: CEO risk kabulü verdi (2026-11-18, sohbette "risk kabul ediyorum"). N-4 "kabul edildi" durumunda; yamalı sürüm çıkınca yükseltilecek.
