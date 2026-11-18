# spec-0001 test haritası (T-22, T-30)

Durum: 2026-11-18, dal `feat/backend-b0`. §17.2'deki dosya adları plan taslağıydı; gerçek dosyalar aşağıdadır.
Kısaltmalar: `S` = `apps/server/test`, `D` = `packages/domain/test`. Sunucu testleri gerçek SQLite (gerçek migration ve tetikleyiciler), Fastify `inject`, sahte saat ve yazılım authenticator'ı kullanır.

## 1. K-n → test

| K | Domain birim | Sunucu contract (`inject`) |
|---|---|---|
| K-1 yetki matrisi | `D/authz.test.ts` | `S/records/agent-forbidden.test.ts` (tablo güdümlü), `S/api/agent-scope.test.ts` (kapsam ve proje matrisi) |
| K-2 canStart | `D/rules-issues.test.ts` | `S/work/issues.test.ts` (move, PATCH stateId, bulk), `S/records/signing.test.ts` (TR-6), `S/api/lifecycle.test.ts` |
| K-3 blocked doğar | `D/rules-issues.test.ts` | `S/work/issues.test.ts`, `S/api/lifecycle.test.ts` |
| K-4 canSign | `D/rules-specs.test.ts` | `S/records/signing.test.ts` |
| K-5 imza işleri açar | `D/rules-specs.test.ts` | `S/records/signing.test.ts` (K-5), `S/api/lifecycle.test.ts` |
| K-6 reviseSpec | `D/rules-specs.test.ts` | `S/records/specs.test.ts` (revize), `S/api/lifecycle.test.ts` |
| K-7 passGate | `D/rules-specs.test.ts` | `S/records/specs.test.ts` (kapı sonucu) |
| K-8 kendi işini doğrulama | `D/rules-specs.test.ts` | `S/records/specs.test.ts`, `S/api/agent-scope.test.ts` |
| K-9 değişiklik isteği | `D/rules-specs.test.ts` | `S/records/specs.test.ts`, `S/records/signing.test.ts`, `S/api/lifecycle.test.ts` |
| K-10 kalıcı ret | `D/rules-specs.test.ts` | `S/records/specs.test.ts`, `S/api/lifecycle.test.ts` |
| K-11 decideApproval | `D/rules-specs.test.ts` | `S/records/signing.test.ts` (onaylar), `S/api/lifecycle.test.ts` |
| K-12 kapı kapsamı | `D/authz.test.ts` | `S/api/agent-scope.test.ts`, `S/records/specs.test.ts` |
| K-13 oluşturma doğrulaması | `D/rules-misc.test.ts` | `S/api/validation.test.ts` (17 create vakası), `S/work/projects.test.ts`, `S/work/issues.test.ts` |
| K-14 soru cevabı | `D/rules-misc.test.ts` | `S/records/questions.test.ts` |
| K-15 soru açma, geri çekme | `D/rules-misc.test.ts` | `S/records/questions.test.ts`, `S/mcp/ask-question.test.ts` |
| K-16 sorudan karar | `D/rules-misc.test.ts` | `S/records/questions.test.ts` |
| K-17 kabul, yerini alma | `D/rules-misc.test.ts` | `S/records/questions.test.ts`, `S/api/audit-links.test.ts` (supersedes) |
| K-18 karardan spec | `D/rules-specs.test.ts` | `S/records/specs.test.ts` |
| K-19 yorum | `D/rules-misc.test.ts` | `S/records/questions.test.ts`, `S/work/issues.test.ts` |
| K-20 etkinlik, no-op | `D/rules-issues.test.ts` | `S/work/issues.test.ts`, `S/api/audit-links.test.ts` |
| K-21 toplu | `D/rules-issues.test.ts` | `S/work/issues.test.ts`, `S/api/lifecycle.test.ts` |
| K-22 üst iş | `D/rules-issues.test.ts` | `S/work/issues.test.ts` |
| K-23 ilişki | `D/rules-issues.test.ts` | `S/work/issues.test.ts` |
| K-24 arşiv | `D/rules-issues.test.ts` | `S/work/issues.test.ts` |
| K-25 cycle/modül | — | `S/work/projects.test.ts` |
| K-26 etiket | `D/rules-issues.test.ts` | `S/work/projects.test.ts` |
| K-27 proje | `D/rules-projects.test.ts` | `S/work/projects.test.ts`, `S/api/validation.test.ts` |
| K-28 beklenen | — | `S/records/misc.test.ts` |
| K-29 görünürlük | `D/rules-misc.test.ts` | `S/work/core.test.ts`, `S/records/misc.test.ts` (KA-7) |
| K-30 denetim | `D/audit.test.ts` | `S/api/audit-links.test.ts` (ok/denied/no-op/oturum eylemi/salt eklemeli), `S/audit/audit-service.test.ts`, `S/work/core.test.ts` |
| K-31 bağ üçlüleri | `D/rules-misc.test.ts` | `S/api/audit-links.test.ts` (kayıtlı üçlüler izinli kümede, API keyfi üçlü yazamaz) |
| K-32 gizli karakter | `D/hidden-chars.test.ts` | `S/records/specs.test.ts` (KA-33) |
| K-33 görünürlük ucu | — | `S/records/misc.test.ts` |
| K-34 zarf onayı sınırı | `D/rules-specs.test.ts` | `S/records/signing.test.ts` |

