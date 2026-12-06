Status: Done (PR #32 merged 2026-12-06, cb7835f)
- İmza: CEO, 2026-12-06, sohbet; A-1..A-4 varsayılanları kabul edildi
Lane: 2 (öneri; BA notu §0). Sensitive area: none
Unlocks: none

# spec-0012 · Yetki kılavuzu: salt okunur sayfa (insan / ajan / MCP ne yapabilir)

- Tarih: 2026-12-06 · İstek: CEO (§1). Bağlam: spec-0001 §7.2/§20 (yetki matrisi `ACTIONS`), spec-0011 (`write:projects`, `create_project_direct`).

## 0. Sınıf notu (BA)

Lane 1 ölçütü "görünür yeniden tasarım yok, yeni sözleşme yok". Burada **yeni bir ekran** ve dört pakete (`domain`, `api-contract`, `server` testi/üretici, `web`) dokunan yeni bir paylaşılan sabit var; güven sınırı, veri modeli, auth, dış çağrı, bağımlılık yok. Öneri: **Lane 2**, kapı olarak yalnız `spec-critic` (appsec/architecture-board gerekmez: yeni girdi, sır, dosya, dış çağrı, bağımlılık yok). Ana oturum Lane 1'e indirmek isterse: tek spec-critic turu yine önerilir (kaymayı önleyen test tasarımı bu spec'in özü).

## Summary

