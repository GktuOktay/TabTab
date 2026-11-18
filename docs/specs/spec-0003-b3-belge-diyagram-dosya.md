Status: İmzalandı — CEO ön onayı, 2026-11-18 (sohbette "hepsini imzaladığımı varsay"), sürüm R1
Lane: 2

# spec-0003 · Backend B3 (belge/diyagram sürümleri, dosya deposu, arama, BookStack aktarımı)

- Tarih: 2026-11-18 · Yazar: business-analyst · İmzacı: CEO
- Bağlam: [backend-mimarisi.md](../mimari/backend-mimarisi.md) §4.4, §7.1, §11 (B3 satırı), §14; [spec-0001](spec-0001-backend-b0-b1.md) (biçim, kurallar, hata modeli; burada tekrarlanmaz); [musteri-isterleri.md](../musteri-isterleri.md) §3.10, §3.12, F-10, F-47..F-58, F-83, kabul 4 ve 5.
- Kural: spec-0001 ile çelişmeyen her şey (problem+json, ETag/If-Match, Idempotency-Key, imleç sayfalama, `Scope` süzgeci, denetim zinciri, `untrusted`) aynen geçerlidir. Bu belge yalnız B3'ün eklediklerini yazar.
- Migration numaraları **0200–0299** bandındadır (paralel fazlarla çakışmaması için); `0200_documents_diagrams`, `0201_files_search`.

## 1. Amaç

B1'de yalnız mock'ta yaşayan belge ve diyagramı sürümlü, denetimli, sunucuda süzülen kayıtlara; logo ve ekleri doğrulanmış dosya deposuna; tüm kayıtları müşteri görünümüne saygılı tek bir aramaya; BookStack'teki mevcut içeriği (raflar, kitaplar, sayfalar, yorumlar) tek seferlik ve tekrarlanabilir biçimde TabTab'a taşımak.

## 2. Kapsam

### 2.1 İçeri

