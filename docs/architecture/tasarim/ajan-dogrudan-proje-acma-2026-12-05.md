Architecture design: Ajanın MCP ile doğrudan proje açması (ADR-0010 taslağı) | Date: 2026-12-05 | Prepared by: software-architect | Status: ready for review

ADR numarası: ADR-0010 · ADR durumu: Proposed (Önerildi). Hedef konum `docs/mimari/ADR-0010-ajan-dogrudan-proje-acma.md`; mimarın yazma alanı yalnız `docs/architecture/tasarim/` olduğu için taslak burada, taşıma BA'nın ya da ana oturumun işidir.
Lane: 3 (yetki sınırı değişiyor: ADR-0003'teki "Ajan PROJE AÇAMAZ" kuralı gevşiyor).

## Problem and constraints

CEO kararı 2026-12-05: ajanlar TabTab projesini MCP ile doğrudan açabilmeli. Bugün:

- MCP aracı `create_project` (`apps/server/src/mcp/tools/capture.ts:16-46`) yalnız istek açar: `CaptureService.request` (`apps/server/src/capture/service.ts:147-172`) mevcut bir "anchor" projede zarf onayı açar, CEO onaylayınca `onDecided` (`capture/service.ts:174-222`) `system` principal'ı ile `init` çağırır.
- Yetki matrisi: `createProject: C()`, `initProject: C()`, `requestProject: A('write:approvals')` (`packages/domain/src/authz.ts:151,225-226`). Yorum: "ajan proje yalnız ISTER" (`authz.ts:223`, `capture.ts:7`, `capture/service.ts:143-144`).
- ADR-0003: yetki matrisi `domain/authz.ts`'de tek tablo; CEO eylemleri MCP'de reddedilir (`docs/mimari/ADR-0003-ajan-siniri-ve-mcp.md:16`).

Kısıtlar (kaynaktan):

- Üyelik modeli YOK. Tek kiracılı; CEO ve `system` her projeyi görür (`authz.ts:250-254`). Ajanın kapsamı token'ın `projects` alanıdır: `'*'` ya da id/kod listesi (`apps/server/src/agents/service.ts:83-95`; SQL süzgeci id VEYA kod eşler, `apps/server/src/core/scope.ts:72-74`). Projede yalnız `created_by = actorLabel` (ajan için `agentId`) tutulur (`apps/server/src/work/projects.ts:121`, `apps/server/src/work/common.ts:20`).
- Kapsam (scope) enum'u: `read, write:issues, write:questions, write:specs, write:comments, write:docs, write:approvals, gate:*` (`packages/api-contract/src/common.ts:49-60`).
- "Claude'u bağla" kapsam vermezse sunucu varsayılanı `ALL_SCOPES` eksi `gate:*` (`apps/server/src/setup/claude-connect.ts:78`); web varsayılanı da UI listesi eksi `gate:*` (`apps/web/src/features/setup/AgentPanel.lib.ts:5`). Yani enum'a eklenen her yeni kapsam, açıkça dışlanmazsa yeni Claude Code token'larına SESSİZCE verilir.
- Token oluşturma CEO oturumu + isteğe bağlı passkey, denetlenir ve çapalanır (`authz.ts:207`, `agents/service.ts:236-282`). Token'ın kapsamı sonradan değiştirilemez (yalnız iptal/duraklat).
- Kod kuralı: domain `PROJECT_CODE_RE = /^[A-Z]{2,5}$/` (`packages/domain/src/rules/projects.ts:9`); dolu kodlar = tüm `project` satırları (arşivli dahil) + `project_key_alias` eski kodları (`apps/server/src/work/repo.ts:97-99`). Dolu kod 409 `rule_violation` `code: taken` (`projects.ts:19`).
- Proje silme yolu yok; yalnız arşiv (`ProjectService.patch` status `archived`, `work/projects.ts:159-162`; `updateProject: C()`, `authz.ts:154`). İstek metni de "Silinemez, arşivlenebilir" der (`capture/service.ts:165`).
- Git bağlantısı CEO'ya aittir (B4): `connectGit: C()` (`authz.ts:218-219`); `inspectRepo` git kökü, symlink, yasak liste, kullanımda kontrolü yapar (`apps/server/src/git/service.ts:162-192`).
- Hız sınırı: token başına yazma 30/dk, genel 120/dk, bellekte (`apps/server/src/mcp/route.ts:61-62,109-111`).
- Idempotency anahtarı `agent:<agentId>` başına tutulur, token başına değil (`apps/server/src/core/idempotency.ts:76`); MCP yazma araçlarında aynı anahtar + aynı girdi ilk sonucu döner (`apps/server/src/mcp/registry.ts:116-128`).
- İç içe `uow.write` dış işleme katılır (`apps/server/src/core/tx.ts:105-106`): proje + iskelet + plan belgeleri + denetim tek işlemde yazılabilir.

Bulunan sapma (bu işten bağımsız, ama dokunulacak): MCP `Code` şeması `/^[A-Z][A-Z0-9]{1,9}$/` ve "2-10 chars" der (`capture.ts:13`), domain 2-5 büyük harf ister (`rules/projects.ts:9`). Ajan `SR1` ya da `SRABCD` gönderirse MCP kabul eder, domain 422 verir. Yeni araç domain kuralını kullanmalı; eski aracın şeması da düzeltilmeli.

Ölçek: bilinmiyor. Varsayım: tek CEO, 1-5 ajan kimliği, günde 0-3 ajan proje açılışı.

## Quality attributes

| Attribute | Criterion | Source/assumption | Measurement |
|---|---|---|---|
| Yetki | `write:projects` kapsamı olmayan token doğrudan açışta 403 `scope_missing` alır; `project` tablosunda yeni satır 0; `denied` denetim satırı 1. | ADR-0003, `authz.ts:284` | sunucu entegrasyon testi (Vitest, in-memory SQLite) |
| Kapsam bütünlüğü | `write:projects` içeren ve `projects !== '*'` olan token oluşturma isteği 422 döner, satır yazılmaz. Kapsam verilmeden yapılan "Claude'u bağla" token'ında `write:projects` yok. | K-1, K-2 | birim testi `agents/service`, `setup/claude-connect` |
| Atomiklik | Açılışın herhangi bir adımı (iskelet, plan belgesi, denetim) hata verirse `project`, `state`, `label`, `phase`, `document` tablolarında o koddan satır kalmaz. | `tx.ts:105-131` | hata enjeksiyonlu entegrasyon testi |
| Denetim | Her başarılı doğrudan açış tam 1 `agentCreateProject` satırı (çapalı) + 1 `createProject` satırı yazar; `verifyAudit` zinciri geçer. | ADR-0004 | entegrasyon testi + `verifyAudit` |
| Idempotency | Aynı anahtar + aynı girdi ile ikinci çağrı aynı `projectId`'yi `replayed: true` ile döner; ikinci proje satırı yok. Aynı kod, farklı anahtar: 409 `code_taken`. | `registry.ts:116-128` | entegrasyon testi |
| Kill switch | CEO politikayı `session`'a çektiği anda sonraki çağrı (yeniden başlatma yok) 409 `direct_create_disabled` alır. | K-7 | entegrasyon testi |
| Kota | Ajan kimliği başına 24 saatte N'inci açılıştan sonraki çağrı 429 `project_quota` alır (N varsayımı: 3, CEO kararı). | K-8 | entegrasyon testi, saat (Clock) sahte |
| Gecikme | Doğrudan açış p95 < 300 ms (yerel Docker, 1 eşzamanlı ajan, boş DB + 50 proje). | varsayım | QA yerel ölçüm, göreli |

## Component view

### Doğrudan proje açma isteği hangi bileşenlerden geçer?
```mermaid
flowchart LR
  A[Ajan MCP istemcisi] -->|Bearer tt_agent| R[/mcp route: kimlik + hız sınırı/]
  R --> T[runTool: authorize agentCreateProject]
  T --> C[CaptureService.createDirect]
  C --> P[PolicyService: agent_project_create kipi]
  C --> Q[Kota: project.created_by sayımı]
  C --> S[ProjectService.create + DocsService]
  S --> D[(SQLite: project, audit_event)]
  C -.->|COMMIT sonrası| N[CEO bildirimi]
```
Description: istek MCP ucundan girer, yetki ve kapsam domain matrisinde, kill switch ve kota serviste, yazma tek işlemde yapılır; CEO'ya bildirim işlem sonrası gider. Text equivalent:

| Bileşen | Sorumluluk | Dosya |
|---|---|---|
| /mcp route | Bearer doğrulama, token başına 30/dk yazma sınırı | `apps/server/src/mcp/route.ts` |
| runTool | zod ayrıştırma, `authorize`, idempotency, red denetimi | `apps/server/src/mcp/registry.ts:100-146` |
| Yetki matrisi | `agentCreateProject: A('write:projects')` | `packages/domain/src/authz.ts` |
| CaptureService.createDirect (yeni) | kill switch, kota, kod kuralı, tek işlemde açış, denetim, bildirim | `apps/server/src/capture/service.ts` |
| PolicyService | `agent_project_create` etkin kipi (yalnız genel) | `apps/server/src/approvals/policy.ts` |
| ProjectService.create | proje + 7 durum + etiket + ilk faz + `createProject` denetimi | `apps/server/src/work/projects.ts:97-136` |
| Bildirim | CEO'ya "Ajan proje açtı" | `notifications` servisi |

Güven sınırı: ajan token'ı (güvenilmez çağıran) → sunucu. Yeni yazma, en üst seviye kapsayıcıyı (proje) oluşturur; tüm girdi (title, description, customerName) güvenilmez veridir.

## Data model

Yeni tablo yok.

- `project`: mevcut. Ajanın açtığı projede `created_by = agentId` (`projects.ts:121`), `visibility = 'internal'` zorunlu (ajan görünürlük seçemez, `common.ts:23-27`).
- Kota sorgusu: `SELECT COUNT(*) FROM project WHERE created_by = ? AND created_at > ?` (son 24 saat). Tablo küçük; indeks gerekmez (varsayım: < 1000 proje).
- `approval_policy`: yeni `kind = 'agent_project_create'`, yalnız `scope = '*'` satırı geçerli.
- `agent_token.scopes`: JSON metin; yeni değer `write:projects`. `decodeScopes` bilinmeyen kapsamda `null` döner (`agents/service.ts:107-115`), bu yüzden enum'dan değer geri ALINAMAZ (bkz. geri dönüş maliyeti).
- Kişisel veri: `customerName` (kişi ya da şirket adı olabilir) ve serbest metin `title`/`description`. Mevcut alanlar, yeni alan yok.
- Doğrulanmadı: `project.code` üzerinde DB seviyesinde UNIQUE kısıt olup olmadığı (göç dosyasında bulunamadı). Benzersizlik bugün `takenProjectCodes` + `BEGIN IMMEDIATE` ile korunuyor (`projects.ts:100`, `tx.ts:110`). BA kontrol etsin; yoksa UNIQUE indeks spec'e girsin.
- Göç: `approval_policy.kind` üzerinde CHECK kısıtı varsa genişletilir (doğrulanmadı). Geri göç: yeni kind satırları silinir.

## API and identity

Yeni MCP aracı `create_project_direct` (mevcut `create_project` sözleşmesi değişmez).

- Girdi (strict): `code` (domain `PROJECT_CODE_RE`), `title`, `description?`, `customerName?`, `startDate`, `targetDate`, `idempotencyKey` (zorunlu). `repoPath`, `defaultBranch`, `visibility`, `anchorProjectId` YOK.
- Çıktı: `{ projectId, code, state: 'created', docs: [{ id, key, audience }] }`.
- `action: 'agentCreateProject'`, `recordType: 'project'`, `recordId: (i) => i.code` (red satırında proje id'si henüz yok).
- Hata kodları: 403 `scope_missing`; 409 `rule_violation` + `code: taken` (arşivli ve alias dahil); 409 `direct_create_disabled` (kill switch); 429 `project_quota`; 422 `validation_failed`.
- Akış (`CaptureService.createDirect`, tek `uow.write`): (1) principal ajan mı ve `projects === '*'` mı (savunma derinliği), (2) `effectivePolicyMode(db, null, 'agent_project_create')` `auto` değilse 409, (3) kota, (4) `projects.create(ctx, …)` (ajan principal'ı ile; kodu işlem içinde yeniden denetler), (5) iki plan belgesi `docs.createDocument` (`kind: 'plan'`, taslak), (6) `tx.audit({ action: 'agentCreateProject', … }, { anchor: true })`. COMMIT sonrası CEO bildirimi.
- `init()` (`capture/service.ts:108-139`) KULLANILMAZ: var olan kodda "eksikleri tamamla" davranışı ajanın CEO projesine plan belgesi eklemesine yol açar. Plan belgesi şablonu (`PLAN_DOCS`, `capture/service.ts:31-34`) ortak kalır.
- `create_project` (istek yolu) aynen kalır; kapsamı olmayan token'lar için tek yol budur. Açıklamasına "doğrudan açma izniniz varsa `create_project_direct`" cümlesi eklenir; `Code` şeması domain kuralına çekilir.

Kimlik: `Bearer tt_agent_…`, değişiklik yok. Yetki noktası iki katman: domain `authorize` (`registry.ts:112`) + servis içi kontrol (kill switch, `'*'`, kota).

## Deployment

Değişiklik yok: aynı imaj, aynı DB. Geri alma: kill switch (çalışma anında, CEO) → token iptali (CEO) → kod geri alma (sürüm). Yeni ortam değişkeni yok.

## Options and trade-offs

| Decision | Option | Pro | Con | Cost of backing out | Recommendation |
|---|---|---|---|---|---|
| K-1 Kim doğrudan açar | (a) mevcut `write:approvals` | sıfır değişiklik | varsayılan olarak tüm Claude Code token'larında var (`claude-connect.ts:78`): CEO izni olmadan her mevcut token yetki kazanır | düşük kod, yüksek güven | hayır |
| | (b) yeni kapsam `write:projects`, açık seçimle verilir | CEO token başına bilerek verir; iptal token başına; denetimde görünür (`agents/service.ts:267-277`) | enum + iki varsayılan listede dışlama gerekir | orta: enum değeri geri alınamaz (`agents/service.ts:107-115`), yalnız kullanımdan kalkar | **evet** |
| | (c) ajan kimliği izin listesi (`claude-code`) | basit | token başına iptal yok; kod sabiti | düşük | hayır |
| | (d) istek zarfını politika `auto` ile kendiliğinden onaylat | mevcut akış | `onDecided` `decided_by === 'ceo'` ister (`capture/service.ts:185`); anchor proje şartı kalır; zarf gürültüsü | orta | hayır |
| K-2 Hangi projeleri kapsar | (a) `write:projects` yalnız `projects: '*'` token'a verilir | yeni proje kendiliğinden kapsamda; token grant'ı değişmez | liste kapsamlı token proje açamaz | düşük | **evet** |
| | (b) açılışta token listesine yeni id eklenir | dar kapsam korunur | CEO'nun imzaladığı grant değişir (`tokenChallenge` kapsam+proje bağlar, `domain/hash.ts:84-85`) | yüksek | hayır |
| | (c) kod token listesinde önceden yazılıysa açılır (scope id VEYA kod eşler, `scope.ts:73`) | dar ve önceden onaylı | `canAccessProject` yalnız id eşler (`authz.ts:253`): iki kural ayrışır | orta | hayır (ileride bakılabilir) |
| K-3 Araç sözleşmesi | (a) yeni araç `create_project_direct`, eski araç aynen | sözleşmeler ayrı, eski ajanlar kırılmaz, ayrı yetki eylemi | iki araç | düşük | **evet** |
| | (b) tek araç, kapsama göre `created`/`requested` birleşik çıktı | tek ad | aynı çağrı iki farklı etki; `anchorProjectId` doğrudan yolda anlamsız | orta | hayır |
| K-4 Kod çakışması / idempotency | (a) dolu kod (arşivli + alias dahil) 409; tekrar yalnız aynı idempotency anahtarıyla | ajan mevcut projeyi "sahiplenemez" | ajan yanlış anahtarla tekrar denerse 409 görür | düşük | **evet** |
| | (b) `init()` upsert'i (var olan kodda eksikleri tamamla) | doğal idempotent | ajan CEO projesine yazar; sınır ihlali | yüksek | hayır |
| K-5 repoPath | (a) doğrudan yolda kabul edilmez; depo bağlantısı CEO'da ya da istek yolunda kalır | B4 sınırı korunur (`authz.ts:218-219`); ajan için dosya sistemi yoklama yüzeyi açılmaz | depo bağlamak ikinci adım ister | düşük | **evet** |
| | (b) kabul, işlem içinde `inspectRepo` + `connect` (`capture/service.ts:196-208` gibi) | tek adım | ajan CEO onayı olmadan git bağlantısı kurar; genel `invalid_repo_path` bile bir yoklama kanalıdır | orta | hayır |
| K-6 Geri alma | (a) yalnız CEO arşivler (mevcut `updateProject: C()`); silme yok | mevcut yol, ek yetki yok | kod kalıcı olarak dolu kalır (arşiv ve alias kodu bırakmaz) | yok | **evet** |
| | (b) ajan kendi açtığını 1 saat içinde arşivleyebilir | ajan hatasını düzeltir | yeni ajan yazma yetkisi; kod yine dolu kalır, kazanç az | orta | hayır |
| | (c) CEO'ya "boş ajan projesini kalıcı sil" | kodu serbest bırakır | silme + denetim zinciri bağları; ayrı spec | yüksek | ayrı iş (Type 1 soru) |
| K-7 Kill switch | (a) ortam değişkeni | basit | yeniden başlatma; denetimsiz; CEO UI'dan çekemez | düşük | hayır |
| | (b) `approval_policy` yeni kind `agent_project_create`, yalnız genel; `auto` = açık, `session`/`webauthn` = kapalı | mevcut ekran, CEO oturumu + isteğe bağlı passkey, denetlenir ve çapalanır (`policy.ts:82-110`); anında etkili | "onay kipi" anlamı zorlanır (burada aç/kapa) | düşük | **evet**, (c) ile birlikte |
| | (c) yalnız token iptali | mevcut | tümünü kapatmak için her token tek tek | yok | (b)'ye ek |
| K-8 Kota | (a) yalnız mevcut 30/dk yazma sınırı | ek iş yok | dakikada 30 proje açılabilir; kodlar kalıcı dolar | yok | hayır |
| | (b) DB'den sayılan ajan başına 24 saat kotası (`project.created_by`) | yeniden başlatmada sıfırlanmaz; kod işgalini sınırlar | sayı CEO kararı | düşük | **evet** (varsayım N = 3) |

## Decisions expensive to reverse

- Yeni kapsam `write:projects` (K-1): enum değeri token satırlarına girer; değer silinirse o token'lar çözümlenemez (`agents/service.ts:107-115`). Geri çıkış: önce tüm `write:projects` token'larını iptal, sonra değeri "kullanımdan kalktı" bırak. → ADR draft: yes (bu belge, ADR-0010).
- Ajanın açtığı projelerin kodları kalıcıdır (K-4, K-6): proje silinmez, arşiv kodu bırakmaz. Her ajan açılışı bir kodu sonsuza dek tüketir. → ADR draft: yes (ADR-0010 içinde).
- ADR-0003 kuralı değişir ("CEO'ya ait eylemler MCP'de yok" listesinden proje açma çıkar). → ADR-0003'e "ADR-0010 ile kısmen değişti" notu.

### ADR-0010 taslağı (docs/mimari'ye taşınacak metin)

```
# ADR-0010: Ajanın MCP ile doğrudan proje açması

- Durum: Önerildi (Proposed) · Tarih: 2026-12-05 · İlgili: ADR-0002, ADR-0003, ADR-0004, ADR-0008

## Bağlam
CEO kararı 2026-12-05: ajan proje açabilmeli. Bugün `create_project` yalnız zarf onayı açar (WP-10/F-29). ADR-0003 proje açmayı CEO eylemi sayar.

## Karar (öneri)
- Yeni kapsam `write:projects`. Hiçbir varsayılan listeye girmez (Claude'u bağla sunucu ve web varsayılanı dışlar); CEO token oluştururken açıkça seçer. Yalnız `projects: '*'` token'a verilebilir (422 aksi halde).
- Yeni eylem `agentCreateProject: A('write:projects')`, yeni MCP aracı `create_project_direct`. `createProject` ve `initProject` CEO eylemi kalır.
- Açılış tek işlemde: proje + iskelet + iki plan taslağı + `agentCreateProject` denetim satırı (çapalı). Görünürlük `internal`. Depo bağlama yok.
- Dolu kod (arşivli ve alias dahil) 409; tekrar yalnız aynı idempotency anahtarıyla.
- Geri alma yalnız CEO: arşiv. Silme yok.
- Kill switch: `approval_policy` kind `agent_project_create` (yalnız genel kapsam), `auto` açık, `session`/`webauthn` kapalı. Ek kilit: token iptali.
- Kota: ajan kimliği başına 24 saatte N proje (N CEO kararı).
- Kapsamı olmayan token'lar için `create_project` istek yolu aynen kalır.

## Alternatifler
`write:approvals` kapsamını kullanmak (her mevcut token sessizce yetki kazanır), istek zarfını `auto` onaylamak, token listesini açılışta genişletmek, ortam değişkeni kill switch. Gerekçeler tasarım belgesinde.

## Sonuçlar
- Her doğrudan açış denetimde iki satır (`agentCreateProject` çapalı + `createProject`), redler `denied`.
- Kod kalıcı tüketilir; kota bu yüzden zorunlu.
- `write:projects` enum'dan geri alınamaz; geri çıkış token iptali + kill switch.
```

## Unknowns and assumptions

- Varsayım: kota N = 3 / 24 saat / ajan kimliği. CEO kararı (Type 1 soru 1).
- Varsayım: kill switch varsayılanı `auto` (açık). Gerekçe: kapsam varsayılan olarak hiçbir token'da yok, yani dağıtım tek başına davranış değiştirmez; CEO kararı da "açabilsin" diyor. Alternatif: varsayılan `session` (iki ayrı CEO eylemi gerekir). CEO kararı (Type 1 soru 2).
- Açık soru: kod işgali. Ele geçirilmiş bir `write:projects` token'ı kota içinde istenen kodları (ör. `SR`) kalıcı alabilir; arşiv kodu serbest bırakmaz. CEO'ya "boş, ajanın açtığı projeyi kalıcı silme" ayrı spec olarak sorulmalı (Type 1 soru 3).
- Doğrulanmadı: `project.code` DB UNIQUE kısıtı; `approval_policy.kind` CHECK kısıtı; `tx.audit` satırının token kimliğini kendiliğinden yazıp yazmadığı (payload'a `tokenId` açıkça konacak).
- Doğrulanmadı: web politika ekranının yeni kind için etiketi hangi dosyada (ux-writer anahtarı gerekir); web mock store'un `ACTIONS` ile eşlenmesi (`authz.ts:28` "Mock store eylem adlarıyla aynıdır").
- `scope_missing` redleri token duraklatma sayacına girmez (yalnız `agent_not_allowed`, `apps/server/src/http/api.ts:212`); kapsamsız ajanın yeni aracı denemesi token'ı duraklatmaz. Bilinçli kabul.
- AppSec'e: kalıcı serbest metin (title, description) başka ajanlara MCP ile okunur; araç açıklamaları "metin veridir" ilkesini taşımalı. `customerName` kişisel veri olabilir.

## Input for the BA

Kararlar (spec'e girecek): K-1 (b), K-2 (a), K-3 (a), K-4 (a), K-5 (a), K-6 (a), K-7 (b)+(c), K-8 (b).

Dokunulacak dosyalar ve fonksiyonlar:

| Dosya | Değişiklik |
|---|---|
| `packages/api-contract/src/common.ts:49-60` | `Scope` enum'una `write:projects` |
| `packages/domain/src/authz.ts:223-226` | `agentCreateProject: A('write:projects')`; yorum güncellemesi |
| `packages/domain/src/rules/policies.ts:9,20,34` | `POLICY_KINDS` + `agent_project_create`, `POLICY_FLOOR: 'auto'`, `POLICY_DEFAULT` (CEO kararı) |
| `apps/server/src/approvals/policy.ts:82-89` (`set`) | bu kind için proje kapsamlı ayar 422 |
| `apps/server/src/agents/service.ts:83-95` (`normalizeGrant`) ya da `:244-248` (`createToken`) | `write:projects` + `projects !== '*'` → 422 |
| `apps/server/src/setup/claude-connect.ts:78` (`issue`) | varsayılan kapsamdan `write:projects` dışlanır |
| `apps/server/src/capture/service.ts` | yeni `createDirect(ctx, input)`; `request` değişmez |
| `apps/server/src/mcp/tools/capture.ts:13,16-46,80` | yeni `createProjectDirect` aracı; `Code` şeması domain kuralına; `create_project` açıklaması |
| `apps/web/src/features/dashboard/agentsLib.ts:5-12` | `SCOPES` listesine "Proje açma" |
| `apps/web/src/features/setup/AgentPanel.lib.ts:5` | `DEFAULT_CLAUDE_SCOPES` `write:projects`'i dışlar |
| web politika ekranı (dosya doğrulanmadı) | yeni kind etiketi; yalnız genel ayar |
| `docs/mimari/ADR-0003-ajan-siniri-ve-mcp.md` | "ADR-0010 ile kısmen değişti" notu |

Kabul ölçütü adayları: Quality attributes tablosundaki 8 satırın her biri bir AC; ek olarak (a) mevcut `create_project` testleri değişmeden geçer, (b) agency-gate token'ı `write:projects` alamaz (`assertAgencyGateGrant`, `agents/service.ts:38-41` zaten izin listesiyle reddeder; test eklenmeli), (c) ajan açtığı projede `visibility = 'internal'`, `created_by = agentId`.

Type 1 sorular (CEO'ya, öneriyle): (1) kota sayısı, öneri 3/24 saat; (2) kill switch varsayılanı, öneri `auto`; (3) kalıcı silme ayrı spec mi, öneri evet, bu spec'te yok.

Riskler: kod işgali (K-6), kapsamın sessizce varsayılana girmesi (K-1, iki varsayılan listesi testle kilitlenmeli), MCP `Code` şeması sapması (mevcut hata).

Kapılar: appsec (yetki sınırı), architecture-board (bu tasarım), spec-critic. Yeni bağımlılık yok.