**Sorun.** CEO, kimin ne yapabildiğini (insan, ajan token'ı, MCP aracı) tek yerde görmek istiyor. Elle yazılmış bir tablo `ACTIONS` ile kayar (yeni eylem/kapsam/araç eklenir, tablo eskir).

**Hedef.** Uygulamada **Ayarlar → "Yetkiler"** sekmesi (`/ayarlar?t=yetkiler`), salt okunur, üç bölüm. Tüm veri koddaki tek kaynaktan türer; bir rol/kapsam/araç satırsız kalırsa test kırılır.

**Bulgu (koddan).** İnsan tarafında çok rollü model **yok**: `Principal` = `ceo` (oturum; `customerView` bayrağıyla salt okunur önizleme) | `agent` (token: `scopes[]` + `projects`) | `system` (iş/CLI). "İnsan rolü" sütunları bu yüzden: **CEO oturumu**, **Müşteri görünümü** (yalnız okuma). `system` kılavuzda yok (insan/ajan/MCP değil; `authz.ts:281` hiçbir eylemi yapamaz). Kapsamlar `Scope` tipi (`types.ts:692`): `read`, `write:{issues,questions,specs,comments,docs,approvals,projects}`, `gate:<kapı>` × 3 (`GATE_NAMES`, `rules/specs.ts:14`). MCP araç listesi yalnız sunucuda: `TOOLS` (`mcp/tools/index.ts:18`, ~69 araç; her `ToolDef`: `name`, `action`, `write`, `authzAnyGate`/`authzCtx`); kapsam `ACTIONS[action].scope` ile türer.

**Çözüm (teknik karar, §4).** (1) `domain`: `SCOPES` + `SCOPE_KEYS: Record<Scope, true>` (tip tam eşleşmesi) ve saf `buildPermissionGuide(tools)` → `{ humans, scopes, tools }`; `ACTIONS`'tan türer; `tools` parametresi **yapısal** tiptir (domain `api-contract`'a bağlanmaz). (2) `McpToolRow` tipi ve `MCP_TOOL_CATALOG` **`packages/api-contract`** içinde tanımlanır (domain importu yok; api-contract bugün `@tabtab/domain`'e bağlı değil, yeni paket bağımlılığı eklenmez). Katalog `TOOLS`'tan üretilmiş dosyadır (`mcp-tools.generated.ts`); sunucu testi dosyanın güncel olduğunu doğrular. (3) `web`: `MCP_TOOL_CATALOG`'u `buildPermissionGuide`'a geçirir, yalnız çizer. **Yeni endpoint yok**, istek yok.

**Etki.** `packages/domain/src/` (yeni `permission-guide.ts` + `index` dışa aktarımı + test), `packages/api-contract/src/` (üretilmiş dosya), `apps/server` (üretici betik + güncellik/örtüşme testi), `apps/web/src/features/dashboard/SettingsPage.tsx` (+ yeni `PermissionGuideTab.tsx`, test). Veri modeli, migration, bağımlılık, env, API sözleşmesi, denetim kaydı yok.

## 1. CEO'nun kendi cümleleri (kayıt)

> uygulamaya bir tane de yetki kılavuzu koymanı istiyorum. readonly. insan ne yapabilir, ajan ne yapabilir, mcp ne yapabilir tablosu

**Yorumum.** (1) Uygulama içinde, salt okunur bir sayfa. (2) Üç tablo: insan / ajan / MCP. (3) "İnsan" = bu üründe CEO oturumu (+ müşteri görünümü); başka insan rolü yok. (4) Tablo koddan türer; elle metin yok (kayma olmasın).

## 2. Gereksinimler (EARS)

- **REQ-1** Oturum açmış kullanıcı `/ayarlar?t=yetkiler` sekmesinde üç bölüm görür: İnsan, Ajan, MCP. Sekme, `TABS` listesinde "Yetkiler" adıyla vardır.
- **REQ-2** **İnsan bölümü:** `ACTIONS`'ın her eylemi için bir satır: eylem adı, CEO oturumu (yapabilir), Müşteri görünümü (`mutating` ise yok, değilse okuma), "ek passkey" işareti (`webauthn: true` ise; politika kipine bağlı olduğu notuyla).
- **REQ-3** **Ajan bölümü:** her kapsam (`SCOPES`; `gate:<kapı>` üç ayrı kapsam) için bir satır: kapsamın verdiği eylemler (`ACTIONS`'ta `agent: true` ve `scope` eşit; toplam **11** kapsam: 8 sabit + 3 kapı); `scope: 'gate'` eylemleri (`passGate`, `closeFinding`) her `gate:<kapı>` satırında listelenir. Ayrıca "Ajanın yapamadığı eylemler" listesi (`agent: false`; hepsi CEO'ya ait). Ajan token'ının proje listesi (`*` ya da liste) kapsamdan bağımsız bir sınır olarak notlanır.
- **REQ-4** **MCP bölümü:** katalogdaki her araç için bir satır: araç adı, yazar/okur, bağlı eylem, gereken kapsam, araç `title`. Kapsam dizgesi biçimi (`McpToolRow.scope: string`): tek kapsam `write:issues`; kapı aracı, girdiden bağımsız kapı listesi varsa (`authzAnyGate`, ör. `close_finding`) `gate:a|gate:b|gate:c` (herhangi biri yeter); kapı girdiden gelirse (`authzCtx`, ör. `pass_gate`) `gate:*` (girdideki kapının kapsamı).
- **REQ-5** Sayfada hiçbir giriş denetimi yoktur: düzenle/kaydet/sil/aç-kapat düğmesi, form alanı, `input`/`select`/`textarea` yok; yalnız okuma vardır; arama/süzme de yoktur (kapsam dışı, A-3).
- **REQ-6** Veri **yalnız** `ACTIONS`, `SCOPES`, `GATE_NAMES` ve üretilmiş araç katalogundan türer; bileşende eylem/kapsam/araç adı sabit yazılmaz. Sayfa ağ isteği yapmaz.
- **REQ-7** Kayma korumaları, tam olarak şunlar kırılır: (a) `Scope` tipine yeni üye eklenip `SCOPE_KEYS` (`Record<Scope, true>`) güncellenmezse `tsc` kırılır; `SCOPES` listesi `SCOPE_KEYS` anahtarlarından türer, ayrı elle liste yoktur; (b) web kapsam açıklama haritası `satisfies Record<Scope, string>` olduğundan yeni kapsamın TR açıklaması yoksa `tsc` kırılır; (c) `TOOLS`'a araç eklenir/değişirse ama `mcp-tools.generated.ts` yeniden üretilmezse sunucu testi kırılır (AC-5, üretilmiş dosya ≠ `TOOLS`); (d) `ACTIONS`'a eylem eklenirse kılavuz satırı otomatik çıkar (bağımsız sayım, AC-3); (e) satır üretimi `ACTIONS`'ı bağımsız yeniden okuyan testle doğrulanır (AC-3/AC-4). Kılavuz kodunu atlayıp elle satır eklemek testleri kırar (satır kümesi = türetilen küme).
- **REQ-8** Oturum yoksa sekme açılmaz: mevcut koruma (`giris`'e yönlendirme) geçerlidir; yeni kimlik/yetki mantığı eklenmez.
- **REQ-9** Metin: sekme/bölüm/sütun başlıkları, kapsam açıklamaları ve açıklama notları TR; eylem ve araç adları teknik kimlik olarak aynen gösterilir (çevrilmez).

## 3. Ekran durumları

Veri derleme zamanında pakete gömülü: **yükleniyor yok, hata yok, boş yok** (tablolar derleme-zamanı testle boş olamaz; AC-3). Başarı: üç bölüm. Yetkisiz (oturumsuz): `giriş` yönlendirmesi (mevcut, AC-8). Yeni metinler `ux-writer`'a gider (kopya destesi `docs/kanit/0012-copy-deck.md`: sekme adı, 3 bölüm başlığı, sütun başlıkları, 11 kapsam açıklaması, "ek passkey" notu, proje listesi notu); BA §3'ü destede gelen anahtarlarla günceller. Eylem/araç satırları anahtarsız (teknik kimlik).

Geniş tablo: dar ekranda (375 px) yatay kaydırma tablo kabı içinde; sayfa kaydırması yok (AC-9).

## 4. Teknik karar (alternatifler)

| Seçenek | Karar |
|---|---|
| **A. Üretilmiş katalog (api-contract) + domain'de saf türetici + güncellik testi**: web sunucuya bağlanmaz, endpoint yok, kayma testle yakalanır | **Seçildi** |
| B. `GET /api/permissions` (sunucu `TOOLS`'tan canlı üretir): her zaman güncel, ama yeni uç, yetki, OpenAPI ve test yüzeyi | Reddedildi (CEO: gerekmedikçe uç yok; A aynı garantiyi testle verir) |
| C. Elle yazılmış araç listesi + eşleşme testi: kayma testle yakalanır ama ikinci kopya elle tutulur | Reddedildi (üretim aynı testi zaten içerir, elle yazım gerekmez) |
| D. Markdown/yardım sayfası: kayar | Reddedildi |
| Yerleşim: Ayarlar sekmesi (A) / yeni üst rota `/yetkiler` / `yardim` altı | **Ayarlar sekmesi**: tek `TABS` satırı, mevcut oturum koruması |

**Tasarım.** `buildPermissionGuide(tools)` saf (I/O yok); `tools` yapısal tip `{name,title,action,write,scope}[]`. `SCOPE_KEYS: Record<Scope, true>` (domain, `types.ts` `Scope` ile aynı yerde/yakın); `SCOPES = Object.keys(SCOPE_KEYS)`; `gate:<g>` anahtarları `GATE_NAMES` ile tam eşleşme için tipli şablon. `McpToolRow` api-contract'ta; domain onu import etmez.

**Üretici (F2).** `apps/server/package.json`: `"gen:mcp-tools": "tsc -b && node scripts/gen-mcp-tools.mjs"`. Betik `../dist/mcp/tools/index.js`'ten `TOOLS`'u içe alır ve `packages/api-contract/src/mcp-tools.generated.ts`'i yazar (başlıkta "üretildi, elle düzenleme" ve komut). Sıra: sunucu derle → üret → `api-contract` yeniden derle (`tsc -b`; betik sonunda `packages/api-contract` için `tsc -b`'yi çağırır). Desen: `packages/api-contract` `"openapi": "tsc -b && node scripts/openapi.mjs"` + `test/openapi.test.ts:124-127` (depodaki dosya üreticiyle senkron). Araç `scope`: `ACTIONS[action].scope`; `'gate'` ise yukarıdaki biçim (`authzAnyGate` → `gate:a|gate:b|gate:c`; `authzCtx` kapı → `gate:*`).

## 5. Veri ve API sözleşmesi

Endpoint, veri modeli, migration, denetim: **yok**. Yeni dışa aktarımlar: `domain` → `SCOPES`, `SCOPE_KEYS`, `buildPermissionGuide`, tip `PermissionGuide` (girdi: yapısal `{name,title,action,write,scope}`); `api-contract` → `McpToolRow {name,title,action,write,scope: string}` ve `MCP_TOOL_CATALOG: readonly McpToolRow[]` (üretilmiş). `api-contract`'a `@tabtab/domain` bağımlılığı **eklenmez**; paket `package.json` değişmez.

## 6. Tehdit modeli

Güven sınırı yok; yeni girdi yok. Veri **meta veridir** (eylem/kapsam/araç adları), sır içermez; kaynak kod zaten açık ürün adlarıdır. Gösterim yalnız oturumlu web'de; ajan token'ı oturum çerezi kullanamaz. Müşteri görünümü, CEO'nun açıp kapattığı oturum bayrağıdır (`customer_view`, sunucuda oturum satırında; `sessions.ts:19,60`); ayrı kimlik/kullanıcı değildir, görünen meta veri CEO oturumundakiyle aynıdır, yeni veri açılmaz (A-2). Kılavuz bilgi amaçlıdır; **yetki kararını etkilemez** (kararı yalnız `authorize` verir, `authz.ts:273`): kılavuz yanlış olsa bile erişim genişlemez.

## 7. Kabul ölçütleri ↔ test eşlemesi

| AC | Ölçüt | Test (en alt katman) |
|---|---|---|
| AC-1 | `/ayarlar?t=yetkiler` üç bölüm başlığını ve sekme düğmesini gösterir | web: `PermissionGuideTab.test.tsx` (RTL) |
| AC-2 | Sekmede `button`, `input`, `select`, `textarea`, `form` yok (sekme düğmelerinin kendisi hariç); ağ isteği yok (fetch çağrılmaz) | web test: sorgu + fetch spy |
| AC-3 | İnsan satırları: her `ACTIONS` anahtarı tam bir satır; testin kendi `Object.entries(ACTIONS)` döngüsü (builder'ın kodunu paylaşmadan) her eylem için beklenen `customerView` (`mutating ? yok : okuma`) ve `webauthn` değerini hesaplar, satırla eşler; fazla/eksik satır kırar. Yeni eylem otomatik satır alır (test elle güncelleme istemez) | domain: `permission-guide.test.ts` |
| AC-4 | `SCOPES` küme eşitliği **sabit sıralı 11'li literal** ile (8 sabit + `gate:spec-critic`, `gate:appsec`, `gate:architecture-board`); her kapsam satırı, testin kendi `ACTIONS` süzmesiyle bulduğu eylem kümesine eşit (`gate` eylemleri üç kapı satırında); `agent: false` her eylem "yapamadığı" listesinde; `Scope` tipine üye eklenip `SCOPE_KEYS` unutulursa `tsc` kırılır (`npm run typecheck`) | domain test + typecheck |
| AC-5 | Sunucu testi `TOOLS`'u içe alır; beklenen satırı **kendi satır içi mantığıyla** `ACTIONS[tool.action]`'dan hesaplar (üreticinin eşleme fonksiyonunu kullanmaz): ad kümesi, `action`, `write`, `scope` (`gate` ise `authzAnyGate` varsa `gate:a|…`, `authzCtx` kapı döndürüyorsa `gate:*`); commitli `mcp-tools.generated.ts` ile bayt/derin eşit değilse kırılır; her araç `action`'ı `ACTIONS`'ta var ve `agent: true`; `scope: 'gate'` eylemli araçta `authzAnyGate` ya da kapı döndüren `authzCtx` yoksa kırılır | server: `mcp/tool-catalog.test.ts` |
| AC-6 | Bilinen araç `create_project_direct` MCP bölümünde: eylem `agentCreateProject`, kapsam `write:projects`, yazar; `get_agent_guide` okur | domain/web test (örnek sabit satır) |
| AC-7 | İnsan satırı: `acceptDecision` "ek passkey" işaretli; `answerQuestion` yok; `readRecords` Müşteri görünümünde "okuma", `createIssue` "yok" | domain test |
| AC-8 | Oturumsuz `/ayarlar?t=yetkiler` → `/giris` (mevcut yönlendirme bozulmaz) | web: `routes.test.tsx` deseni |
| AC-9 | 375 px'te sayfada yatay kaydırma yok (tablo kabı kendi içinde kayar); oturumlu CEO sekmeyi üç bölümle görür | Playwright e2e: yeni `e2e/tests/yetki-kilavuzu.spec.ts` (viewport 375, `document.scrollingElement.scrollWidth <= innerWidth`); `npm run e2e` (`verify:full` içinde, tam kontrolde koşar) |
| AC-10 | Üretici iki kez art arda çalışınca çıktı baytları aynı ve commitli dosyayla eşit | server test: üreticiyi iki kez (çocuk süreç/içe aktarılan fonksiyon) çalıştırır, `Buffer.equals` karşılaştırır |
| AC-11 | Mevcut test takımı (`check --fast`) geçer; yeni `ACTIONS`/`TOOLS` değişikliği yok | `harness/bin/check --fast` |

## 8. Atomik iş paketleri

| WP | İçerik | Dosyalar | Bağımlı | Birim |
|---|---|---|---|---|
| P1 | `SCOPE_KEYS`, `SCOPES`, `buildPermissionGuide`, yapısal tip, test (AC-3,4,7) | `packages/domain/src/permission-guide.ts` (+test, `index.ts`) | - | `react-engineer` (TS) |
| P2 | `McpToolRow` + `MCP_TOOL_CATALOG` + üretici + sunucu testi (AC-5,6,10) | `packages/api-contract/src/mcp-tools.generated.ts` (+`mcp-tools.ts` tip, `index.ts`), `apps/server/scripts/gen-mcp-tools.mjs`, `apps/server/package.json` (`gen:mcp-tools`), `apps/server/src/mcp/tool-catalog.test.ts` | - (P1'den bağımsız; domain importu yok) | `react-engineer` (TS) |
| P3 | `ux-writer`: kopya destesi | `docs/kanit/0012-copy-deck.md` | P1 (kapsam listesi) | `ux-writer` |
| P4 | Sekme + `TABS` + kapsam açıklama haritası (`satisfies Record<Scope,string>`) + testler (AC-1,2,8,9) | `apps/web/src/features/dashboard/PermissionGuideTab.tsx` (+test), `SettingsPage.tsx`, `e2e/tests/yetki-kilavuzu.spec.ts` | P1,P2,P3 | `react-engineer` |

P1 ve P2 ayrık dosyalardır, paralel olabilir (P2 domain'e bağlı değil). Toplam ~11 dosya.

## 9. Varsayımlar ve riskler

- **A-1** "İnsan" = CEO oturumu + müşteri görünümü; çok rollü model yok (`Principal`). CEO "insan" derken bunu kast ediyorsa değişiklik yok.
- **A-2** Müşteri görünümü oturumunda da sekme görünür (salt okunur, sır yok). Alternatif: müşteri görünümünde gizle. Öneri: **görünür kalsın**; ajan iç adları müşteriye gösterilmesin isteniyorsa tek `if` ile gizlenir.
- **A-3** Arama/süzme yok (~190 eylem, ~69 araç): kapsam dışı; gerekirse sonraki iş. Kaydırılabilir bölümler + başlık bağlantıları yeterli.
- **A-4** Eylem/araç satırlarının TR açıklaması yok (teknik kimlik + araç `title`); 190+ anahtar kopya yükü bakım yükü getirir ve kayar. Araç açıklaması (`description`, İngilizce, ajan içindir) gösterilmez.
- **Risk** Üretilmiş dosyayı unutup commit etmeme: AC-5 testi CI'da kırar, mesaj komutu söyler.
- **Geri alma:** tek PR geri alınır; veri/migration yok.
- **Dağıtım:** normal teslim yolu (feature → dev → test → main); sunucu ve web birlikte çıkar.

## 10. Açık sorular

Yok (A-1..A-3 öneri değerleriyle; ana oturum Type 2 olarak karara bağlar).
