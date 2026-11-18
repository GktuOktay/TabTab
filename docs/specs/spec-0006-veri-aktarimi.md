Status: Uygulandı — CEO isteği sohbette, 2026-11-18
Lane: 2

# spec-0006 · Veri aktarımı (Plane içe aktarıcı, BookStack genişletme, doğrulama)

- Tarih: 2026-11-18 · İş paketleri: WP-1 (Plane), WP-2 (BookStack) · Kaynak: [isterler-kapsama-2026-11-18.md](../denetim/isterler-kapsama-2026-11-18.md) §4 ve §5
- Bağlam: [spec-0003](spec-0003-b3-belge-diyagram-dosya.md) (S-8 BookStack aktarımı, dosya deposu, belge sürümleri).
- Numara notu: bu depoda `spec-0006` boştur; paralel bir depoda aynı numara başka belgeye verilmiş olabilir, birleştirmede yeniden numaralanır.
- Migration: **yok.** `import_map` (0200) yeniden kullanılır; her kaynak `source = '<kaynak>:<tür>'`, `source_id` ile tek kayıttır.

## 1. Amaç

BookStack ve Plane'in kapatılabilmesi için içeriğin TabTab'a kayıpsız, tekrarlanabilir ve doğrulanabilir taşınması. Hepsi yalnız host konsolundan (`docker exec`, `./cli`); HTTP yolu yoktur. Principal `system` (`import-bookstack`, `import-plane`), denetim `via=cli`.

Denetim notu: `audit_event.via` sütunu CHECK ile `rest|mcp|job|cli` ile sınırlıdır; yeni değer tablo yeniden kurulumu (zincirli, tetikleyicili) gerektirir. Bu yüzden aktarım satırları `via=cli` yazar ve `payload: { via: 'import', source: 'plane' | 'bookstack' }` taşır (`action = importPlane | importBookStack`).

## 2. Ortak kurallar

1. **İdempotent:** ikinci çalıştırma aynı içerikte sıfır yazma (tablo sayıları ve denetim satırı sayısı değişmez).
2. **CEO düzeltmesi ezilmez:** kaynakta değişen kayıt, TabTab'ta CEO tarafından düzeltilmişse uygulanmaz (uyarı ve `conflict` sayacı); belgede çakışma önerisi açılır (mevcut davranış).
3. **Kuru çalıştırma (`--dry-run`):** veritabanı `VACUUM INTO` ile, dosya deposu kopyayla geçici dizinde çalışır; gerçek veri ve dosya deposu değişmez; sayılar ve kayıt başına fark satırları (`yeni iş: SRI-51 …`, ilk 100) basılır, çıkış kodu 0.
4. **Ağ:** `--fetch` yalnız verilen taban adrese gider; kimlik bilgisi dosyadan/ortamdan okunur, çıktıya yazılmaz. Testler yalnız sahte `fetch` kullanır.
5. **Zaman damgaları ve yazar:** kaynakta varsa korunur; yazar `plane:<ad>` / `bookstack:<ad>`, aktarıcının kendi notları `system:import-plane` / `system:import-bookstack`.

## 3. WP-1 · Plane (`import-plane`)

Kullanım:

```
./cli import-plane <dump.json> [--map "SRI=KOD"]… [--member "Ad|e-posta|kimlik=ceo|ajan-kimliği"]… [--default-assignee ceo] [--dry-run]
./cli import-plane --fetch --url <taban> --workspace <slug> --token-file <dosya> [--out dump.json] [--dry-run]
```

`--fetch`: Plane REST API v1 (`/api/v1/workspaces/<slug>/…`, `X-API-Key`); imleçli sayfalama (`per_page`, `next_cursor`); üyeler, projeler, durumlar, etiketler, cycle (+ `cycle-issues`), modüller (+ `module-issues`), işler, iş başına yorum, ilişki ve ek üst verisi. Alt işler `parent` alanından gelir. Bir alt kaynak okunamazsa uyarıyla devam edilir. `--out` aynı dump'ı dosyaya da yazar (0600).

### 3.1 Eşleme (§5.2)

