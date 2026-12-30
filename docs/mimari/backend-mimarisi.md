# TabTab backend mimarisi (taslak)

- Durum: **Taslak**, architecture-board ve appsec incelemesine girecek. Kendi kendine onaylanmış değildir.
- Tarih: 2026-11-18 · Lane: 3 (yeni sistem, güven sınırı, imza kökü)
- Girdiler: `docs/musteri-isterleri.md` (§3, §4 N-1..N-9, §6), `docs/PROTOTIP.md`, `docs/degerlendirme-2026-11-18.md`, `docs/degerlendirme-2-2026-11-18.md` (F-1..F-6), `src/mocks/types.ts`, `src/mocks/store.ts`, `src/ui/README.md`, ayrı iç projenin `spec-0004-ajan-siniri.md`, `ADR-0009-bookstack-webauthn-imzasi.md`.
- ADR'ler: [ADR-0001](ADR-0001-yigin-secimi.md) yığın · [ADR-0002](ADR-0002-kimlik-ve-webauthn-imza.md) kimlik ve imza · [ADR-0003](ADR-0003-ajan-siniri-ve-mcp.md) ajan sınırı ve MCP · [ADR-0004](ADR-0004-kimlik-numara-denetim-zinciri.md) kimlik, numara, denetim zinciri · [ADR-0005](ADR-0005-dagitim-ve-guncelleme.md) dağıtım ve güncelleme · [ADR-0006](ADR-0006-gercek-zamanli-kanal.md) gerçek zamanlı kanal · [ADR-0007](ADR-0007-on-yuz-gecisi.md) ön yüz geçişi

## 1. Bağlam ve kalite hedefleri

TabTab, CEO ile ajanlar arasındaki soru, karar, spec, imza, iş ve sohbet akışının tek yeridir. Bugün React ön yüzü ve kuralları zorlayan bir mock store (`src/mocks/store.ts`, zustand) var. Kurallar istemcide olduğu için hiçbiri güvence değildir. Backend'in görevi bu kuralları sunucuya taşımak ve ajan ile CEO arasındaki güven sınırını kurmaktır.

