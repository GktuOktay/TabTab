# spec-0011 gate turu 1: katlama tablosu

Spec: `specs/active/0011-ajan-dogrudan-proje-acma.md`. Kanıt: `docs/kanit/0011-kanit.md`. Yeni AC eklenmedi; var olanlara birleştirildi.

| finding id | section/AC changed | note |
|---|---|---|
| SC-1 | §11 A-5; kanıt dosyası | `ProjectService.create` içinde yetki yok; `assertPlanKind` `kind: 'plan'` için erken döner; matris gevşemez. Mühendis ilk iş teyit eder. |
| SC-2 / AS-2 | REQ-17; §5 "İstek yoluyla çakışma"; AC-7 | `onDecided` kod doluysa `failed`/`code_taken`, projeye yazmaz; AC-7 ajan projesinde belge sayısı sabit. |
| SC-3 / AB-2 | §10 Geri alma; kanıt "Geri alma"; AC-2 | Varsayılan: `VACUUM INTO` yedeği. Veri koruyan yol: `approval_policy` kind satırı + `schema_migration` `3500` satırı silme (kanıt dosyasına bu turda yazıldı). `corrupt_grant` + `revokeToken` testi AC-2'de. |
| SC-4 | §5 "Ret denetimi"; REQ-12 | `denied` satırı geri alınan işlemin dışında; REQ-12 "proje, iskelet ya da belge kaydı bırakmaz" (denetim satırı dahil değil). |
| SC-5 | §5 "Sıra"; AC-9 | Sıra: 422, 403 `scope_missing`, 503, idempotency, 429, `createDirect`. Kodlar `idempotency_mismatch`, `idempotency_in_flight`. Alan `agent:<agentId>` (ajan başına). Reddedilen çağrı anahtarı tüketmez. |
| SC-6 | §6 Kapsam; AC-2 | Tüm verme yolları `normalizeGrant`'tan geçer (`agents/service.ts:137,244`); ayrı güncelleme/döndürme yolu yok (kanıt, bu turda doğrulandı); AC-2 `grep 'normalizeGrant('`. |
| SC-7 / AB-3 | §6 Migration; AC-13 | 20 satırlık koruma, PK/CHECK/DEFAULT, `foreign_key_check`, tetikleyici sayısı, `project_code_uq`, `migration-lint`, taşıma paketi. |
| SC-8 | §4 giriş; AC-14; Durum satırı | Testler i18n anahtarıyla; anahtarlı deste `ux-writer`'dan (sıradaki adım), BA §4'e işler. |
| SC-9 / AS-7 | AC-11; §5 `createDirect` | Kota ve kod sorgusu `inTransaction === true` (spy); sınırlar: 3. başarı, 4. ret, +24 sa −1 sn ret, tam +24 sa başarı. |
| SC-10 | §7 Kalıntı K-d | COMMIT ile bildirim arası çökme: bildirim yok, denetim var; kabul. |
| SC-11 | AC-3 | Proje silme rotası ve MCP aracı yok; REQ-16. |
| SC-12 | §5 `createDirect` (4)-(6); AC-5; AC-15 | Eylem adları `createProject`, 2 × `createDoc`, `agentCreateProject`; ADR tarihi `YYYY-MM-DD` (imza günü). |
| SC-13 | Summary "Teslim zinciri"; §9; §10 | Zincir §9 sırasıyla uyumlu (P1→P2→P3, P4 paralel); %80 bütçe yedeği: yapılan/kalan rapor, kalan taze ajana alıntıyla. |
| AB-1 | §6 Yetki matrisi; AC-15; Summary | ADR-0003 kısmen değişir (`Kısmen değiştirildi: ADR-0010`); üç yorum yeri `authz.ts:223`, `mcp/tools/capture.ts:7`, `capture/service.ts:143-144`. |
| AB-4 | §5 Teknik karar (Ret listesi) | Env ve `system_flag` kill switch tartıldı ve reddedildi; ADR-0010'da. |
| AB-5 | §0 başlık satırı | Onay politikası WP-14/F-111 (migration 1200) atfı. |
| AB-6 | Summary "Geri dönüşü pahalı" | Dönüşü pahalı liste (enum değeri, alınan kod, `3500`) ADR-0010'a yazılır. |
| AS-1 | REQ-19, REQ-20; §6 araç tablosu; §5 "Ajan kiti"; AC-8 | Başlık/müşteri adı tek satır; `forCeo` `PROJECT_NAME` kaçışlı tek satır. |
| AS-3 | REQ-11; §5 "Ret denetimi"; AC-11 | Kota reddi `denied` yazar; ilk aşımda CEO bildirimi, sonrakilerde yok. |
| AS-4 | REQ-2; §6 Kapsam; AC-2 | `write:projects` ttl ≤ 90 gün, 91 → 422 `ttlDays`. |
| AS-5 | §7 Kalıntı K-c | Idempotency `begin`/`finish` işlem dışı: çökmede `in_flight` kalır; ajan yeni anahtar kullanır. |
| AS-6 | §7 Kalıntı K-a (bu turda tamamlandı) | Yeniden adlandırma kodu serbest bırakmaz (alias dolu, `work/repo.ts:97-98`); izleyen iş: CEO'ya ait "kodu serbest bırak" ayrı spec. |

## Kalıntılar (§7, CEO imzasıyla kabul)

K-a kod işgali/alias (AS-6), K-b `scope_missing` duraklatma sayacına girmez, K-c idempotency `in_flight` (AS-5), K-d bildirim çökmesi (SC-10), K-e süreçler arası yarış (BEGIN IMMEDIATE + `project_code_uq`), K-f okuyan ajanın metni veri sayması.

## Bu turda yapılanlar

- Spec §7 K-a: `work/repo.ts:97-98` atfı eklendi (AS-6).
- `0011-kanit.md`: "Geri alma" bölümü ve doğrulama tablosu eklendi (§10 buna atıf yapıyordu, bölüm yoktu).
- Not: kanıttaki `repo.ts:97-98` yolu `apps/server/src/work/repo.ts`'dir (`projects/repo.ts` yok).

## Kod incelemesi

Kabul edilen artık risk:
- AS-C-1 INFO: Unicode satır/bidi karakterleri tek satır kuralından geçer; markdown kaçışlıdır. Sonraki spec ile ele alınacak. Rapor: `docs/kanit/0011-appsec.md`.
- AS-C-2 INFO: `onDecided` kod denetimi işlem dışında; başlangıç denetimi ve `project_code_uq` ile kapsanır (K-e). Rapor: `docs/kanit/0011-appsec.md`.
- QA-3: gerçek tarayıcıda ekran görüntüsü yok (visual not verified). Rapor: `docs/kanit/0011-qa.md`.

Notlar (INFO):
- QA-4: AC-1 haritası `AgentPanel.lib.test.ts` adını veriyor; kapsam `agentsLib.test.ts`'te. Rapor: `docs/kanit/0011-qa.md`.
- QA-6: tasarım taslağı hâlâ "N CEO kararı" diyor; yalnız tasarım belgesi, kod etkilenmez. Rapor: `docs/kanit/0011-qa.md`.

Düzeltilen (tur 1): QA-1 (kurulum sihirbazı 422 alan hataları `tokenFieldError` ile), QA-2 (politika modu erişilebilir adı sr-only metinle).

## Denetim (internal-auditor, cfc496a)

| id | önem | bulgu | karar |
|---|---|---|---|
| IA-2 | LOW | AC-14 `check --fast` yok: repoda `harness/bin/check` bulunmuyor. | `npm run verify:quick` yerine kullanıldı; cfc496a üzerinde EXIT 0. |
| IA-3 | LOW | Paket satırları dışında dosyalar: P1 `packages/domain/src/types.ts`; P2 `apps/server/src/work/rows.ts`; P3 `apps/web/src/repo/http-client.ts`, `repo/types.ts`, `features/dashboard/copy.ts`, `AgentsTab.tsx`; düzeltme turu `features/setup/AgentPanel.tsx`. | AC'lerin gerektirdiği asgari bağlantı; kapsam genişlemesi yok. Kabul. |
| IA-4 | bilgi | QA-3 LOW olarak kalır (kabul edilen artık risk). | Açık LOW sayısı = 1, sınır 3 içinde; CEO'ya gitmez. QA-3/4/6 raporu `docs/kanit/0011-qa.md`, AS-C raporu `docs/kanit/0011-appsec.md`. |