| Plane | TabTab | Not |
|---|---|---|
| Proje `identifier` | `project.code` | 2-5 harf A-Z olmalı; değilse `--map` verilmedikçe proje atlanır (uyarı). Önce `--map`, önceki aktarım, kod/başlık eşleşmesi; yoksa yeni proje (durum/etiket iskelesiyle). |
| Durum grubu + ad | `issue.status` / `state_id` | `backlog→backlog`, `unstarted→todo`, `started→doing` (ad "review/inceleme/kontrol" → `review`; "block/engel/bekle" → `blocked`), `completed→done`, `cancelled→canceled`. |
| Etiket | `label` | Aynı adlı etiket yeniden kullanılır. Üyelik yalnız eklenir (TabTab'ta çıkarılan geri gelmez). |
| İş `sequence_id` | `issue.key` = `KOD-<sıra>`, `sequence` | Numara korunur; `project_counter(issue)` en büyük sıra + 1'e çekilir. Aynı anahtarlı, Plane'den gelmemiş iş varsa atlanır (uyarı). |
| `name`, `description_html`, `priority`, `start_date`, `target_date`, `estimate_point`, `created_at`, `updated_at` | `title`, `body` (HTML→markdown, süzülür), `priority`, `start_date`, `due`, `estimate`, zaman damgaları | Oluşturan `plane:<ad>`; `issue_activity` `created`. |
| `parent` | `parent_id` | Üst iş aktarımda yoksa uyarı. |
| İlişkiler (`blocking`, `blocked_by`, `relates_to`, `duplicate`) | `issue_relation` | İki yönlü satır (TabTab'ın `addRelation` kuralı); iki taraf bildirse de tek çift. |
| Yorum | `comment` (+ `issue_activity` `comment`) | Yazar `plane:<ad>`, zaman korunur; Plane yorum kimliği ile tekrar eklenmez. |
| Cycle | `cycle` (`KOD-C<n>`) + `issue.cycle_id` | Durum tarihten türetilir (bitti/aktif/planlı). |
| Modül | `module` (`KOD-M<n>`) + `issue_module` | Durum: `in-progress→active`, `paused/cancelled→paused`, `completed→done`; `lead` atanan kuralıyla eşlenir. |
| Ek (attachment) | not yorumu | **Yalnız üst veri** ("Plane ekleri (yalnız üst veri, dosya içeriği aktarılmadı): ad (bayt)"); dosya içeriği indirilmez. |
| Pages, intake, görünümler, epikler, sürümler, bağlantılar, faaliyet | — | Kapsam dışı (§6). |

### 3.2 Çoklu atanan kararı

TabTab işte tek `assignee` vardır. Karar: **ilk Plane atananı TabTab atananı olur; kalanlar** iş üzerinde **"Plane ek atananlar: Ad1, Ad2"** metniyle (yazar `system:import-plane`) bir içe aktarma notu yorumu olarak kaydedilir. Plane üyesi → TabTab atananı `--member` ile (ad, e-posta ya da kimlik anahtarı; değer `ceo` ya da ajan kimliği); eşlenmeyen üye `--default-assignee` (varsayılan `ceo`) olur. Aynı not metni bir kez yazılır; atananlar sonradan değişirse yeni metin yeni not olur.

### 3.3 Kaynak özeti ve CEO düzeltmesi

`import_map.content_hash` = `<kaynak özeti>:<satır özeti>`. Kaynak özeti Plane'deki eşlenmiş alanların; satır özeti aktarım anında TabTab satırının (başlık, gövde, durum, öncelik, atanan, tarihler, tahmin) özetidir. Yeniden çalıştırmada:

- kaynak özeti aynı → değişiklik yok;
- kaynak değişmiş, TabTab satırı hâlâ aktarım anındaki → güncellenir (`version+1`, `issue_activity` `updated`);
- kaynak değişmiş, TabTab satırı değişmiş (CEO düzeltmesi) → **uygulanmaz**, `conflict` sayılır ve uyarı verilir.

## 4. WP-2 · BookStack genişletme (`import-bookstack`)

Mevcut davranış aynen kalır: raf→proje (`--map`), kitap→belge grubu, `S-n`→soru (Cevaplananlar kitabında cevaplı, cevap CEO'nun son yorumundan), `B-n`→beklenen ("yaptım" yorumuyla kapanır), dizin sayfaları atlanır, yorumlar, idempotens. Eklenenler:

| BookStack içeriği | TabTab |
|---|---|
| "Spec'ler" kitabı (ya da `tur=spec`) | `spec` (taslak, lane 2, sürüm 1). Başlıktaki `spec-NNNN ·` öneki varsa anahtar o numarayı korur (doluysa genel sayaçtan). Kaynak değişirse spec **değiştirilmez** (sürümler/imzalar değişmez) → `conflict` + uyarı. |
| "Kararlar"/"ADR" kitabı (`tur=karar\|adr`) | `decision` (`KOD-D<n>`, `ADR-4 ·`/`D-4 ·` öneki numarayı korur). Gövde `context`; `Durum: Kabul` ya da meta `kabul` → `accepted`, değilse `proposed`. |
| "İsterler" (`requirement`), "Raporlar" (`report`) | **TODO(WP-3):** kayıt tabloları yok; şimdilik belge olarak aktarılır ve raporda `deferred` sayılır. WP-3 sonrası eşleme eklenecek. |
| `<!-- masa: durum;faz;tür -->` | Konumsal ya da `durum=…; faz=…; tur=…`. `faz` (örn. `F1`) varsa spec/karar/soru/beklenene faz bağlanır (yoksa uyarı). `tur` kitap kuralını geçer. `durum=eskidi` → belge **arşivlenir** (`archived_at`); `kabul` → karar kabul; `yapıldı` → beklenen kapalı. Meta gövdeden ayıklanır. |
| Etiketler | TabTab'ta belge etiket alanı yok: gövde sonuna `Etiketler: #ad #ad=değer` satırı eklenir (arama bulur). |
| Görseller, ekler | Dump'ta `images[]` (`url`, `data_base64`) ve `attachments[]` (`data_base64` ya da `link`). Dosya deposuna (`file`, proje kapsamlı, `internal`; aynı tür/boyut denetimi) alınır; gövdedeki görsel adresi `/api/v1/files/<sha>` ile değiştirilir; dosya ekleri "Ekler" bölümünde listelenir. Reddedilen dosya (ör. çalıştırılabilir) uyarıyla atlanır. `import_map` (`bookstack:image\|attachment`) ile tekrar yüklenmez. |
| Sayfa revizyonları | Dump'ta `revisions[]` (eskiden yeniye) varsa belge ilk oluşurken **belge sürümü** olarak yazılır (zaman ve yazar korunur, ardışık aynı gövde tekilleşir; son sürüm sayfanın güncel hâli). Mevcut belgeye geçmiş eklenmez. BookStack REST API'sinde revizyon uç noktası yoktur; `--fetch` revizyon üretmez, revizyonlar DB dışa aktarımından dump'a eklenir. |
| Yorumlar | Spec/karar/soru yorumu `comment`, belge yorumu `document_comment`. **`İMZALIYORUM` yazan yorum düz yorumdur; hiçbir koşulda `signature` oluşmaz.** Meta `imzalı` ise spec'e "imza taşınmadı, yeniden imzalanmalı" notu eklenir. |
| `--fetch` | Sayfa ayrıntısından etiketler; gövdede geçen `/uploads/images/…` görselleri indirilir; `attachments` uç noktasından ekler (404 → eksiz devam). |
| `--dry-run` | §2.3. Rapor: belge/soru/beklenen/spec/karar/dosya/yorum/revizyon/etiket/arşiv sayıları + fark satırları. |

## 5. `import-verify`

```
./cli import-verify --source bookstack|plane <dump.json>
```

Salt okunur; dump ile TabTab'ı sayı **ve kimlik** düzeyinde karşılaştırır. Her kontrol satırı `OK`/`FARK` (beklenen, TabTab). Çıkış kodu: tümü eşit **ve** kimlik uyuşmazlığı yok → 0; aksi 1; kullanım hatası 2.

- BookStack: raf, soru, beklenen, spec, karar, belge, yorum sayıları; her sayfa için kaydın varlığı; Cevaplananlar'daki sorunun TabTab'ta açık kalması uyuşmazlıktır. Bilgi satırı: açık soru sayıları.
- Plane: proje, iş (anahtar `KOD-<sıra>` doğrulanır), yorum, cycle, modül, cycle/modül üyeliği, ilişki sayıları ve durum dağılımı; eksik iş/cycle/modül/ilişki kimlikle listelenir.

Doğrulama aktarımdan **hemen sonra**, paralel kullanımdan önce çalıştırılır; sonradan TabTab'ta yapılan düzeltmeler (durum, cycle/modül değişimi) fark olarak görünebilir.

## 6. Kapsam dışı

Plane pages/intake/görünümler/epikler/sürümler/bağlantılar/faaliyet akışı ve dosya içerikleri; BookStack raf kapağı (proje logosu) ve dot→PNG diyagram dönüşümü; geçmiş imzaların taşınması (imza TabTab'ta yeniden atılır); `requirement`/`report` kayıt eşlemesi (WP-3); Plane çoklu atananının yapısal alanı (not yorumu ile yetinilir).

## 7. Çalıştırma kılavuzu (runbook)

Önkoşul: WP-3 hedef kayıt türleri yerinde (yoksa İsterler/Raporlar belge olarak gelir). BookStack ve Plane **salt okunur** bırakılır.

1. **Yedek:** `./stack tabtab backup`; çıktı dosyasının konumunu ve boyutunu not et. Dump dosyaları (`dump.json`) 0600 saklanır, işten sonra silinir.
2. **Dump:** `./cli import-bookstack --fetch --url <BookStack> --out bs.json` (`BOOKSTACK_TOKEN_ID/SECRET` ortamdan) ve `./cli import-plane --fetch --url <Plane> --workspace <slug> --token-file plane.token --out plane.json --dry-run`. (Dump zaten elde ise bu adım atlanır.)
3. **Kuru çalıştırma:** `./cli import-bookstack bs.json --map "Raf=KOD" --ceo "Ad" --dry-run` ve `./cli import-plane plane.json --map "SRI=KOD" --member "Ad=ceo" --dry-run`. Sayıları, uyarıları (atlanan proje, reddedilen dosya, çakışmalar) ve fark satırlarını **CEO okur**; üye/proje eşlemeleri düzeltilir.
4. **Aktarım:** aynı komutlar `--dry-run` olmadan. Hemen ardından **ikinci çalıştırma**: tüm sayılar `created: 0` olmalı (idempotens kanıtı).
5. **Sayı doğrulama:** `./cli import-verify --source bookstack bs.json` ve `--source plane plane.json`; çıkış 0 olmalı. Açık soru, açık beklenen, iş sayıları, durum dağılımı, cycle/modül üyelikleri, yorum sayıları eşit. Örnek sayfalar ve işler arayüzde gözle kontrol edilir (görseller, ekler, revizyonlar, `[[bağ]]`/mermaid blokları).
6. **Paralel kullanım (bir hafta):** BookStack/Plane salt okunur; ekip TabTab'ı kullanır. Eski sistemde yeni içerik girilirse dump + aktarım yeniden çalıştırılır (CEO düzeltmeleri ezilmez, çakışmalar uyarı olarak çıkar).
7. **Kapatma:** P0 iş paketleri tamam + aktarım raporu CEO onaylı + paralel hafta sorunsuz → son bir yedek ve son `import-verify`; BookStack ve Plane kapatılır (ya da arşiv olarak salt okunur kalır). Geri dönüş: adım 1'in yedeği `./stack tabtab restore`.

## 8. Test

`test/b3/plane.test.ts`, `bookstack-ext.test.ts`, `cli-import.test.ts` (sentetik, gerçekçi dump'lar; `fixtures/plane-dump.ts`): eşleme, idempotens (tablo sayıları değişmez), CEO düzeltmesi ezilmez, sayaç, imza oluşmaz, revizyon/dosya/etiket, kuru çalıştırma sıfır yazma, `import-verify` çıkış kodları, `--fetch` yalnız sahte `fetch` ile. **Gerçek BookStack/Plane verisi ile deneme bu spec kapsamında yapılmadı**; runbook adım 3 bunun ilk gerçek denemesidir.