| # | Başlık |
|---|---|
| S-1 | `document` + değişmez `document_version` (markdown ya da TipTap JSON), satır sürümü ETag, sürüm listesi, sürüm gövdesi, iki sürüm farkı (`GET /documents/{id}/diff`). |
| S-2 | `diagram` + değişmez `diagram_version` (gövde: `@xyflow` düğüm/kenar JSON + isteğe bağlı mermaid + anlatım adımları), `diagram_pin` (düğüm/kenara iğneli gerçek `Question`), sürüm farkı (düğüm/kenar ekle-sil-değiştir). |
| S-3 | `proposal`: ajan, var olan belge/diyagramı **doğrudan değiştiremez**; öneri açar. Kabul/ret yalnız CEO (`acceptProposal`/`rejectProposal`). Kabul yeni sürümü üretir. |
| S-4 | Repo senkronu: `POST /documents:sync` ve `./cli docs-sync <dizin>`; `source_path` + `source_sha` ile idempotent; CEO düzeltmesi ezilmez (kabul 4). |
| S-5 | Dosya deposu: `POST /files` (multipart), `GET /files/{sha}`, proje logosu `POST /projects/{id}/logo`. Sihirli bayt ile tür doğrulama, boyut sınırı, SVG süzme, içerik adresli (`sha256`) dosyalar. |
| S-6 | Sunucuda içerik süzme: markdown/HTML (`sanitize-html`), TipTap JSON, diyagram metinleri, SVG. Yazma anında ve (belge gövdesi için) okurken değil, **yalnız yazarken** süzülür; saklanan şey zaten süzülmüştür. |
| S-7 | FTS5 arama: `GET /search?q=` iş, soru, karar, spec, belge ve diyagram (başlık + metin) üzerinde; Türkçe aksan ve noktalı/noktasız i duyarsız; **görünürlük ve proje kapsamı sorgu anında** `Scope` ile uygulanır (müşteri görünümü iç kaydı hiç görmez). |
| S-8 | BookStack aktarımı: `./cli import-bookstack <dump.json>` (ve `--fetch` ile BookStack API'sinden dump üretme). Raf → proje, kitap → belge grubu, sayfa → belge; `S-n` sayfaları → soru (açık/cevaplı durum ve cevap korunur), `B-n` → beklenen; yorumlar taşınır. İdempotent. |
| S-9 | MCP: `list_documents`, `read_document`, `propose_document_change`, `list_diagrams`, `read_diagram`, `propose_diagram_change`, `search_records`. Gövde ve başlıklar `untrusted` altında. |
| S-10 | Ön yüz: Belgeler ve Mimari ekranlarında `HttpRepo`, sürüm geçmişi + fark, proje logosu yükleme, genel arama (komut paleti) http'ye bağlanır. |

### 2.2 Dışarıda (bilinçli)

- Gerçek zamanlı ortak düzenleme, canvas'ın tarayıcıda yeniden tasarımı (B2 sonrası).
- Müşteri principal'ı (Q-5, ayrı karar). Müşteri görünümü hâlâ CEO oturumunun önizleme anahtarıdır.
- Mermaid/dot sunucuda çizimi (istemcide kalır). Belge şablonları. PlantUML.
- PDF/DOCX metin çıkarımı ve ek içeriğinin aranması (yalnız ad aranır).
- BookStack'in canlı iki yönlü eşitlemesi; tek yönlü, tekrarlanabilir aktarım vardır.
- Resim yeniden boyutlandırma / rasterleştirme (SVG süzülür, rasterleştirilmez).

## 3. Kararlar ve varsayımlar

- V-1 Belge gövdesi **sürümde** durur; `document` satırı üst veridir. Sürüm değiştirilemez (tetikleyici, spec_version ile aynı desen). Yeni sürüm = yeni satır; `document.current_version` günceli gösterir; `body_hash = sha256Hex(NFC + \n normalizasyonu)` (domain `hashBody`).
- V-2 Belge biçimi iki değerlidir: `markdown` (varsayılan) ve `tiptap` (ProseMirror JSON dizesi). Biçim belge düzeyindedir ve değişmez; ajan yalnız `markdown` önerir.
- V-3 Anahtarlar: belge `<PROJE>-DOK<n>`, diyagram `<PROJE>-DGM<n>` (proje sayacı, `project_counter` türleri `document`, `diagram`).
- V-4 Yetki (domain `ACTIONS`): `createDoc`, `proposeDocChange`, `createDiagram`, `proposeDiagramChange`, `createDiagramPin` ajan için `write:docs` kapsamı ister (yeni kapsam; B1'deki `write:comments` geçici eşlemesi kalkar). `updateDoc`, `updateDiagram`, `acceptProposal`, `rejectProposal`, `syncDocs`, `uploadFile`(logo), `setVisibility` CEO'dur. Ajan yeni belge/diyagram açabilir (her zaman `internal`, belge `draft`); var olana yazması yalnız öneridir. Müşteri görünümü (önizleme) yazamaz.
- V-5 `GET /files/{sha}` yalnız kapsamdaki bir `file` satırı varsa döner; müşteri görünümünde yalnız `visibility='customer'` dosyalar (logo, proje görünürlüğünü izler). Başlıklar: `X-Content-Type-Options: nosniff`, `Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; sandbox`, `Cross-Origin-Resource-Policy: same-origin`, `Cache-Control: private, max-age=31536000, immutable`.
- V-6 Dosya türü **içerikten** belirlenir (`file-type`), istemcinin `Content-Type`ı ve uzantısı yalnız ipucudur ve çelişirse red. SVG için `file-type` yoktur: metin `<svg` ile başlıyorsa ve uzantı/ipucu `svg` ise kabul, süzülmüş çıktı saklanır.
- V-7 Aktarım yalnız `system` principal'ı ile (CLI) çalışır; denetim satırı `via=cli`, eylem `importBookStack`/`syncDocs`. HTTP yolu yoktur (CEO istemezse BookStack tokenı sunucuya girmez).
- V-8 Yeni bağımlılıklar (sunucu, tam sürüm, ≥ 2 hafta eski; tedarik zinciri: yalnız bu üç paket ve geçişli bağımlılıkları): `sanitize-html@2.18.1` (+ `@types/sanitize-html@2.16.2`, dev), `file-type@22.2.0`, `@fastify/multipart@10.1.6`. `dompurify` + `jsdom` seçilmedi (sunucuda DOM taklidi ağır; `sanitize-html` DOM'suz). `package-lock.json` güncellenir; `npm ci` temiz.

## 4. Veri şeması (özet)

Ortak taban spec-0001 §6'dadır (`id`, `key`, `project_id`, `title`, `visibility`, `created_at`, `updated_at`, `version`, `archived_at`, `created_by`).

| Tablo | Ek alanlar / not |
|---|---|
| `document` | `status` (`draft`/`published`), `kind` (`belge`,`mimari`,`adr`,`plan`,`rapor`,`diger`), `book` (grup adı), `parent_id`, `format`, `current_version`, `source_path`, `source_sha`, `synced_version`, `sync_state` (`none`/`clean`/`conflict`), `pending_source_sha`. `UNIQUE(project_id, source_path) WHERE source_path IS NOT NULL`. |
| `document_version` | `PK(document_id, n)`, `format`, `body`, `body_hash`, `summary`, `author`, `source` (`ui`,`agent`,`repo`,`import`,`proposal`), `created_at`. Değişmez. |
| `diagram` / `diagram_version` | Aynı desen; `body` JSON dizesi (zod ile doğrulanır). |
| `diagram_pin` | `diagram_id`, `node_id`/`edge_id` (biri), `question_id` (FK), `by`, `at`. |
| `proposal` | `record_type` (`document`/`diagram`), `record_id`, `base_version`, `body`, `summary`, `status`, `source` (`agent`/`repo`), `source_sha`, `by`, `at`, `decided_at`, `decided_version`. |
| `document_comment` | `document_id`, `author`, `text`, `at`, `visibility`, `import_ref` (BookStack yorum kimliği, tekrar eklenmez). |
| `file` | `sha256`, `name`, `mime`, `size`, `kind` (`logo`/`attachment`), `project_id`, `visibility`, `created_by`, `created_at`. Bayt içeriği `<DATA_DIR>/files/<sha[0:2]>/<sha>`. |
| `project.logo_sha` | `ADD COLUMN` (NULL). Proje yanıtında `logo` = `/api/v1/files/<sha>` ya da `null`. |
| `search_fts` + `search_doc` | FTS5 (`unicode61 remove_diacritics 2`); `search_doc(rowid, type, record_id)` eşlemesi; tetikleyiciler iş, soru, karar, spec sürümü, belge sürümü, diyagram başlığı yazılınca günceller. Göç sırasında mevcut kayıtlar doldurulur. |
| `import_map` | `(source, source_id) PK` → `record_type`, `record_id`, `content_hash`. Aktarımın tekrarlanabilirliği buradadır. |

Tetikleyiciler `triggers.sql`'e eklenir (belge/diyagram sürümü değişmez; FTS bakımı).

## 5. REST

| Uç | Yetki | Not |
|---|---|---|
| `GET /documents` | `CA` | `project`, `f.kind`, `f.status` süzgeçleri, sayfalama; gövde yok. |
| `POST /documents` | `CA` | `Idempotency-Key` zorunlu. Ajanda `internal`+`draft` zorla. |
| `GET /documents/{id}` | `CA` | Güncel gövde, ETag. |
| `PATCH /documents/{id}` | `C` + `If-Match` | Başlık/tür/durum/görünürlük/grup; `body` verilirse yeni sürüm. |
| `GET /documents/{id}/versions`, `/versions/{n}`, `/diff?from&to` | `CA` | Fark satır tabanlıdır (`specs/diff.ts`). |
| `POST /documents/{id}/proposals`, `GET …/proposals`, `POST …/proposals/{pid}:accept`, `:reject` | ajan açar, CEO karar verir | Kabul: `If-Match` + yeni sürüm. |
| `POST /documents:sync` | `C` | Gövde: `{projectId, items[{sourcePath, sourceSha, title, body, kind?, book?}]}`. Sonuç öğe başına `created|updated|unchanged|conflict`. |
| `GET/POST /documents/{id}/comments` | `CA` | |
| `GET/POST /diagrams`, `GET/PATCH /diagrams/{id}`, `/versions`, `/versions/{n}`, `/diff`, `/proposals…` | belge ile aynı desen | |
| `GET/POST /diagrams/{id}/pins` | `CA` | Pin yeni bir soru açar (`write:questions` da gerekir) ya da var olan soruya bağlanır. |
| `POST /files` | `CA` | multipart (`file`, `projectId`, `kind`); `422 validation_failed` + `errors[].message='forbidden_file_type'`; `413` yerine `422 file_too_large`. |
| `GET /files/{sha}` | `CA` | Bkz. V-5. |
| `POST /projects/{id}/logo` | `C` | multipart; yalnız PNG/JPEG/WebP/SVG ≤ 1 MiB. |
| `GET /search?q=&project=&type=&limit=` | `CA` | Sonuç: `{items[{type,id,key,projectId,title,snippet,rank}], total}`. |

Sınırlar: logo 1 MiB, ek 10 MiB; izinli ek türleri PNG, JPEG, GIF, WebP, PDF, SVG (süzülür). İzinsiz: HTML, JS, ELF/Mach-O/PE (yürütülebilir), zip ve diğer her şey, boş dosya, içeriği türüyle çelişen dosya. Belge gövdesi ≤ 200 000 karakter; diyagram ≤ 500 düğüm, ≤ 1000 kenar, mermaid ≤ 50 000.

## 6. İçerik süzme kuralları

1. **Markdown:** kod çiti ve satır içi kod dışında ham HTML etiketleri `sanitize-html` ile süzülür; izinli etiketler: `details, summary, kbd, br, sub, sup, mark, u, s, ins, del, abbr` (öznitelik yok). `script`, `style`, `iframe`, `object`, `embed`, `form`, `svg`, `math`, `img` ham olarak düşürülür; HTML yorumları ve CDATA silinir. Bağlantı hedefleri (`[x](u)`, `![x](u)`, `[x]: u`, `<u>`) **şema izin listesi** ile denetlenir (`http`, `https`, `mailto`, `tel`, göreli, `#`, `/api/v1/files/`); varlık çözülmüş ve boşluk/denetim karakteri soyulmuş değere bakılır (`java\tscript:`, `&#106;avascript:`, `data:`, `vbscript:` yakalanır). Reddedilen hedef `#` olur.
2. **TipTap JSON:** ayrıştırılır (derinlik ≤ 40, ≤ 20 000 düğüm), yalnız bilinen düğüm/imza tipleri kalır; `href`/`src` aynı şema listesinden geçer; `html` ve bilinmeyen tipler silinir; normalleştirilip yeniden serileştirilir.
3. **Diyagram gövdesi:** zod şeması; etiketler düz metindir, gizli/biçim karakterleri (`hidden_characters`) reddedilir.
4. **SVG:** `sanitize-html` XML modunda izin listesiyle; `script`, `foreignObject`, `style`, `use`, `image`, `a`, tüm `on*` ve `href`/`xlink:href`, `style` özniteliği düşer; `url(...)` yalnız `#` parçasına gidebilir.
5. Süzme sonucu girdiden farklıysa yanıt `sanitized: true` taşır; denetim `payload` yalnız sayaç (neyin silindiği değil) içerir.
6. İstemci (React) ayrıca `rehype-sanitize` ile süzer; sunucu tek güvence değildir ama istemciye güvenmez.

## 7. Repo senkronu ve çakışma (kabul 4)

Öğe başına `(project_id, source_path)` ile eşleşme:
- Yok → belge + sürüm 1 (`source=repo`), `source_sha`, `synced_version=1`, `sync_state=clean`. Sonuç `created`.
- Var, `source_sha` eşit → hiçbir şey yazılmaz. Sonuç `unchanged` (**ikinci çalıştırmada kopya ve yeni sürüm yok**).
- Var, sha farklı, `current_version == synced_version` (CEO araya girmemiş) → yeni sürüm, `source_sha` ve `synced_version` güncellenir. Sonuç `updated`.
- Var, sha farklı, `current_version > synced_version` (CEO düzeltmiş) → **ezilmez**; repo gövdesi `source=repo` bir `proposal` olur, `sync_state=conflict`, `pending_source_sha` yazılır. Aynı sha tekrar gelirse yeni öneri açılmaz. Sonuç `conflict`. CEO öneriyi kabul ederse `synced_version` yeni sürüme, `source_sha` bekleyene çekilir (`clean`); reddederse `source_sha` bekleyene çekilir, durum `none`, yani aynı repo sürümü bir daha çakışma üretmez.

## 8. BookStack aktarımı (kabul 5)

Girdi: `dump.json` = `{shelves:[{id,name,description,books:[{id,name,pages:[{id,name,markdown?,html?,comments:[{id,author,html|text,created_at}]}]}]}]}`. `--fetch` BookStack API'sinden (`/api/shelves`, `/api/books/{id}`, `/api/pages/{id}`, `/api/comments`) aynı biçimi üretir (kimlik/secret ortam değişkeninden, kaydedilmez).

- Raf → proje: `--map "<raf adı>=KOD"` ile verilirse o proje; yoksa kodu ya da başlığı raf adıyla (büyük/küçük harfsiz, noktalamasız) eşleşen proje; yoksa raf adından türetilen kodla yeni proje (iç görünürlük). Çakışan kod `2..5` harf olacak biçimde sayısal olmayan ek ile çözülür; çözülemezse rapor edilir ve raf atlanır.
- Kitap: `Sorular`, `Cevaplananlar`, `Beklenenler` adlı kitapların dizin sayfaları (`Sorular`, `Cevaplananlar`, `Beklenenler`) atlanır (üretilmiş dizin). Bu kitaplardaki `S-n · başlık` sayfaları **soru**, `B-n · başlık` sayfaları **beklenen** olur. `Cevaplananlar` kitabındaki soru `answered`, öbürleri `open`. Cevap metni: `--ceo "<ad>"` ile CEO'nun son yorumu, verilmediyse son yorum. Soru gövdesi sayfa metnidir, şık yoktur (cevap `custom`).
- Diğer sayfalar → belge (`book` = kitap adı, `kind` kitaptan: `Mimari`→`mimari`, `ADR`→`adr`, aksi `belge`). Markdown yoksa HTML küçük bir dönüştürücüyle markdown'a çevrilir. Her şey §6 süzmesinden geçer.
- Yorumlar: soru sayfası yorumları `comment` (kayıt tipi `question`), belge yorumları `document_comment`; yazar `bookstack:<ad>` etiketlenir, kimlik `import_ref` ile tekrarlanmaz.
- **İdempotens:** `import_map` ile her kaynak nesne tek kayıt. İkinci çalıştırma: aynı içerik → sıfır yazma; içerik değişmiş belge → §7 mantığıyla (CEO düzeltmesi ezilmez); soru için TabTab'da zaten cevaplanmış/değişmiş durum asla geri alınmaz, yalnız eksik yorumlar eklenir. Raporda `created/updated/unchanged/conflict/skipped` sayıları.
- Tüm yazmalar tek işlemde (raf başına), denetim satırı raf başına özet (`importBookStack`).

## 9. MCP

Tüm gövde/başlık/yorum `untrusted` altında. Yazma araçları `write:docs` ister, günlük 30/dk sınırı geçerli. `propose_*` yalnız `proposal` üretir; CEO kabulü olmadan belge/diyagram değişmez. Aracın adında CEO eylemi sözcüğü (`accept`, `reject`, `approve`, `sign`…) yoktur; B1 `tools/list` anlık görüntüsü bilerek güncellenir.

## 10. Kabul ölçütleri (taze çıktı ile)

| KA | Ölçüt | Test |
|---|---|---|
| KA-B3-1 | Belge sürümleri değişmez; yeni sürümde fark doğru; ETag/If-Match çalışır. | `apps/server/test/b3/documents.test.ts` |
| KA-B3-2 | Ajan var olan belgeyi doğrudan yazamaz (403), öneri açar; CEO kabul edince sürüm doğar; müşteri görünümü belge/arama sonucu görmez. | `b3/documents.test.ts`, `b3/search.test.ts` |
| KA-B3-3 | **Kabul 4:** repo senkronu iki kez → kopya ve yeni sürüm yok; CEO düzeltmesi sonrası repo değişirse `conflict` + öneri, ezme yok; aynı sha tekrar → öneri çoğalmaz. | `apps/server/test/b3/sync.test.ts` |
| KA-B3-4 | **Kabul 5:** BookStack dump'ı raf/kitap/sayfa/yorumla aktarılır; açık soru açık, cevaplı soru cevaplı; iki kez çalıştırma kopya üretmez; CEO düzeltmesi ezilmez. | `apps/server/test/b3/bookstack.test.ts` |
| KA-B3-5 | Yasak tür (`.exe`, HTML, zip, uzantı-içerik uyuşmazlığı) `422`; aşırı büyük dosya `422`; logo yüklenir ve `GET /files/{sha}` doğru başlıklarla döner; SVG süzülür. | `apps/server/test/b3/files.test.ts` |
| KA-B3-6 | XSS vektörleri (script, `onerror`, `javascript:`/`data:` bağlantı, kodlanmış şema, SVG `onload`, TipTap `href`) süzülür. | `apps/server/test/b3/sanitize.test.ts` |
| KA-B3-7 | Arama: Türkçe aksan duyarsız, önek, FTS operatör enjeksiyonu güvenli; ajan proje kapsamı ve müşteri görünümü süzgeci. | `apps/server/test/b3/search.test.ts` |
| KA-B3-8 | MCP araçları listede, öneri kabulsüz uygulanmaz, `untrusted` tutarlı. | `apps/server/test/mcp/docs-tools.test.ts` |
| KA-B3-9 | Migration 0200/0201 temiz DB'de ve B1 verili DB'de uygulanır; tetikleyici sayısı beklenenle eşit; mevcut kayıtlar FTS'e doldurulur. | apps/server/test/b3/migration.test.ts (+ cli.test.ts) |
| KA-B3-10 | E2E: logo yükle, yasak dosya 422, belge sürüm farkı, müşteri görünümlü arama. | `e2e/tests/b3-docs-files-search.spec.ts` (+ web: `repo/http-b3.test.ts`, `features/b3/b3-http.test.tsx`) |

## 11. Riskler

- R-1 `sanitize-html` markdown'ı bilmez; markdown bağlantı sözdizimi ayrı bir ayrıştırıcıyla (regex) süzülür. Kaçak riski: test vektör tablosu ve istemci tarafı ikinci süzme ile azaltılır; **kabul edilen artık risk:** markdown dilinin tüm köşe sözdizimleri (ör. çok satırlı ref tanımları) tam kapsanmayabilir; istemci `rehype-sanitize` son kapıdır.
- R-2 SVG süzme izin listesi dar tutulur (görsel kayıp: gradient dışı gelişmiş SVG özellikleri düşer). Rasterleştirme ertelendi.
- R-0 Arama dizini Türkçe `ı`/`İ`'yi `i`/`I`'ya katlar (sorgu ve dizin aynı biçime iner); bu yüzden arama parçası (snippet) katlanmış metinden gelir ("kullanici"). Görünür sonuç başlığı özgün metindir. Kabul edilen küçük görünüm kaybı.
- R-3 FTS5 tetikleyicileri yazma başına küçük ek maliyet; B1 5 bin kayıt tohumu bütçesi `perf.test.ts` ile korunur.
- R-4 BookStack kullanıcı kimliği yoktur; "CEO yorumu" `--ceo` adıyla eşlenir, yanlış verilirse son yorum cevap sayılır (raporda belirtilir).
- R-5 Parçalı numaralandırma: soru anahtarı `S-n` BookStack'te proje başına, TabTab'da `<KOD>-S<n>`; aktarım numarayı korur (`SR-S14`) ve sayaç en büyük değerin üstüne çekilir; çakışırsa yeni numara verilir ve `import_map` eşler.
- R-7 Caddy gövde sınırı: genel 1 MB, yükleme uçları (`/files`, `/projects/*/logo`) 11 MB (`deploy/Caddyfile`); Caddy bu ortamda çalıştırılıp doğrulanmadı (yerel `caddy` yok), `./stack` ile ilk kurulumda `caddy validate` gerekir.
- R-6 `GET /files/{sha}` içerik adresli: aynı bayt başka projede de yüklenmiş olabilir; erişim `file` satırı kapsamındadır, bayt paylaşımı sızıntı değildir.