| Hedef | Ölçüt | Kaynak |
|---|---|---|
| Güven sınırı | Ajan yalnız kapsamlı token ile API/MCP'ye erişir. DB, dosya deposu, Docker soketi, sunulan JS ve imza doğrulama anahtarı ajanın UID'sinden yazılamaz. Ajan CEO adına cevap, imza ya da onay üretemez (§6 kabul 2 ve 6). | N-2, spec-0004 |
| İmza bütünlüğü | İmza, spec sürümünün gövde hash'i üzerine WebAuthn assertion'dır. Tek karakter değişince imza "geçersiz" olur (§6 kabul 3). | 3.4, ADR-0009 |
| Yerel veri | Tüm veri kurulum makinesinde kalır. Telemetri yoktur. Güncelleme kanalı yalnız imaj indirir. | N-1, N-1c |
| Merkezi, doğrulanmış güncelleme | Tek kaynak (GHCR). İmza doğrulanmazsa kurulmaz. Önce yedek, sonra migration, sağlık kontrolü, başarısızsa geri dönüş. | N-1b, N-1d |
| Kullanıcı modeli | Tek insan (CEO), çok ajan (10–30 eşzamanlı token tahmini), isteğe bağlı salt okur müşteri görünümü. Çok kullanıcılı izin hiyerarşisi kapsam dışı. | §5 |
| Gecikme | Ana sayfa ve rozetler < 1 sn (N-7). Ajanın açtığı soru CEO rozetine < 1 dk (kabul 1); hedef < 2 sn (SSE). Liste uçları p95 < 150 ms, birkaç bin kayıt. | N-7, §6 |
| İçerik güvenliği | Katı CSP, çalışma zamanı JS enjeksiyonu yok, markdown sunucuda ve istemcide süzülür, dosya türü doğrulanır. | N-3, N-4 |
| Yedek | Günlük yedek, geri yükleme komutu, denenmiş geri yükleme (CI'da). | N-5 |

## 2. Seçenekler ve karar

**A. ASP.NET Core 9 Minimal API + EF Core + SQLite (ya da PostgreSQL).** Varsayılan yığın.
**B. Node 22 LTS + TypeScript, Fastify + Drizzle ORM + SQLite (better-sqlite3).** Alan paketi ön yüzle paylaşılır.

| Ölçüt (ağırlık) | A: .NET 9 | B: Node/TS | Not |
|---|---|---|---|
| Kuralların taşınması, F-1/F-2 düzeltmesinin tek yerde olması (5) | 3: `store.ts` kuralları C#'a yeniden yazılır; istemci ön kontrolleri ayrı kalır, iki kopya | 5: kurallar saf TS `domain` paketine çıkarılır; `rules.test.ts` sunucuda aynen koşar; istemci aynı fonksiyonla ön kontrol yapar | En büyük fark |
| Tip paylaşımı (4) | 3: OpenAPI'den TS üretimi | 5: `types.ts` + zod şemaları doğrudan ortak | |
| MCP olgunluğu (4) | 3: resmi C# MCP SDK var, daha yeni | 5: başvuru SDK'sı TS | |
| WebAuthn (4) | 4: Fido2NetLib olgun | 4: @simplewebauthn/server olgun | Eşit |
| Tip güvenliği, çalışma zamanı sağlamlığı (3) | 5 | 4: strict TS + zod sınır doğrulaması | |
| Migration ve ORM (3) | 5: EF Core migration | 4: drizzle-kit, SQL dosyaları | |
| İmaj boyutu, açılış (2) | 3: ~110 MB chiseled | 4: ~70 MB distroless | |
| CEO yığın tercihi (2) | 5 | 2 | N-8: tercih, zorunlu değil |
| Ekibin mevcut kodu (3) | 2 | 5: ön yüz, testler, kurallar TS | |
| **Ağırlıklı toplam** | **3,6** | **4,6** | |

**Öneri: B.** Gerekçe: Bu üründe en pahalı hata kural sapmasıdır (F-1, F-2 gibi). Kuralları tek bir saf TS paketinde tutup hem sunucuda (zorlayıcı) hem istemcide (yalnız kolaylık) aynı kodla çalıştırmak, mevcut 1600 satırlık kuralı ve testlerini yeniden yazmadan korur. MCP başvuru SDK'sı da TS'dir. .NET tercihinden sapma CEO kararıdır (Açık soru Q-1). A seçilirse mimarinin geri kalanı değişmez; yalnız `domain` paketi C#'a çevrilir ve istemci ön kontrolleri OpenAPI ile üretilen tiplere bağlanır.

Veritabanı: **SQLite (WAL)**, tek kullanıcı ve birkaç bin kayıt için yeter, yedek tek dosya kopyasıdır (`VACUUM INTO`). PostgreSQL'e geçiş Drizzle ile mümkündür; tetik: eşzamanlı yazıcı > 50 ya da tam metin aramada FTS5 yetmezse. Ayrıntı ADR-0001.

## 3. Bileşenler (C4 L2)

```mermaid
flowchart LR
  CEO((CEO\ntarayıcı / telefon))
  AG((Ajanlar\nClaude Code))
  REG[(GHCR\nimzalı imajlar)]
  subgraph Host["Yerel makine · Docker Compose · ajan UID'si erişemez"]
    PX[Caddy\nTLS, CSP, statik paket]
    API[API sunucusu\nFastify · /api/v1]
    MCP[MCP sunucusu\nStreamable HTTP · /mcp]
    RT[Gerçek zamanlı kanal\nSSE /api/v1/events]
    JOB[Arka plan işleri\nzamanlanmış ajan işi, bildirim, yedek]
    DOM{{domain paketi\nkurallar, yetki matrisi}}
    DB[(SQLite WAL\nveri hacmi)]
    FS[(Dosya deposu\niçerik adresli, hacim)]
    UPD[Güncelleyici\ncosign doğrulama, yedek, migration, geri dönüş]
  end
  CEO -->|HTTPS, oturum + WebAuthn| PX
  AG -->|HTTPS, Bearer ajan token| PX
  PX --> API
  PX --> MCP
  PX --> RT
  API --> DOM
  MCP -->|aynı süreç içi servis çağrısı, ajan Principal| DOM
  JOB --> DOM
  DOM --> DB
  API --> FS
  RT -. olay yolu .- DOM
  UPD -->|yalnız imaj çeker| REG
  UPD --> DB
```

| Bileşen | Sorumluluk | Not |
|---|---|---|
| Caddy | TLS (yerel CA), katı CSP (`script-src 'self'`, nonce yok, inline yok), statik ön yüz paketini **imajın içinden** sunar, `/api`, `/mcp` yönlendirir | Ön yüz dosyaları salt okunur imaj katmanında; hacimde değil (N-3) |
| API | REST uçları, oturum, WebAuthn, ETag, hata modeli | Her istek bir `Principal` üretir; kurallar `domain`'de |
| MCP sunucusu | Ajan araçları (§8). Aynı süreçte, aynı `domain` servisleri; yalnız ajan token'ı kabul eder; CEO oturum çerezini kabul etmez | Ayrı süreç olarak da koşabilir (ADR-0003); doğrudan DB bağlantısı yoktur, yalnız servis katmanı |
| Gerçek zamanlı | SSE: bildirim, sayaçlar, sohbet mesajı, kayıt değişti olayı; `Last-Event-ID` ile kaçırılanları yeniden oynatır | ADR-0006 |
| Arka plan işleri | Zamanlanmış ajan işleri (kayıt + tetik), bildirim üretimi, günlük yedek, denetim zinciri doğrulaması, git senkronu (B4) | SQLite tabanlı iş tablosu; ek kuyruk yok |
| `domain` paketi | Saf TS: durum makineleri, imza ön koşulları, yetki matrisi, ret gerekçesi, olay üretimi | Girdi/çıktı saf; DB erişimi `repository` arayüzüyle |
| SQLite | Tek dosya, WAL, `foreign_keys=on` | Hacim `tabtab-data`, yalnız `tabtab` konteyner UID'si (10001) |
| Dosya deposu | Logo, ekler; `sha256` adlı dosyalar, meta DB'de; tür sihirli baytla doğrulanır, SVG süzülür ya da rasterleştirilir | N-4 |
| Güncelleyici | Ayrı, küçük konteyner/komut (`./stack update tabtab`): cosign doğrulama, yedek, migration, sağlık, geri dönüş | ADR-0005 |

### 3.1 Veri katmanı (ADR-0014)

- Servisler ve depolar veritabanına yalnız async `Db` (`apps/server/src/db/async.ts`) üzerinden erişir; altında better-sqlite3 vardır.
- İki kalıcı bağlantı: yazma bağlantısına yalnız tek yazma sırasından ulaşılır; işlem dışı okuma salt okunur bağlantıdan koşar. En dış her okuma işlemi kendi salt okunur bağlantısını açar (tek anlık görüntü).
- Sıra ilk giren ilk çıkar, iki bekleme sınıfı vardır: `istek` 5 sn, `guvenlik` 60 sn. Süresi dolan istek `503 write_busy` alır; `istek` sınıfında çağıran başına en çok 10, toplamda 500 bekleyen tutulur.
- İşlem içinde dış çağrı (ağ, dış süreç, `scrypt`, worker, e-posta) yasaktır (`assertOutsideTx`).
- Yetki işlemin ilk komutunda, işlemin içinde veritabanından yeniden okunur. `system`, `public` ve `aux` yerleri testteki sabit listededir.
- Senkron erişim yalnız bağlantı, migration, doğrulama, worker işleri ve yedek/geri yükleme adımlarındadır; liste `apps/server/test/db/connections.test.ts` içindedir.

## 4. Alan modeli

### 4.1 Aggregate ve tablo eşlemesi

Ortak taban (`BaseRecord`) her kayıt tablosunda sütundur: `id` (ULID), `key`, `title`, `status`, `project_id`, `phase_id`, `visibility`, `created_at`, `updated_at`, `version` (iyimser eşzamanlılık sayacı), `archived_at`. `links` ayrı tabloya taşınır (§4.3).

| `types.ts` | Aggregate kökü | Tablolar | Not |
|---|---|---|---|
| `Project`, `ProjectLink`, `Goal` | Project | `project`, `project_link`, `goal`, `project_counter` | `project_counter` sıra numaraları |
| `Phase`, `WorkPackage` | Project (alt) | `phase`, `work_package` | |
| `Issue`, `IssueState`, `Label`, `IssueRelation`, `IssueComment`, `IssueActivity`, `IssueAttachment` | Issue | `issue`, `issue_state`, `label`, `issue_label`, `issue_relation`, `comment`, `issue_activity`, `attachment` | `issue.spec_ref` → `spec.id` (FK) |
| `Cycle`, `Module` | Project (alt) | `cycle`, `module`, `issue_module` | |
| `Question`, `QuestionOption`, `QuestionAnswer` | Question | `question`, `question_option`, `question_answer` | Cevap yalnız CEO; `answer.webauthn_assertion` isteğe bağlı |
| `Decision`, `DecisionOption` | Decision | `decision`, `decision_option` | `superseded_by` |
| `Spec`, `SpecFinding`, `SpecSignature`, `RevokedSignature` | Spec | `spec`, `spec_version`, `gate_result`, `spec_finding`, `signature` | Gövde `spec_version`'da, sürüm değişmez (§4.4) |
| `Approval` | Approval | `approval` | `type` imza/push/deploy/silme |
| `Requirement`, `Risk`, `Delivery`, `Expectation`, `Report` | Kendi | aynı adlı tablolar | |
| `Doc`, diyagram | Document | `document`, `document_version`, `diagram`, `diagram_version`, `diagram_pin` | Sürümlü |
| `Agent` | Agent | `agent`, `agent_token` | Token hash'i, kapsam, iptal |
| `ChatMessage`, `ChatChannel` | Channel | `chat_channel`, `chat_message`, `read_cursor` | `read_cursor` F-14 (ajan son okumadan beri) |
| `AppNotification` | — | `notification` | **`visibility` sütunu eklenir** (F-3) |
| `AuditEvent` | — | `audit_event` | Salt eklemeli, hash zinciri (§4.5) |
| `Comment` | — | `comment` (çok biçimli: `record_type`, `record_id`) | |

### 4.2 Kayıt kimliği ve sıra numarası

- **`id` = ULID** (26 karakter Crockford base32, zaman sıralı). Sunucu üretir. İstemci geçici kimlik verebilir (`client_id`), sunucu eşler; iyimser oluşturma için.
- **`key` = insan okur numara**: `SRI-51`, `S-14`, `spec-0004`. Proje kısa kodu + tür önekine göre **proje başına** artar.
- `project_counter(project_id, kind, next)` tablosu; numara aynı işlemde (`BEGIN IMMEDIATE`) `UPDATE … SET next = next + 1 RETURNING next` ile alınır. SQLite tek yazıcı olduğu için yarış yoktur. Silinen ya da arşivlenen kaydın numarası yeniden kullanılmaz.
- `UNIQUE(project_id, key)`. Proje kısa kodu değişirse `key` değişmez; eski önek `project_key_alias` ile çözümlenir (bağlantılar kırılmaz).
- Tür önekleri: iş `<PROJE>-n`, soru `S-n`, karar `D-n`, beklenen `B-n`, spec `spec-nnnn`, ADR `ADR-nnnn` (BookStack düzeniyle uyumlu, §2.1).
- F-5: var olmayan proje ya da boş başlık `422 validation_failed`; `TSK-n` gibi yetim anahtar oluşamaz (FK + doğrulama).

### 4.3 Neden zinciri: tipli bağ tablosu

`links.from/to` dizileri yerine tek tablo:

```
record_link(
  id ULID PK,
  from_type, from_id,      -- ör. 'decision', 01J…
  to_type,   to_id,        -- ör. 'spec', 01J…
  kind,                    -- derives | answers | implements | blocks | relates | supersedes | delivers
  created_by, created_at,
  UNIQUE(from_type, from_id, to_type, to_id, kind)
)
```

- İzinli (`from_type`, `to_type`, `kind`) üçlüleri `domain`'de tablodur: Amaç→İster (`derives`), İster→Soru, Soru→Karar (`answers`), Karar→Spec, Spec→İş (`implements`), İş→Teslim (`delivers`). Liste dışı bağ `422`.
- `issue.spec_ref` gibi kurala giren bağlar ayrıca FK sütunudur (kural sorgusu tek satır okur); `record_link` aynı bağı gösterim için de taşır, ikisi aynı işlemde yazılır.
- Zincir sorgusu: özyinelemeli CTE, derinlik ≤ 8.
- `IssueRelation` (blocks/duplicate) iş-iş ilişkisidir; `issue_relation`'da kalır, simetrik kayıt sunucuda üretilir.

### 4.4 Sürümlü kayıtlar (spec, belge, diyagram)

- `spec_version(spec_id, n, body, body_hash, summary, author, created_at)`; **değiştirilemez** (UPDATE/DELETE tetikleyiciyle reddedilir). `spec.current_version` en yeniyi gösterir.
- `body_hash = sha256(NFC(body) normalize satır sonu \n)`, hex. Bugünkü `hashBody` ile aynı normalizasyon; ortak `domain` fonksiyonu.
- `gate_result(spec_id, version_n, gate, status, by, at, note)`: **kapı sonucu sürüme bağlıdır** (F-2). `ready` hesabı yalnız `version_n = current_version` olan sonuçları okur.
- `signature(spec_id, version_n, body_hash, credential_id, authenticator_data, client_data_json, sig, at, revoked_at, revoked_reason)`.
- Belge ve diyagram aynı desen: `document_version`, `diagram_version` (diyagram gövdesi JSON, `@xyflow` düğüm/kenar). Sürüm farkı istemcide hesaplanır; sunucu iki sürümü döner.
- Repo senkronu (kabul 4): `document.source_path`, `source_sha`; aynı `source_sha` ikinci kez gelirse yeni sürüm yok; CEO düzeltmesinden sonra repo değiştiyse `conflict` durumu, ezme yok.

### 4.5 Salt eklemeli denetim kaydı (hash zinciri)

```
audit_event(
  seq INTEGER PK AUTOINCREMENT,  -- boşluksuz sıra
  id ULID, at, actor_kind, actor_id, token_id,
  action, record_type, record_id, result ('ok'|'denied'), reason,
  payload_json,                  -- en küçük fark, gizli veri yok
  prev_hash, hash                -- hash = sha256(prev_hash || canonical_json(satır alanları))
)
```

- UPDATE ve DELETE SQLite tetikleyicisiyle `RAISE(ABORT)`. Uygulama DB kullanıcısı ayrımı SQLite'ta yok; bu yüzden güvence üç katmanlı: tetikleyici, uygulama kodu yalnız ekler, ve **çapa**: her gün (ve her imzada) son `hash` ajanın yazamadığı bir yere yazılır (CEO cihazına indirilen imzalı günlük özet ya da host'ta root'a ait `anchors/` dizini, Q-4).
- Reddedilen her eylem kaydedilir (`result='denied'`, `reason`): kabul 2.
- Doğrulama işi: gece zinciri baştan doğrular; kırık halka bildirim + `GET /api/v1/audit/verify` sonucu.
- Oturum eylemleri (kapsam, müşteri görünümü, okundu) denetim dışıdır (bugünkü kural).

## 5. Kurallar sunucuda

Tüm kurallar `domain` paketinde saf fonksiyonlardır; API ve MCP yalnız bunları çağırır. İstemcideki kontroller aynı fonksiyonun kopyası değil, **aynı paketin** importudur; sunucu her zaman yeniden doğrular.

### 5.1 İmza ön koşulları (`canSign(spec, version, principal)`)

1. `principal.kind == 'ceo'` ve istek geçerli bir WebAuthn assertion taşır (oturum yetmez).
2. `spec.status == 'awaiting_signature'`.
3. Assertion `challenge` = `sha256("tabtab-sign-v1" || spec.id || version_n || body_hash || nonce)`; nonce sunucuda tek kullanımlık, 120 sn.
4. İmzalanan `body_hash` = `spec_version[current].body_hash` (istemcinin gördüğü sürüm hâlâ güncel; değilse `409 version_conflict`).
5. Lane'e göre zorunlu kapıların hepsi bu sürüm için `passed` ya da `na` (lane 1: yok; lane 2: spec-critic, gerekirse appsec; lane 3: üçü).
6. Açık `blocker` önemindeki bulgu yok.
7. Spec `rejected` değil.
Başarısız her koşul tipli sebep döner (`SignResult.reason`) ve denetime düşer.

### 5.2 İmzasız spec'e bağlı iş (F-1)

Kural **hedef duruma** bağlanır, mevcut duruma değil:

`assertIssueTransition(issue, target)`: `issue.spec_ref` varsa ve o spec'in geçerli imzası (iptal edilmemiş, `body_hash` güncel sürümle eşleşen) yoksa `target ∈ {todo, doing, review, done}` → `409 rule_violation: spec_unsigned`. `backlog`, `blocked`, `canceled` serbesttir.

İmza kaynağı `git` olan projelerde bu kural ADR-0016 ile değişir (reddedilmiş spec yine durdurur).

Bu fonksiyon `createIssue`, `updateIssue`, `moveIssue`, `bulkUpdate`, `setTaskStatus`, `setIssueParent` (ebeveynden spec devralınıyorsa) yollarının **hepsinde** tek kapıdan çağrılır. Ek güvence: SQLite tetikleyicisi `issue.status` güncellemesinde aynı koşulu kontrol eder (kodda atlanan yol olsa bile).

### 5.3 `reviseSpec` (F-2)

Tek işlemde: yeni `spec_version` (n+1), `spec.current_version = n+1`, geçerli imza `revoked_reason='revised'` ile düşer, durum `review` olur; **n+1 için kapı sonucu yoktur**, yani `ready` false (kapılar fiilen yeniden açılır); bağlı ve `todo|doing|review` durumundaki işler `blocked` olur (backlog zaten başlatılamaz, 5.2); bağlı imza onayı yeniden `pending`; olay + bildirim. Ajan `reviseSpec` yapabilir, ama bu kural yüzünden yeni metin kapılardan geçmeden imzaya ulaşamaz.

### 5.4 Ret ve değişiklik isteği (F-4, F-6)

- `requestSpecChange(reason)`: geri dönüşlü, varsayılan eylem; durum `changes_requested`.
- `rejectSpec(reason)`: kalıcı; arayüzde ikinci onay ister. Her ikisinde **gerekçe zorunlu** (boşsa 422), denetimde saklanır.
- `decideApproval` imza türü onayda spec zaten `signed` ya da `rejected` ise `409 rule_violation: approval_stale` (F-6). Onay ret notu zorunlu.

### 5.5 Principal ve yetki matrisi

`Principal = { kind:'ceo', sessionId } | { kind:'agent', agentId, tokenId, scopes, projects } | { kind:'customer', projectId, linkId }`

| Eylem grubu | CEO | Ajan | Müşteri |
|---|---|---|---|
| Okuma (internal) | ✓ | ✓ (token projeleri) | ✗ |
| Okuma (customer görünürlüğü) | ✓ | ✓ | ✓ (yalnız kendi projesi, yalnız `visibility='customer'`; bildirim ve arama da süzülür, F-3) |
| Soru açma, yorum, iş oluşturma/güncelleme, belge/diyagram yazma, spec taslağı ve revizyonu, sohbet mesajı, döngü/modül | ✓ | ✓ (`AGENT_ACTIONS`, kapsam: `write:issues`, `write:docs`, `write:specs`, `write:questions`, `chat`) | ✗ (B3'te: müşteri sorusu/yorumu, Q-5) |
| Kapı sonucu yazma | ✓ | ✓ `gate:*` kapsamlı token; bu kapsamlar yalnız `agency-gate` kimliğine verilir ve **yazar ajan kendi spec'ine kapı yazamaz** | ✗ |
| Soru cevabı, karar kabul/yerini alma, imza, onay/ret, değişiklik isteği, silme, ayarlar, ajan token yönetimi, proje oluşturma | ✓ | ✗ (her deneme `403 forbidden` + denetim). İstisna (ADR-0010): `agentCreateProject`, kapsam `write:projects`, yalnız `projects: '*'` token, MCP `create_project_direct`; `createProject`/`initProject` CEO eylemi kalır | ✗ |
| İmza, zarf onayları (push/deploy/silme) | ✓ + WebAuthn | ✗ | ✗ |

Matris `domain/authz.ts`'de tek tablo; uç noktalar ad listesine değil eylem adına bakar. `AGENT_ACTIONS` bu tablodan türetilir.

## 6. Kimlik ve güven sınırı

Ayrıntı ADR-0002 ve ADR-0003.

- **CEO oturumu:** kullanıcı adı + parola ile giriş, süper admin (ADR-0008); passkey (WebAuthn) isteğe bağlı ek giriş yöntemidir, varsayılan ya da zorunlu değil. Oturum çerezi, ağ kipinde `__Host-tt_sid`, `HttpOnly`, `Secure`, `SameSite=Strict`; yerel kipte (loopback `http`) `tt_sid_<port>`, `HttpOnly`, `SameSite=Strict`, `Secure` ve `Domain` yok. Her iki kipte 12 sa boşta düşer. CSRF: SameSite + `Origin` kontrolü + çift gönderim token'ı.
- **İmza:** her imza ve zarf onayı ayrı WebAuthn assertion (`userVerification: required`); oturum çerezi tek başına imza değildir. Challenge sürüm hash'ini içerir (5.1). Doğrulama açık anahtarı DB'de `webauthn_credential`; ilk kayıt yalnız **kurulum anında, host konsolundan üretilen tek kullanımlık kayıt kodu** ile (`./stack tabtab enroll`), API'den yeni kimlik bilgisi eklemek için mevcut passkey gerekir.
- **Ajan token'ları:** `tt_agent_<ulid>_<32 bayt rastgele>`; DB'de yalnız `sha256`. Kapsam, proje listesi, son kullanma (varsayılan 30 gün), iptal (`revoked_at`), son kullanım zamanı. CEO arayüzden açar/iptal eder. Token ajan ortamına CEO tarafından verilir.
- **Ajanın erişemediği şeyler (zorunlu dağıtım koşulu):** TabTab konteynerleri ve hacimleri ajanın UID'sinin Docker soketi olmadan çalıştığı bir yerde koşar. spec-0004 kararına bağlı: ayrı macOS kullanıcısı (ajan için) ya da Docker'ın ayrı kullanıcıya ait Colima/VM'de çalışması; ajan kullanıcısı `docker` soketine erişemez. Veri hacmi, imajdaki ön yüz paketi ve `anchors/` ajanın yazamadığı yerde. Bu sağlanmazsa B1 çıkış ölçütü karşılanmış sayılmaz.
- **MCP yalnız API üzerinden:** MCP sunucusu DB bağlantısı açmaz; `domain` servislerini ajan `Principal`'ı ile çağırır. Ajan kendi makinesindeki MCP istemcisinden `https://tabtab.local/mcp`'ye token ile bağlanır. Ajanın yerelde çalıştırdığı "stdio MCP" yoktur (DB'ye dokunacak yerel süreç olmasın).
- **Ön yüz bütünlüğü:** ön yüz paketi imajın içine derlenir, imaj cosign ile imzalıdır; Caddy yalnız imaj katmanından sunar; çalışma zamanında head/JS enjeksiyonu yok (N-3); CSP `default-src 'self'; script-src 'self'; object-src 'none'; frame-ancestors 'none'`. İsteğe bağlı: Subresource Integrity manifesti.
- **Ağ:** yalnız `127.0.0.1` ve yerel ağ arayüzü; dışa port açılmaz. Telemetri yok (N-1c).

## 7. API sözleşmesi taslağı

Taban `/api/v1`, JSON, UTF-8. OpenAPI 3.1 `domain` zod şemalarından üretilir.

### 7.1 Kaynaklar

| Kaynak | Uçlar |
|---|---|
| Oturum | `POST /auth/webauthn/options`, `POST /auth/webauthn/verify`, `POST /auth/logout`, `GET /me` |
| Projeler | `GET/POST /projects`, `GET/PATCH /projects/{id}`, `POST /projects/{id}/logo` |
| İşler | `GET/POST /issues`, `GET/PATCH /issues/{id}`, `POST /issues/{id}:move`, `POST /issues:bulk`, `POST /issues/{id}/comments`, `POST /issues/{id}/relations`, `DELETE /issues/{id}/relations/{targetId}`, `POST /issues/{id}:archive` |
| Döngü, modül, etiket, durum | `/cycles`, `/modules`, `/labels`, `/issue-states` (CRUD) |
| Sorular | `GET/POST /questions`, `GET /questions/{id}`, `POST /questions/{id}/answer` (CEO), `POST /questions/{id}:withdraw`, `POST /questions/{id}:to-decision` |
| Kararlar | `GET /decisions`, `GET /decisions/{id}`, `POST /decisions/{id}:accept`, `POST /decisions/{id}:supersede`, `POST /decisions/{id}:create-spec` |
| Spec'ler | `GET/POST /specs`, `GET /specs/{id}`, `GET /specs/{id}/versions/{n}`, `POST /specs/{id}/versions` (revize), `PUT /specs/{id}/versions/{n}/gates/{gate}`, `POST /specs/{id}/sign/options`, `POST /specs/{id}/sign`, `POST /specs/{id}:request-change`, `POST /specs/{id}:reject` |
| Onaylar | `GET /approvals`, `POST /approvals` (ajan ister), `POST /approvals/{id}/decide/options`, `POST /approvals/{id}/decide` |
| Belgeler, diyagramlar | `GET/POST /documents`, `GET/PATCH /documents/{id}`, `GET /documents/{id}/versions[/{n}]`; aynı desen `/diagrams`, `/diagrams/{id}/pins` |
| Diğer kayıtlar | `/goals`, `/requirements`, `/risks`, `/deliveries`, `/expectations`, `/reports` |
| Bağlar | `GET /records/{type}/{id}/links`, `POST /links`, `DELETE /links/{id}`, `GET /records/{type}/{id}/chain` |
| Sohbet | `GET /channels`, `GET/POST /channels/{id}/messages`, `PUT /channels/{id}/read-cursor` |
| Bildirim, sayaç | `GET /notifications`, `POST /notifications:mark-read`, `GET /counters` |
| Olaylar | `GET /events` (SSE) |
| Dosyalar | `POST /files` (multipart), `GET /files/{sha}` |
| Ajanlar | `GET/POST /agents`, `POST /agents/{id}/tokens`, `DELETE /agents/{id}/tokens/{tokenId}` (CEO) |
| Denetim | `GET /audit`, `GET /audit/verify` |
| Arama | `GET /search?q=` (SQLite FTS5) |
| Sistem | `GET /healthz`, `GET /readyz`, `GET /version` |

`:eylem` son ekli uçlar durum değiştiren alan eylemleridir; genel `PATCH` durum alanını değiştiremez (durum geçişi yalnız eylem ucundan, kural tek kapıdan).

### 7.2 Hata modeli (RFC 9457 problem+json)

```json
{ "type": "https://tabtab.local/errors/rule_violation", "title": "İmzasız spec'e bağlı iş başlatılamaz",
  "status": 409, "code": "spec_unsigned", "detail": "spec-0004 v3 imzasız", "recordId": "01J…", "auditId": "01J…" }
```

Kodlar: `400 bad_request`, `401 unauthenticated`, `403 forbidden` (yetki matrisi), `404 not_found` (müşteri ve kapsam dışı kayıt için de 404, varlık sızmaz), `409 version_conflict` | `rule_violation` (+ `code`), `412 precondition_failed` (ETag), `422 validation_failed` (+ `errors[]` alan bazlı), `428 precondition_required` (If-Match yok), `429 rate_limited` (ajan token başına), `500`. `title` Türkçe, `code` sabit İngilizce.

### 7.3 Sayfalama, süzme, sıralama

Ön yüz adres parametreleriyle bire bir:

| Ön yüz | API | Not |
|---|---|---|
| `?p=sr,ia` | `project=sr,ia` | Proje kısa kodu ya da id; boş = tüm projeler |
| `?s=updated:desc` | `sort=updated:desc` | Alanlar: `updated`, `created`, `due`, `priority`, `title`; çoklu `sort=a:desc,b:asc` |
| `?f.status=todo,doing` | `f.status=todo,doing` | `f.<alan>=v1,v2` (VEYA), farklı alanlar VE; `f.assignee=me`, `f.label=`, `f.q=` |
| `?page=3` | `cursor=…` & `limit=50` | API imleç tabanlı (`(sort_key, id)`); yanıt `{ items, nextCursor, total }`. Ön yüz sayfa numarasını imleç önbelleğiyle eşler; `total` sayfa sayısı için verilir (birkaç bin kayıtta ucuz) |

Görünürlük süzmesi sorguya her zaman sunucuda eklenir; istemci parametresiyle kapatılamaz.

### 7.4 İyimser eşzamanlılık

- Her kayıtta `version` tamsayı; yanıtta `ETag: W/"<id>:<version>"`.
- `PATCH`, `:eylem` ve `DELETE` uçlarında `If-Match` zorunlu (`428` yoksa); uyuşmazsa `412` ve güncel kayıt gövdede.
- Spec imzası ayrıca `body_hash` eşleşmesi ister (5.1).
- Toplu işlem (`:bulk`) kayıt başına sonuç döner (`207`-benzeri `{ results: [{id, ok, error?}] }`), tümü-ya-da-hiç değildir; ön yüzdeki `bulkUpdate` sayısı bununla hesaplanır.
- Yazma istekleri `Idempotency-Key` başlığını kabul eder; ajan yeniden denemeleri çift kayıt üretmez. Tekrar anahtarı ajan için 15 gün, diğerleri için 24 saat saklanır; 24 saatten eski, 8.192 karakterden büyük ajan yanıtının gövdesi silinir (anahtar kalır, tekrar `409 idempotent_replay_secret` alır).

## 8. MCP araç listesi

Taşıma: MCP Streamable HTTP, `/mcp`, `Authorization: Bearer tt_agent_…`. Tümü **ajan Principal**; CEO MCP kullanmaz. Girdi/çıktı zod şemalarından JSON Schema'ya çevrilir. Her araç sonucu `{ ok, data | error{code,title} }`.

| Araç | Girdi (özet) | Çıktı (özet) | Kapsam |
|---|---|---|---|
| `list_projects` | — | `[{id,key,name}]` | `read` |
| `search` | `q, types?, project?` | `[{type,id,key,title,snippet}]` | `read` |
| `get_record` | `type, idOrKey` | kayıt + `version` | `read` |
| `get_chain` | `type, id` | neden zinciri düğümleri | `read` |
| `list_issues` | `project?, f?, sort?, cursor?` | sayfa | `read` |
| `create_issue` | `projectId, title, body?, specRef?, priority?, labels?` | `{id,key,status}` | `write:issues` |
| `update_issue` | `id, ifVersion, patch` | `{id,version}` | `write:issues` |
| `move_issue` | `id, ifVersion, status` | `{id,status}` ya da `rule_violation` | `write:issues` |
| `comment` | `recordType, id, text` | `{commentId}` | `write:comments` |
| `ask_question` | `projectId, title, body, options[{label,pros,cons}], recommendation, source` | `{id,key}` | `write:questions` |
| `get_answers_since` | `since?` (imleç; boşsa ajanın `read_cursor`'ı) | `[{questionId,key,answer,at}]`, yeni imleç | `read` |
| `create_spec_from_decision` | `decisionId, title?, body?` | `{specId,key}` | `write:specs` |
| `revise_spec` | `id, ifVersion, body, note` | `{version, status:'review'}` | `write:specs` |
| `record_gate_result` | `specId, version, gate, status, findings[]` | `{ok}` | `gate:<ad>` |
| `create_project_direct` | `code, name, idempotencyKey` | `{projectId,code}` (dolu kod 409; `visibility=internal`; ajan başına 3/24 saat) | `write:projects` |
| `request_approval` | `type (push/deploy/silme), action, impact, reversible, evidence[], specId?` | `{approvalId}` | `write:approvals` |
| `get_approval` | `id` | durum + karar | `read` |
| `write_document` | `projectId, docId?, ifVersion?, title, body, sourcePath?, sourceSha?` | `{id,version}` ya da `conflict` | `write:docs` |
| `write_diagram` | `diagramId?, ifVersion?, nodes, edges` | `{id,version}` | `write:docs` |
| `send_message` | `channelId, text, replyTo?` | `{messageId}` | `chat` |
| `read_messages` | `channelId, since?` | mesajlar + imleç | `chat` |
| `report_progress` | `issueId, text, status?` | `{activityId}` | `write:issues` |

Bilerek **olmayan** araçlar: cevap, imza, onay kararı, karar kabulü, silme, token yönetimi. İstenirse bile sunucu matrisi reddeder; araç listesinde bulunmaması ikinci katmandır.

## 9. Dağıtım

Ayrıntı ADR-0005.

- **Compose:** `./stack` altında `tabtab` yığını: `caddy`, `tabtab` (API + MCP + SSE + işler, tek süreç), isteğe bağlı `tabtab-worker` (aynı imaj, `--role=worker`). Hacimler: `tabtab-data` (SQLite + dosyalar), `tabtab-backups`. Konteyner UID 10001, salt okunur kök dosya sistemi, `no-new-privileges`, `cap_drop: ALL`.
- **İmaj:** GHCR `ghcr.io/<org>/tabtab:<semver>`; GitHub Actions'ta derlenir, **cosign keyless (Sigstore OIDC)** ile imzalanır, SBOM (SPDX) ve SLSA provenance eki. Compose dosyası digest ile sabitler (`@sha256:`), etiketle değil.
- **Güncelleme akışı** (`./stack update tabtab`):
  1. Yeni sürüm manifesti çek; `cosign verify` (beklenen kimlik: repo + workflow yolu, issuer `token.actions.githubusercontent.com`). Başarısızsa dur (N-1d).
  2. Uygulamayı salt okur moda al (yazma `503`), SSE istemcilerine `maintenance` olayı.
  3. Yedek: `VACUUM INTO backups/pre-<sürüm>-<zaman>.db` + dosya deposu anlık listesi; yedeğin `PRAGMA integrity_check`'i.
  4. Yeni imajla `migrate` (ileri yönlü, sürümlü SQL; her migration işlem içinde).
  5. Yeni konteyneri başlat; `/readyz` (DB, migration sürümü, denetim zinciri son halka) 60 sn içinde yeşil olmalı; duman testi (`GET /counters`).
  6. Başarısızsa: eski imaj digest'ine dön, `pre-` yedeğini geri yükle, olay kaydı ve CEO bildirimi.
  7. Başarılıysa salt okur moddan çık; eski imaj 2 sürüm tutulur.
- **Yedekleme:** günlük tek şifreli arşiv `daily-YYYYMMDD.full.age` = `age`(zip(`manifest.json`, `database.db.gz`, `files/<sha256>`…)); veritabanı görüntüsü (`VACUUM INTO`) bayt dosyalarından ÖNCE alınır (bayt satırdan önce yazıldığı için kilit gerekmez). Ad türleri: `full`, `partial`, `db`. 3 gün + 1 hafta + 1 ay tutma (`pre-restore-*` hariç); `./stack tabtab restore <yedek>`; CI'da her sürümde geri yükleme denemesi (N-5). Kayıplı geri yükleme, çapa günlüğüne "kabul edilmiş kayıp" işareti yazar (ADR-0011). 1.1.0 ve öncesinin yedeklerinde dosyalar yoktur; yedekler veriyle aynı diskte durur. Karar: [ADR-0011](ADR-0011-yedek-bicimi.md). Yedek şifreleme isteğe bağlı (age), anahtar CEO'da.
- Merkeze hiçbir veri gitmez; güncelleyici yalnız GHCR'den okur.

## 10. Ön yüz geçişi

Ayrıntı ADR-0007.

1. **`domain` paketini çıkar** (`packages/domain`): `types.ts`, kurallar (`blockedExitReason` → `assertIssueTransition`, `canSign`, `authz`), `hashBody`. `store.ts` bu paketi kullanır; davranış değişmez; mevcut testler yeşil kalır. F-1..F-6 düzeltmeleri bu adımda paket içinde yapılır.
2. **Repository arayüzü:** `interface Repo { issues: { list, get, create, update, move, bulk } … }`. İki uygulama: `MockRepo` (bugünkü zustand state üzerinde, testler ve `/_kit` için) ve `HttpRepo` (fetch + ETag + problem+json → aynı başarısızlık dönüşleri).
3. **Store eylem imzaları korunur:** `createIssue(input, as?)` gibi imzalar kalır, ama dönüşler `Promise`'e çevrilir; `as?` parametresi HTTP'de yok sayılır (kimliği sunucu belirler). Ekranlar değişmeden kalır; `await` eklenmesi mekanik değişikliktir.
4. **Sunucu durumu önbelleği:** TanStack Query (react-query) liste ve detay için; zustand yalnız oturum durumu (kapsam, müşteri görünümü, okundu, flag) için kalır. SSE olayları `queryClient.invalidateQueries` / `setQueryData` ile işlenir.
5. **Testlerin korunması:** `rules.test.ts` ve diğer kural testleri `domain` paketinde koşar; aynı test seti sunucuda (in-memory SQLite) API seviyesinde bir kez daha koşar (`contract` testi: her kural için API'nin aynı reddi verdiği). Bileşen testleri `MockRepo` ile kalır. Ek: MSW ile `HttpRepo` testleri.
6. Geçiş modülden modüle bayrakla (`VITE_REPO=http|mock`): önce İşler, Sorular, Spec, Onay; sonra diğerleri.

## 11. Fazlar ve çıkış ölçütleri

| Faz | Kapsam | Çıkış ölçütü (taze test/build çıktısıyla) |
|---|---|---|
| **B0 iskelet + kimlik** | Monorepo (`apps/web`, `apps/server`, `packages/domain`), Compose, Caddy + CSP, SQLite + migration, ULID, passkey kaydı (`enroll`) ve giriş, ajan token CRUD, denetim tablosu + hash zinciri, `/healthz` `/readyz`, CI'da imaj + cosign | Passkey ile giriş çalışır; parola yolu yok; token'sız ve iptal edilmiş token'lı istek `401`; denetim zinciri doğrulaması yeşil, elle bozulan satır kırmızı; ajan kullanıcısından `docker ps` ve hacim dosyası okuma başarısız (appsec kontrolü); imaj imzası `cosign verify` ile doğrulanır |
| **B1 çekirdek** | Proje, iş, soru, karar, spec (sürüm, kapı, imza), onay, bağ tablosu, yetki matrisi, problem+json, ETag, sayfalama/süzme/sıralama; ön yüzde `HttpRepo` İşler/Sorular/Spec/Onay | F-1..F-6 için API düzeyi testler yeşil; ajan token'ıyla imza/cevap/onay denemesi `403` + denetim (kabul 2); imzalı spec'te tek karakter değişince imza geçersiz (kabul 3); `rules.test.ts` hem `domain` hem API'de yeşil; ana sayfa < 1 sn (5 bin kayıt tohumu) |
| **B2 sohbet + gerçek zamanlı + MCP** | Kanal, mesaj, okuma imleci, SSE (sayaç, bildirim, değişiklik), MCP sunucusu (§8), bildirim görünürlüğü (F-3), zamanlanmış ajan işleri | Ajan MCP ile soru açar, CEO rozeti < 2 sn artar, CEO telefondan cevaplar, ajan `get_answers_since` ile okur (kabul 1); MCP'de olmayan eylemler sunucuda da reddedilir; müşteri principal'ı bildirimde ve aramada iç kayıt göremez |
| **B3 belge/diyagram sürümleri + dosyalar** | `document_version`, `diagram_version`, pin, fark; dosya deposu (tür doğrulama, SVG süzme), logo; FTS5 arama; BookStack aktarımı | Repo senkronu iki kez çalışınca kopya yok, CEO düzeltmesi ezilmez (kabul 4); BookStack rafları yorumlarıyla aktarılır, açık/cevaplı durum korunur (kabul 5); yasak türde dosya `422`; XSS test vektörleri süzülür |
| **B4 git + dağıtım/güncelleme** | Git bağlantısı (okuma, webhook ya da yoklama; eylemler onay üzerinden), güncelleyici, yedek/geri yükleme komutları | Bozuk imzalı imaj kurulmaz; kasıtlı başarısız migration'da otomatik geri dönüş ve veri kaybı yok; geri yükleme CI'da denenmiş; push/deploy eylemi yalnız WebAuthn onaylı `approval` ile yürür |

## 12. Açık sorular (CEO kararı)

| # | Soru | Öneri |
|---|---|---|
| Q-1 | Backend yığını: .NET 9 (tercih) mi, Node/TS (kural ve tip paylaşımı) mı? | **Node/TS (B)**: kurallar ve testler tek kopya kalır; F-1/F-2 gibi sapma riski en düşük. |
| Q-2 | Ajan ile CEO ayrımı nasıl sağlanacak (spec-0004 A/B)? | **Ajan için ayrı macOS kullanıcısı + TabTab Docker'ı CEO kullanıcısına ait Colima VM'de**, ajan soketi göremez. Ücretsiz; donanım anahtarı gerekmez (imza zaten passkey). |
| Q-3 | Soru cevabı da WebAuthn ister mi, yoksa yalnız imza ve zarf onayları mı? | **Yalnız imza ve zarf onayları WebAuthn**; cevap oturumla. Cevap sahteciliğine karşı oturum çerezi ajanın erişemediği tarayıcıda; telefonda sürtünme düşük kalır. |
| Q-4 | Denetim zinciri çapası nereye yazılsın? | **Günlük ve her imzada son hash, host'ta root'a ait `anchors/` dizinine yazılsın**; ayrıca haftalık özet CEO cihazına indirilsin. Dışa veri gitmez. |
| Q-5 | Müşteri ayrı giriş (bağlantı + passkey) alacak mı, yoksa yalnız CEO'nun "müşteri görünümü" anahtarı mı kalacak? | **B1–B2'de yalnız görünüm + sunucu süzmesi; gerçek müşteri principal'ı B3 sonrası**, ayrı karar. |
| Q-6 | Ön yüz için yerel alan adı ve TLS: `https://tabtab.local` + Caddy yerel CA mı? | **Evet**: WebAuthn güvenli bağlam ister; telefon için yerel CA kökü bir kez kurulur. |

## 13. Riskler

| Risk | Etki | Azaltma |
|---|---|---|
| Ajan aynı macOS kullanıcısında kalırsa güven sınırı kâğıt üstünde kalır | Kritik: DB'ye ve JS'e yazma, CEO adına eylem | B0 çıkış ölçütü Q-2 kararına bağlı; appsec kontrolü olmadan B1 başlamaz |
| SQLite'ta DB kullanıcı ayrımı yok; denetim kaydı tetikleyiciyle korunuyor | Yüksek: DB dosyasına erişen her şey zinciri yeniden yazabilir | Dosya erişimi yok (güven sınırı) + dış çapa (Q-4) + gece doğrulaması |
| Kural istemci ve sunucuda iki yerde tutulursa sapar | Yüksek | Tek `domain` paketi; contract testleri |
| WebAuthn yerel ağda TLS/alan adı sorunları (telefon) | Orta: CEO imzalayamaz | Q-6; kurulum betiği CA kökünü dışa aktarır; yedek passkey kaydı zorunlu |
| Passkey kaybı | Yüksek: imza yapılamaz | En az 2 kimlik bilgisi (telefon + bilgisayar) zorunlu; host konsolundan kurtarma kodu (`./stack tabtab enroll --recover`), denetime düşer |
| cosign keyless'ta beklenen kimliğin yanlış yazılması doğrulamayı anlamsızlaştırır | Yüksek | Doğrulama politikası güncelleyicinin içine gömülü, sabit `--certificate-identity`; CI'da sahte imajla negatif test |
| Migration geri dönüşsüz (kolon silme) | Orta | Genişlet-daralt deseni; daraltma bir sonraki sürümde; geri dönüş yedekten |
| MCP spec'i hızla değişiyor | Orta | MCP katmanı ince adaptör; araçlar `domain` servislerine bire bir |
| SSE bağlantısı telefon arka plandayken kopar | Düşük | `Last-Event-ID` yeniden oynatma; açılışta `GET /counters` |
| Eşzamanlı ajan yazmaları (SQLite tek yazıcı) | Düşük | WAL, kısa işlemler, tek yazma sırası (§3.1); tetik aşılırsa PostgreSQL |

## 14. Yeni bağımlılıklar (architecture-board)

Seçenek B için. Ön yüzde zaten olanlar (react, zustand, tiptap, xyflow) listelenmez.

| Bağımlılık | Yer | Gerekçe | Alternatif |
|---|---|---|---|
| `fastify` (+ `@fastify/cookie`, `@fastify/multipart`, `@fastify/rate-limit`) | sunucu | Hızlı, şema doğrulamalı HTTP; olgun eklentiler | Hono, Express |
| `drizzle-orm`, `drizzle-kit` | sunucu | Tipli SQL, SQLite/PostgreSQL ortak, SQL migration dosyaları | Kysely, Prisma (ağır motor) |
| `better-sqlite3` | sunucu | Senkron, hızlı, `VACUUM INTO`, FTS5 | `node:sqlite` (Node 22'de deneysel) |
| `zod` (+ `zod-to-json-schema` ya da zod 4 yerleşik JSON Schema) | domain | Tek şema: API doğrulama, OpenAPI, MCP araç şeması, istemci formu | TypeBox |
| `@simplewebauthn/server`, `@simplewebauthn/browser` | sunucu, web | WebAuthn kayıt/assertion doğrulaması; olgun, bakımlı | Kendi CBOR/COSE kodu (önerilmez) |
| `@modelcontextprotocol/sdk` | sunucu | Resmi MCP TS SDK, Streamable HTTP | Kendi JSON-RPC |
| `ulid` (ya da `ulidx`) | domain | ULID üretimi, monoton | `uuid` v7 |
| `@tanstack/react-query` | web | Sunucu durumu önbelleği, invalidation, iyimser güncelleme | SWR, elle zustand |
| `sanitize-html` ya da `dompurify` + `jsdom` | sunucu | Markdown/HTML süzme sunucuda (N-4); istemcide DOMPurify | — |
| `file-type` | sunucu | Sihirli bayt ile tür doğrulama | — |
| `msw` (dev) | web test | `HttpRepo` testleri | — |
| Caddy (imaj) | dağıtım | Yerel TLS, CSP başlıkları, statik sunum | Nginx + mkcert |
| cosign (CI + güncelleyici) | dağıtım | İmaj imzası ve doğrulaması (N-1d) | Notation |

## CEO kararları (2026-11-18)

| # | Karar |
|---|---|
| Q-1 | Yığın B: Node 22 / TypeScript, Fastify, Drizzle, SQLite (WAL). Kurallar `packages/domain`'de tek kopya. |
| Q-2 | Ajan ayrı macOS kullanıcısında; TabTab Docker'ı CEO kullanıcısına ait Colima VM'de. B0 çıkış ölçütü buna bağlı. |
| Q-3 | Yalnız imza ve zarf onayları WebAuthn; soru cevabı oturumla. |
| Q-4 | Denetim zinciri çapası host'ta root'a ait `anchors/`; haftalık özet CEO cihazına. |
| Q-5 | B1–B2'de yalnız müşteri görünümü + sunucu süzmesi; gerçek müşteri principal'ı B3 sonrası ayrı karar. |
| Q-6 | `https://tabtab.local` + Caddy yerel CA. |