## 2. KA → test

| KA | Test dosyası |
|---|---|
| KA-1, 2, 3 | `S/auth/identity.test.ts`, `S/auth/rate-limit.test.ts` |
| KA-4 (F-1) | `S/api/lifecycle.test.ts` (move, PATCH stateId, bulk, TR-6 SQL), `S/work/issues.test.ts` (create/set-parent), `S/records/signing.test.ts` (TR-6), `D/rules-issues.test.ts` |
| KA-5 (F-2) | `S/records/specs.test.ts` (revize; imza denemesi `409 wrong_stage`, R2.1), `S/api/lifecycle.test.ts` (uçtan uca, `409 wrong_stage`, TR-4 UPDATE), `D/rules-specs.test.ts` |
| KA-6 | `S/records/signing.test.ts` (challenge, nonce, 121. sn, type/crossOrigin, signCount=0), `D/hash.test.ts`; E2E `apps/e2e` T-31 |
| KA-7 (F-3) | `S/records/misc.test.ts` (müşteri görünümü), `S/work/core.test.ts`, `S/work/issues.test.ts` (`spec_pending`); E2E T-31 |
| KA-8 (F-4) | `S/records/specs.test.ts`, `S/api/lifecycle.test.ts` |
| KA-9 (F-5) | `S/api/validation.test.ts` (satır ve sayaç artışı yok, `denied`) |
| KA-10 (F-6) | `S/records/signing.test.ts`, `S/api/lifecycle.test.ts` |
| KA-11 | `S/records/agent-forbidden.test.ts` (24 vaka, tek `denied` satırı, `token_id`) |
| KA-12 | `S/mcp/agent-forbidden.test.ts`, `S/mcp/tools-list.snapshot.test.ts` |
| KA-13 | `S/mcp/ask-question.test.ts`, `S/mcp/answers-cursor.test.ts`, `S/api/lifecycle.test.ts` (REST yarısı); E2E T-31 |
| KA-14 | `S/records/if-match-matrix.test.ts` (yeni uçlar), `S/work/core.test.ts` (iş uçları, idempotency matrisi), `S/api/validation.test.ts` (`.strict()`, 415, sınırlar), `S/app.test.ts` (415) |
| KA-15 | `S/audit/audit-service.test.ts`, `S/api/audit-links.test.ts` |
| KA-16 | `S/audit/verify-job.test.ts` |
| KA-17 | `S/api/agent-scope.test.ts`, `S/records/specs.test.ts` |
| KA-18 | `S/records/specs.test.ts` (sürüm çakışması, bulgu sürüme bağlı), `D/rules-specs.test.ts` |
| KA-19, 21, 22 | `S/mcp/token-revoke.test.ts`, `S/mcp/transport.test.ts`, `S/mcp/no-db.test.ts`, `S/mcp/get-context.test.ts` |
| KA-29 | `D/*.test.ts`, `S/**` (taban: `spec-0001-test-tabani.json`) |
| KA-32 (T-30) | `S/api/demo-seed.test.ts` |
| KA-33 | `D/hidden-chars.test.ts`, `S/records/specs.test.ts` |
| KA-35 | `S/api/agent-scope.test.ts`, `S/records/specs.test.ts`; E2E T-31 |
| KA-28 (E2E yarısı) | `e2e/tests/actions.spec.ts` (karar kabulü, iş yorumu/taşıma, bildirim okundu, denetim), `e2e/tests/approvals-expectations.spec.ts` (onay kararı: onayla + gerekçeli ret, durum/denetim/bildirim; beklenen kapat "Yaptım"), `e2e/tests/sign.spec.ts` (spec revize → kapı → imza, KA-6 ile ortak), `e2e/tests/mcp-question.spec.ts` (soru cevabı) |
| API istek bütçesi | `e2e/tests/api-budget.spec.ts` → `e2e/reports/api-calls.md` (sayfa başına `/api` isteği; SPA geçişi ve ilk yükleme bütçesi) |

