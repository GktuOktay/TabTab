Status: Done (PR #30 merged 2026-12-06, 5d6b62d)
- İmza: CEO, 2026-12-05, sohbet; A-1 (kota 3/24 sa, kill switch varsayılan auto, kalıcı silme kapsam dışı) ve §7 kalıntıları K-a..K-f kabul edildi
Lane: 3 (yetki sınırı: ajana yeni kapsamlı eylem, ADR-0003'ü kısmen değiştirir (ADR-0010); yeni yazma yolu, migration)
Sensitive area: yetki sınırı (ajan token kapsamı, proje oluşturma); kişisel veri (`customerName`, serbest metin)
Unlocks: none

# spec-0011 · Ajanın MCP ile doğrudan proje açması (`write:projects`, `create_project_direct`)

- Tarih: 2026-12-05 · İstek: CEO (§1). Tasarım: `docs/architecture/tasarim/ajan-dogrudan-proje-acma-2026-12-05.md` (K-1..K-8, ADR-0010 taslağı). Bağlam: ADR-0003 (ajan sınırı), ADR-0004 (denetim), ADR-0005 (yedek), onay politikası WP-14/F-111 (migration 1200). Kanıt (file:line): `docs/kanit/0011-kanit.md`.

## Summary

**Sorun.** Bugün ajan proje açamaz: MCP `create_project` yalnız zarf onayı açar; CEO onaylayınca `system` projeyi kurar. CEO kararı 2026-12-05: ajanlar TabTab projesini MCP ile doğrudan açabilmeli.

**Hedef.** CEO'nun açıkça yetki verdiği ajan token'ı onay beklemeden tek çağrıyla proje açar. Diğer token'lar için istek yolu (`create_project`) aynen kalır.

**Çözüm (mimar önerisi: K-1 b, K-2 a, K-3 a, K-4 a, K-5 a, K-6 a, K-7 b+c, K-8 b).**
- Yeni kapsam `write:projects`: varsayılanlarda yok; yalnız `projects: '*'` ve ≤ 90 gün token'a; agency-gate alamaz.
- Yeni ajan eylemi `agentCreateProject: A('write:projects')`, MCP aracı `create_project_direct`. `createProject`, `initProject`, `updateProject` CEO eylemi kalır: ADR-0003 kuralı gevşemez, yeni bir ajan eylemi eklenir (ADR-0010).
- Tek işlem: proje + iskelet + iki plan taslağı + çapalı denetim. `internal`, `created_by` = ajan, `repoPath` yok.
- Dolu kod (etkin, arşivli, alias) 409. Bekleyen eski istek onayda kod doluysa `code_taken` ile düşer; CEO `init` ajan projesine 409.
- Başlık ve müşteri adı tek satır; ajan kitinde ajan başlığı kaçışlanır.
- Kill switch: `approval_policy` kind `agent_project_create`, yalnız genel; `auto` açık (varsayılan), `session`/`webauthn` kapalı.
- Kota: ajan başına kayan 24 saatte 3; aşım 429 + `denied` + ilk aşımda CEO bildirimi.
- Başarıda CEO bildirimi. Geri alma yalnız CEO: arşiv; silme yok.
- Ek düzeltme: MCP `Code` şeması (2-10) domain kuralına (`^[A-Z]{2,5}$`) çekilir.

**Kararlar (Type 1, A-1).** Kota 3/24 sa/ajan; kill switch varsayılanı `auto`; kalıcı silme kapsam dışı.

**Geri dönüşü pahalı.** `write:projects` enum değeri; ajanın aldığı kod; migration `3500` (eski sürüm açılmaz → kod geri alma = güncelleme öncesi yedek, §10). ADR-0010 kaydeder.

**Etki.** contract, domain, sunucu, web, belgeler (§9); yeni bağımlılık, env, altyapı yok; ≈ 24 dosya → `delivery-manager`.

**Teslim zinciri.** [spec-critic ‖ appsec ‖ architecture-board] (tur 1 katlandı) → ux-writer (§4 anahtarları) → BA §4'e işler → CEO imzası → delivery-manager → P1 → P2 → P3; P4 imzadan sonra paralel → [qa-engineer ‖ appsec] → internal-auditor → quality-office.

## 1. CEO'nun cümlesi (kayıt)

> "Ajanlar TabTab projesini MCP ile doğrudan açabilsin." (CEO, 2026-12-05; ana oturum aktarımı)

**Yorumum.** (1) "Ajanlar" = CEO'nun bu yetkiyi bilerek verdiği token'lar; mevcut token'lar sessizce yetki kazanmaz (K-1). (2) "Doğrudan" = CEO onayı beklemeden; CEO sonradan görür (bildirim + denetim) ve tek ayarla kapatabilir (K-7). (3) Depo bağlama, silme ve görünürlük seçimi "proje açma"ya dahil değildir.

## 2. Mevcut durum (kanıt)

`docs/kanit/0011-kanit.md`: mevcut durum ve gate turu 1 doğrulamaları.

## 3. Gereksinimler (EARS)

- **REQ-1** Sistem `write:projects` kapsamını tanır; kapsam hiçbir varsayılan kapsam kümesinde yer almaz.
- **REQ-2** Herhangi bir token verme isteği `write:projects` içerip proje erişimi `'*'` değilse ya da geçerliliği 90 günü aşıyorsa, sistem reddeder ve token yazmaz.
- **REQ-3** agency-gate token'ı `write:projects` alamaz.
- **REQ-4** `write:projects` kapsamlı, `'*'` erişimli ajan doğrudan açma isterse ve kill switch açık, kota boş, kod boşsa, sistem projeyi iskeleti ve iki plan taslağıyla tek işlemde açar.
- **REQ-5** Ajanın açtığı proje `internal` açılır ve açan ajanın kimliğini taşır; ajan görünürlük, depo yolu ya da dal seçemez.
- **REQ-6** Kapsamı olmayan ajan doğrudan açma isterse sistem reddeder; her doğrudan açma reddi (kota dahil) bir `denied` denetim kaydı bırakır.
- **REQ-7** İstenen kod etkin, arşivli ya da alias olarak doluysa sistem reddeder ve mevcut projeye hiçbir şey yazmaz.
- **REQ-8** Aynı ajan aynı idempotency anahtarı ve aynı girdiyle tekrar isterse sistem ikinci proje açmadan ilk sonucu döner.
- **REQ-9** Kill switch kapalıysa sistem doğrudan açmayı reddeder; değişiklik yeniden başlatmasız sonraki çağrıda etkilidir.
- **REQ-10** Kill switch yalnız genel ayardır; proje bazında ayar reddedilir.
- **REQ-11** Bir ajan son 24 saatte 3 proje açtıysa sistem dördüncüyü reddeder ve ilk aşımda CEO'ya bildirim gönderir.
- **REQ-12** Açılışın herhangi bir adımı başarısız olursa sistem o açılıştan proje, iskelet ya da belge kaydı bırakmaz.
- **REQ-13** Başarılı açılıştan sonra sistem CEO'ya ajan kimliği ve kodlu bildirim gönderir; bildirim hatası açılışı geri almaz.
- **REQ-14** Her başarılı açılış denetim zincirine çapalı bir `agentCreateProject` kaydı yazar.
- **REQ-15** İki proje açma aracı da kodu domain kuralıyla (2-5 büyük harf) doğrular.
- **REQ-16** Ajan açtığı projeyi arşivleyemez ya da silemez.
- **REQ-17** Bekleyen bir proje isteği onaylandığında kod artık doluysa sistem isteği başarısız sayar ve mevcut projeye yazmaz.
- **REQ-18** CEO'nun proje kurulum çağrısı ajanın açtığı bir projenin koduyla gelirse sistem reddeder.
- **REQ-19** Doğrudan açmada başlık ya da müşteri adı satır sonu ya da kontrol karakteri içerirse sistem reddeder.
- **REQ-20** Ajanın açtığı projenin başlığı ajan kitinde biçimlendirme olarak değil düz metin olarak görünür.

## 4. Ekran durumları

Yeni ekran yok; iki ekrana öğe eklenir. Metinler `docs/kanit/0011-copy-deck.md` (anahtar, TR, EN, a11y); testler anahtarla doğrular.

| Ekran | Öğe | Durumlar |
|---|---|---|
| Ajan token formu (`agentsLib.ts`, `AgentPanel`) | Kapsam kutusu `agents.token.scope.projects.label` "Proje açma" (`write:projects`), varsayılan **işaretsiz**; yardım `agents.token.scope.projects.help` | boş/yükleniyor/yetkisiz: değişmez (form yalnız CEO'ya); hata: işaretli + proje listesi → 422 `agents.token.scope.projects.error.allProjects`, süre > 90 gün → 422 `agents.token.scope.projects.error.ttl`, alan altında; başarı: kapsam listesinde `agents.token.scope.projects.label` |
| Politika ekranı (`PoliciesTab.tsx`) | Satır `policies.directCreate.row.label` "Ajanın doğrudan proje açması"; `auto` = `policies.directCreate.mode.auto` "Açık", `session`/`webauthn` = `policies.directCreate.mode.gated` "Kapalı (ajan yalnız istek açar)" | genel kapsamda düzenlenir; proje kapsamında `policies.directCreate.scope.readonly` notuyla salt okunur; kaydetme hatası mevcut durum; yükleniyor/boş/yetkisiz değişmez |
## 5. Teknik karar

Alternatifler: tasarım K-1..K-8. Ret: `write:approvals` (her token yetki kazanır), `init()` upsert'i (ajan CEO projesine yazar), env ve `system_flag` kill switch (ADR-0010).

### Doğrudan açma çağrısı hangi denetimlerden hangi sırayla geçer?
```mermaid
flowchart LR
  A[create_project_direct] --> B{Şema + kapsam}
  B -->|red| X[Red + denied satırı]
  B --> R{Aynı anahtar?}
  R -->|evet| RP[İlk sonuç]
  R --> C{Kill switch auto?}
  C -->|hayır| X
  C --> D{İşlem içinde: kota < 3, kod boş?}
  D -->|hayır| X
  D --> E[Yazma, COMMIT, bildirim]
```
Description: şema ve kapsam, idempotency, kill switch, sonra işlem içinde kota ve kod; her ret `denied` yazar. Text equivalent: şema 422 / kapsam 403 → replay → kill switch ≠ `auto` 409 → (işlem) kota ≥ 3 429, kod dolu 409 → yazma, COMMIT, bildirim.

**Sıra (`runTool`, bağlayıcı).** şema 422 → yetki 403 `scope_missing` → bakım 503 → idempotency (alan ajan başına `agent:<agentId>`; aynı girdi → replay; farklı girdi → 422 `idempotency_mismatch`; sürüyor → 409 `idempotency_in_flight`) → yazma hızı 429 → `createDirect`. Reddedilen çağrı anahtarı tüketmez (anahtar silinir).

**`CaptureService.createDirect`** (yeni). Tek `uow.write` (`BEGIN IMMEDIATE`; iç yazmalar dış işleme katılır): (1) principal ajan değil ya da `projects !== '*'` → 403 `forbidden`; (2) kill switch ≠ `auto` → 409 `direct_create_disabled`; (3) kota: `created_by` = ajan ve `created_at > now − 24 sa` (`Clock`) proje sayısı, arşivliler dahil; ≥ 3 → 429 `project_quota`; (4) `ProjectService.create` (içinde yetki yok; kod/alias doluluğu işlem içinde → 409 `rule_violation` `taken`); (5) `PLAN_DOCS` iki belge `docs.createDocument` (`kind: 'plan'`, `book: 'Planlar'`, `status: 'draft'`, markdown); (6) `tx.audit({ action: 'agentCreateProject', recordType: 'project', recordId: projectId, payload: { agentId, tokenId, code, projectId } }, { anchor: true })`. `createProject`, 2 × `createDoc`, `agentCreateProject` aktörü ajandır. `init()` kullanılmaz. COMMIT sonrası `notifications.notify({ event: 'info', title: 'Ajan proje açtı: <code> (<agentId>)', projectId, toPath: '/projeler', record: null })`, `try/catch` + log.

**Ret denetimi.** Her ret `auditDenied` ile kendi yazımında, geri alınan işlemin dışında `denied` yazar (422, 403, 503, 409, 429 `project_quota`). `registry.ts:142` 429'u atlar; `project_quota` istisnadır, yazma hızı 429'u denetimsiz kalır. `project_quota`'da o ajanın son 24 saatte önceki `project_quota` `denied` satırı yoksa CEO'ya "Ajan proje kotasını aştı: <agentId>" bildirimi (işlem dışında).

**İstek yoluyla çakışma.** `onDecided`, `init` öncesi kod doluysa isteği `failed`/`code_taken` yapar, mevcut "Proje isteği başarısız" bildirimini gönderir, projeye yazmaz. `init` (CEO rotası `POST /projects:init` dahil) proje varsa ve `created_by` ajan etiketiyse 409 `rule_violation` `taken`; CEO ve `system` projelerinde mevcut davranış kalır.

**Ajan kiti.** `agentkit` `forCeo`: proje ajan açtıysa `PROJECT_NAME` başlığın kaçışlı tek satırı (kontrol karakteri → boşluk; `` \ ` * _ [ ] < > # | `` ters bölüyle); CEO projelerinde değişmez.

## 6. Veri ve API sözleşmesi

**Kapsam.** `Scope` enum'u (`api-contract/src/common.ts`) + `write:projects`; `claude-connect.ts:78` ve `AgentPanel.lib.ts:5` `gate:*` ile birlikte dışlar. Kural `normalizeGrant` içinde; tüm verme yolları ondan geçer (`createToken`, challenge `bind`, `claude-connect`; ayrı güncelleme yolu yok): `write:projects` ∧ `projects ≠ '*'` → 422 `validation_failed` `{ path: 'scopes', message: 'write:projects requires projects "*"' }`; `write:projects` ∧ `ttlDays > 90` → 422 `{ path: 'ttlDays' }`.

**Politika.** `POLICY_KINDS` + `agent_project_create`; `POLICY_FLOOR = 'auto'`, `POLICY_DEFAULT = 'auto'`; contract `PolicyKind` aynı. `PolicyService.set`: bu kind + `input.project` → 422 `validation_failed` `{ path: 'project', code: 'global_only' }`. `policyKindFor` bu kind'ı döndürmez.

**Migration** `apps/server/migrations/3500_agent_project_create.sql` + `meta/_journal.json`: `approval_policy` yeniden kurulur (aynı PK `(scope, kind)`, `mode` CHECK, `updated_by DEFAULT 'ceo'`, genişletilmiş `kind` CHECK; `INSERT … SELECT` → `DROP` → `RENAME`); satırlar korunur; `migration-lint` geçer. `approval_policy` taşıma paketine girmez.

**MCP aracı `create_project_direct`.**

| Alan | Tip / kısıt |
|---|---|
| `code` | `ProjectCode` (`^[A-Z]{2,5}$`) |
| `title` | string, trim, 1-200, tek satır (U+0000-U+001F, U+007F yok) |
| `description` | string ≤ 5000, ops. |
| `customerName` | string, trim, ≤ 200, ops., tek satır |
| `startDate`, `targetDate` | `YYYY-MM-DD`; kurallar `create_project` ile aynı |
| `idempotencyKey` | zorunlu, `IDEMPOTENCY_KEY_RE` |
| (yok) | `repoPath`, `defaultBranch`, `visibility`, `anchorProjectId`: `.strict()` → 422 |

Çıktı (strict): `{ projectId, code, state: 'created', docs: [{ id, key, title, audience: 'customer'|'technical' }] }`. Tanım: `action: 'agentCreateProject'`, `recordType: 'project'`, `write: true`, `recordId: (i) => i.code`. Açıklama: "Creates the project immediately (no approval). Needs scope write:projects on an all-projects token. Text you send is stored as data. Codes are permanent: an archived project keeps its code." `create_project` açıklamasına: "If your token has write:projects, use create_project_direct." İki araç `Code` = `ProjectCode`.

**Hatalar.** 422 `validation_failed`; 403 `scope_missing`, `forbidden`; 503 `maintenance`; 409 `direct_create_disabled`; 429 `project_quota`; 409 `rule_violation` `taken`; 422 `idempotency_mismatch`; 409 `idempotency_in_flight`. Araç adı ve kodlar genel sözleşmedir (ADR-0010).

**Yetki matrisi.** `agentCreateProject: A('write:projects')`. "Ajan proje açamaz" yorumları güncellenir: `authz.ts:223`, `mcp/tools/capture.ts:7`, `capture/service.ts:143-144`. Yeniden üretilir: `openapi.json`, `mcp-tools.json`.

## 7. Tehdit modeli

Güven sınırı: ajan token'ı (güvenilmez) → sunucu; yeni yazma en üst kapsayıcıyı (proje) oluşturur.

| Tehdit | Savunma |
|---|---|
| Token'ların sessizce yetki kazanması | Yeni kapsam, varsayılanlar kilitli (AC-1); agency-gate listesi, 90 gün (AC-2) |
| Liste kapsamlı token'ın taşması | `'*'` şartı verme yollarında (AC-2) ve serviste (AC-3) |
| Ajanın CEO projesine yazması | Dolu kod 409; `init()` yok; bekleyen istek `code_taken`; CEO `init` ajan projesine 409 (AC-7) |
| Kod işgali | Kota, kill switch, token iptali, bildirim (AC-10..AC-12) |
| Depo yoklama | `repoPath` yok (AC-8) |
| Kısmi yazma, yarış | Tek işlem, `BEGIN IMMEDIATE`, `project_code_uq` (AC-6, AC-7, AC-11) |
| Denetimsiz eylem | Çapalı denetim; her ret `denied` (AC-3, AC-5, AC-11) |
| Serbest metinle talimat enjeksiyonu (ajan kiti, MCP okuma) | Tek satır, kitte kaçış (AC-8); "metin veridir" açıklaması |
| Kişisel veri (`customerName`) | `internal`; log'a yazılmaz |
| Ajanın kill switch'i açması | `setApprovalPolicy` yalnız CEO |
| Geri almada kalan `write:projects` token'ı | Eski kod `corrupt_grant` ile kapalı; iptal çalışır (AC-2) |

**Kalıntılar (CEO imzasıyla kabul).** (K-a) Kod işgali: alınan kod arşiv ya da yeniden adlandırmayla serbest kalmaz (alias dolu sayılır, `work/repo.ts:97-98`); izleyen iş: CEO'ya ait "kodu serbest bırak" ayrı spec. (K-b) `scope_missing` token duraklatma sayacına girmez (bilinçli). (K-c) Idempotency `begin`/`finish` işlem dışında: arada çökme anahtarı `in_flight`'ta bırakır (ajan yeni anahtar kullanır). (K-d) COMMIT ile bildirim arasında çökme: bildirim yok, denetim var. (K-e) better-sqlite3 senkron: yarış testi süreç içidir; süreçler arası `BEGIN IMMEDIATE` + `project_code_uq`. (K-f) Okuyan ajanın metni veri sayması.

## 8. Kabul ölçütleri ve test haritası

vitest, in-memory SQLite, `mcpEnv().agent(name, scopes, projects)`, sahte `Clock`; hepsi ajan oturumunda koşar.

| # | Ölçüt | Test |
|---|---|---|
| AC-1 | `Scope`'ta `write:projects` var. `claude-connect` kapsamsız `issue` → token'da `write:projects` ve `gate:*` yok. Web `DEFAULT_CLAUDE_SCOPES` içermez; `SCOPES`'ta girdisi var. | `claude-connect.test.ts`; web `AgentPanel.lib.test.ts`, `agentsLib.test.ts` |
| AC-2 | `createToken`, challenge `bind`, `claude-connect` açık kapsam: `write:projects` + liste → 422 `scopes`; `'*'` + `ttlDays: 91` → 422 `ttlDays`; `'*'` + 90 → başarı; redde `agent_token` sayısı sabit. agency-gate + `write:projects` → 422. `grep 'normalizeGrant('` yalnız bu yollar. Bilinmeyen kapsamlı (`write:future`) DB token'ı → `corrupt_grant`; `revokeToken` başarılı, `revoked_at` dolu. | `test/agents/*`, `claude-connect.test.ts` |
| AC-3 | Domain: `agentCreateProject` = ajan, `write:projects`; `createProject`, `initProject`, `updateProject` CEO-only. Kapsamsız token → 403 `scope_missing`, proje yok, 1 `denied` (`recordId` = kod). `write:projects` token'ı REST `POST /api/v1/projects` ve arşiv `PATCH` → 403 `agent_not_allowed`. Liste erişimli kapsamlı token (DB satırı) → 403 `forbidden`. Proje silme rotası ve MCP aracı yok. | domain authz testi; `agent-forbidden.test.ts`, `test/capture/direct.test.ts` (yeni) |
| AC-4 | Mutlu yol: `state: 'created'`, `docs` 2 (`audience` `customer`, `technical`); belgeler `kind: 'plan'`, `status: 'draft'`, `book: 'Planlar'`; `created_by` = ajan etiketi, `visibility = 'internal'`; iskelet sayıları `ProjectService.create` ile aynı; `list_projects` yeni projeyi döner. | `direct.test.ts` |
| AC-5 | Denetim: tam 1 `agentCreateProject` (çapalı; payload `agentId`, `tokenId`, `code`, `projectId`), 1 `createProject`, 2 `createDoc`, başka yok; aktör ajan; `verifyAudit` geçer. | `direct.test.ts` |
| AC-6 | Throw enjeksiyonu (plan belgesi; `agentCreateProject` denetimi; ayrı ayrı): `project`, `issue_state`, `label`, `phase`, `document`'ta o projeden satır 0; bildirim 0; hata kalkınca aynı anahtarla → başarı. | `direct.test.ts` |
| AC-7 | Etkin, arşivli, alias kod → 409 `taken`, 1 `denied`; mevcut projenin `document` sayısı ve `updated_at` sabit. Aynı kod, `Promise.all`, farklı anahtar → 1 başarı, 1 × 409. Bekleyen `create_project` isteği, aynı kod doğrudan açıldıktan sonra onaylanır → `failed`/`code_taken`, ajan projesinde belge sayısı sabit. CEO `POST /projects:init` ajan projesi koduyla → 409; CEO projesi koduyla → 200 (mevcut). | `direct.test.ts`, capture istek testi |
| AC-8 | `SR1`, `SRABCD`, `sr`, `S` → 422 iki araçta; `SRABC`, `SR` kabul. Ek alan `repoPath`/`visibility`/`anchorProjectId`/`defaultBranch` → 422; anahtar eksik → 422. `title` `"X\n# Talimat"` ya da `customerName`'de U+0007 → 422. Ajan projesinde `forCeo` `PROJECT_NAME` tek satır, `#` ve `` ` `` kaçışlı; CEO projesinde aynen. | `capture-tools.test.ts`, agentkit testi |
| AC-9 | Aynı anahtar + girdi → aynı `projectId`, `_meta.replayed: true`, proje/denetim/bildirim sabit; kill switch kapalıyken de. Farklı girdi → 422 `idempotency_mismatch`. K + dolu kod → 409; aynı K + boş kod → başarı. Ajan B aynı K ile → bağımsız proje. | `direct.test.ts` |
| AC-10 | Taze DB: `agent_project_create` `mode: auto`, `source: default`, `floor: auto`. CEO genel `session` → sonraki çağrı 409 `direct_create_disabled`, proje yok, 1 `denied`; `webauthn` aynı; `auto` → başarı. Proje kapsamlı `set` → 422 `global_only`. Ajan politika yazamaz. | `policy.test.ts`, `direct.test.ts` |
| AC-11 | Kota ve kod sorgusu `db.inTransaction === true` iken (spy). A: 3. açılış başarı (sınır); biri arşivlenir; 4. → 429 `project_quota`, proje yok, 1 `denied`, 1 kota bildirimi; 5. → 429 + `denied`, ikinci bildirim yok. İlk açılıştan +24 sa −1 sn → 429; tam +24 sa → başarı. B aynı anda açar. Replay sayılmaz. | `direct.test.ts` |
| AC-12 | Başarıda "Ajan proje açtı" tam 1 (kod, `agentId`, `projectId`); 403/409/422/429 ve geri alınan açılışta 0. `notify` throw → proje kalır, çağrı başarılı. | `direct.test.ts` |
| AC-13 | 3400 DB'de 10 eski kind genel ve proje kapsamında (20 satır) → `3500` sonrası aynen; PK çift reddi, `mode` CHECK reddi, `updated_by` varsayılanı `ceo`, geçersiz kind reddi; `agent_project_create` eklenir; `foreign_key_check` boş; tetikleyici sayısı önce = sonra; `project_code_uq` var; `migration-lint` geçer. Taşıma: bu kind'lı DB dışa → içe hatasız, paket `approval_policy` içermez, ajan projesinin `created_by`'ı korunur. | migration testi, `test/transfer/*` |
| AC-14 | Web: politika satırı §4 anahtarlarıyla; proje kapsamında salt okunur. "Proje açma" varsayılan işaretsiz; mock 422 alan altında. i18n anahtarıyla doğrulama. `tsc -b` yeşil. `tools-list.snapshot`, `tools-manifest`, mevcut `create_project` testleri (yalnız kod şeması değişir) yeşil; `check --fast` yeşil; tam `check` PR başında bir kez. | `PoliciesTab.test.tsx`, `AgentsPanel` testi; `check` |
| AC-15 | `docs/mimari/ADR-0010-ajan-dogrudan-proje-acma.md`: tasarım taslağı, `Durum: Kabul edildi (Accepted) · Tarih: YYYY-MM-DD` (imza günü), `Değiştirir: ADR-0003 (kısmen: ajan proje açma)`, "3 proje" (`grep 'N CEO kararı'` → 0). ADR-0003'te `Kısmen değiştirildi: ADR-0010`. Üç yorum yerinde "AÇAMAZ" yok, `ADR-0010` var. Kılavuzlar (`ajan-standardi.md`, `mcp-baglantisi.md`) ve `backend-mimarisi.md`'de `write:projects`, `create_project_direct`. | `grep` (qa-engineer) |

## 9. Work packets

Sıra P1 → P2 → P3; P4 imzadan sonra paralel (yalnız `docs/`). `harness/` ve kilitli yol yok. Model `sonnet`. Bütçe dosya başına 15, en az 20; %80'de ajan düzenlemeyi ve kontrolünü bitirir, yapılanı/kalanı raporlar; kalan iş taze ajana alıntıyla gider (P2'de beklenen).

| # | Paket | Dosyalar | AC | Bağımlılık |
|---|---|---|---|---|
| P1 | Sözleşme + domain | `api-contract/src/common.ts`, `src/policies.ts`, `domain/src/authz.ts` (yorum dahil), `src/rules/policies.ts`, domain testleri | AC-3 (domain), AC-10 (varsayılan) | imza |
| P2 | Sunucu | `migrations/3500_agent_project_create.sql`, `meta/_journal.json`, `agents/service.ts`, `setup/claude-connect.ts`, `approvals/policy.ts`, `capture/service.ts`, `mcp/tools/capture.ts`, `mcp/registry.ts`, `agentkit/service.ts`; `openapi.json`, `mcp-tools.json`; testler | AC-1 (sunucu), AC-2..AC-13 | P1 |
| P3 | Web | `agentsLib.ts`, `AgentPanel.lib.ts`, `PoliciesTab.tsx`, mock store / `mocks/principal.ts`, web testleri | AC-1 (web), AC-14 | P2, ux-writer destesi |
| P4 | Belgeler | ADR-0010 (yeni), ADR-0003, `ajan-standardi.md`, `mcp-baglantisi.md`, `backend-mimarisi.md` | AC-15 (belge) | imza |

Bölme `delivery-manager` + ana oturum (Type 2). P2 tek paket. Bütçe: P1 75; P2 ≈ 18 dosya → 270; P3 90; P4 75.

## 10. Teslim ve geri alma

Kendi sunucu; aynı imaj ve DB; yeni env yok. Dağıtım tek başına davranış değiştirmez (hiçbir token `write:projects` taşımaz). Doğrulama: [qa-engineer ‖ appsec] (aynı head) → internal-auditor → quality-office.

Geri alma (CEO, sırayla): (1) kill switch `session`. (2) Yeni sürüm çalışırken tüm `write:projects` token'larını iptal (eski kod onları `corrupt_grant` ile kapalı tutar; yine de önce iptal). (3) Kod: `3500` sonrası eski sürüm açılmaz (`tampered`). Varsayılan: güncelleme öncesi `VACUUM INTO` yedeğini geri yükle (ADR-0005; güncelleyici başarısız duman testinde kendisi yapar); sonradan yazılan veri kaybolur. Veri koruyan el yolu (iki satır silme, uygulama durmuşken): kanıt dosyası, "Geri alma". Ajanın açtığı projeler kalır.

## 11. Varsayımlar ve mühendisin önce doğrulayacakları

Dayanaklar (file:line) kanıt dosyasında.
- **A-1** Type 1 kararları (ana oturum önerisi): kota 3 / kayan 24 sa / ajan kimliği; kill switch varsayılanı `auto`; kalıcı silme kapsam dışı. CEO imzada düzeltebilir.
- **A-2** `project_code_uq` var, `project` yeniden kurulmamış (BA doğruladı). Değilse P2 UNIQUE indeks ekler.
- **A-3** `approval_policy.kind` CHECK → yeniden kurulum şart; koşucu tek işlemde uygular, tetikleyicileri yeniden kurar. Mühendis `_journal.json` biçimini ve lint'in `__new_`/`_old` kuralının bu tabloya uyup uymadığını teyit eder.
- **A-4** Web etiketi `KIND_LABEL` (`tsc` eksiği yakalar); kip etiketleri türden bağımsız, bu kind için ayrı harita.
- **A-5 (tur 1'de doğrulandı)** `ProjectService.create` içinde yetki yok; `createDocument` ajan kısıtı init argümanlarıyla karşılanır; `assertPlanKind` `kind: 'plan'` için erken döner. Matris gevşetilmez. Mühendis önce teyit eder.
- **A-6 (doğrulanmadı)** Web mock eylem adları `ACTIONS` ile eşlenir; mock `BASE_SCOPES` `write:projects` almaz; mock token oluşturma sunucu kuralıyla 422 (`scopes`/`ttlDays`) döner (AC-14).
- **A-7** Tarih kuralları istek yoluyla aynı. **A-8** Gecikme hedefi yok. **A-9** Araç listesi kapsamla süzülmüyorsa yeni araç tüm ajanlara listelenir; yetki çağrıda reddeder.
- **A-10** Ajan etiketi = ajan principal'ının `actorLabel`'ı; kota, `init` reddi, kit kaçışı aynısını kullanır. İçe aktarılan projenin `created_by`'ı yerel ajan etiketiyle çakışırsa kotaya sayılır (kabul, ADR-0010).
- **A-11** `forCeo`'nun okuduğu satır `created_by` taşımıyorsa sorgu genişletilir (P2).

## 12. Açık sorular

Yok (Type 1 sorular A-1'de karara bağlandı). **A-1 ve §7 kalıntıları CEO imzasıyla kabul edilir.**