Bu dosyada olmayan KA'lar (24, 25, 26, 23, 28 E2E yarısı, 31, 34 host yarısı) host betiği, E2E ya da elle kontrol listesidir; T-22 kapsamı dışıdır.

## 3. Uçtan uca senaryo (`S/api/lifecycle.test.ts`)

Ajan soru açar (Idempotency-Key) → CEO cevaplar → karar (`proposed`) → kabul (WebAuthn) → spec (lane 2) → imzasız spec'e bağlı işler (`backlog` serbest, `todo|doing` `blocked` doğar) → `:move`, `PATCH stateId`, `:bulk` ve doğrudan SQL ile başlatma reddi (3 `denied` + TR-6) → gönder → iki kapı → imza (işler önceki durumlarına döner) → revize (imza düşer, kapılar `pending`, işler yeniden `blocked`, TR-4) → n+1 kapıları → yeni imza → denetim zinciri geçerli.

## 4. Performans (T-22, §13 C-46)

`S/api/perf.test.ts`: 10 000 iş + 2 000 soru (2 proje), `inject` gecikmesi, 30 tekrar (yazma 40-50). Mac (M-serisi), tek süreç, SQLite dosyası bellekte tempDb. Hedef: liste p95 ≤ 150 ms, yazma p95 ≤ 100 ms. Eşik aşımı uyarıdır; hedefin 10 katı testi düşürür.

| İşlem | p50 ms | p95 ms | max ms |
|---|---|---|---|
| GET /issues?limit=50 | 12,3 | 16,7 | 21,1 |
| GET /issues f.status=doing sort=priority,updated | 2,0 | 2,1 | 2,1 |
| GET /issues project=PA limit=200 | 7,1 | 7,3 | 8,5 |
| GET /issues f.q=oturum (LIKE) | 5,4 | 6,0 | 6,1 |
| GET /issues imleç yürüyüşü (20 sayfa × 50) | 10,8 | 13,3 | 14,5 |
| GET /issues derin imleç (150. sayfa) | 3,9 | 4,1 | 4,2 |
| GET /questions f.status=open limit=50 | 2,4 | 2,5 | 3,5 |
| GET /counters | 0,2 | 0,2 | 0,2 |
| GET /notifications limit=50 | 0,1 | 0,2 | 0,3 |
| ajan GET /issues?limit=50 | 10,9 | 12,1 | 12,3 |
| müşteri görünümü GET /issues?limit=50 | 4,2 | 4,3 | 4,6 |
| müşteri görünümü GET /questions?limit=50 | 2,5 | 3,0 | 3,9 |
| POST /issues (CEO) | 0,7 | 1,5 | 8,0 |
| PATCH /issues/{id} | 0,4 | 0,6 | 11,4 |

Tümü hedefin çok altında. En pahalı liste, `total` için süzgeçli `COUNT(*)` içeren süzgeçsiz `GET /issues` (≈ 12 ms / 10 000 kayıt); imleç derin sayfada da sabit maliyetlidir (ofset yok).

## 5. Demo verisi (T-30, KA-32)

`node dist/cli.js demo-seed` (`apps/server/src/cli/demo-seed.ts`): `NODE_ENV=production` iken çıkış 2 (DB'ye dokunmaz); boş olmayan DB'de çıkış 1; başarıda 4 proje (SRI, IAN, TWI, TTB), 25 iş, 15 soru, 5 karar, 5 spec (3 imzalı, 1 imza bekleyen, 1 incelemede), 7 onay, 147 denetim kaydı, zincir geçerli. Kayıtlar servis katmanından geçer (kurallar, K-3 engelleri, denetim). Örnek imzalar geçersiz assertion ile yazılır (`signatureValid:false`); örnek passkey satırı iptallidir, gerçek passkey kaydını engellemez.
