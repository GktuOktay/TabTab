Status: Uygulandı — CEO isteği sohbette, 2026-11-20
Lane: 2

# spec-0008 · Taşıma paketi (`.tabtab`): dışa aktarma ve içe aktarma

- Tarih: 2026-11-20 · İstek: CEO, "bir projenin tüm verisini dışa aktarıp başka bir bilgisayarda içe aktarabileyim (tüm örnek de)".
- Bağlam: [spec-0003](spec-0003-b3-belge-diyagram-dosya.md) (dosya deposu), [spec-0006](spec-0006-veri-aktarimi.md) (içe aktarıcı kuralları), [spec-0001](spec-0001-backend-b0-b1.md) §14 (migration, yedek).
- Migration: **3100** (`signature.imported`, `signature.imported_from`; korunan tabloya yalnız varsayılanlı `ADD COLUMN`). Numara aralığı 3100-3199.
- Kullanıcı kılavuzu: [../kilavuz/tasima.md](../kilavuz/tasima.md).

## 1. Amaç ve ilkeler

1. Tek dosyada (zip) bir ya da birden çok projenin, isterse tüm örneğin kayıtları ve dosya baytları başka bir TabTab kurulumuna taşınır.
2. **Gizli bilgi asla girmez** (§3.1). Paket tablo **izin listesiyle** üretilir (`apps/server/src/transfer/registry.ts`): listede olmayan tablo okunmaz, bu yüzden yeni eklenen bir gizli tablo kendiliğinden dışarıda kalır.
3. İçe aktarma önce **salt okunur çözümleme** yapar (kuru çalıştırma); kullanıcı eşlemeyi seçer; uygulama proje başına **tek işlem**dir. Yerelde daha yeni düzenleme asla ezilmez.
4. İmzalar korunur ve işaretlenir; gövde özeti her aktarmada yeniden hesaplanır.
5. Yalnız CEO (ajan 403, müşteri görünümünde 404).

## 2. Paket biçimi

Zip (yalnız `store` ve `deflate`, zip64 yok; en çok 4 GiB). Girdi adları izin listesine uymalıdır; aksi pakette `unexpected_entry` ile reddedilir:

```
manifest.json
records/<tablo>.jsonl        tablo başına bir satır = bir kayıt (JSON); blob sütunlar {"$b64": "…"}
audit/events.jsonl           denetim alt kümesi (yalnız okunur köken; içe aktarılmaz)
files/<sha256>               dosya baytları (aynı içerik tek kez)
```

`manifest.json`: `format: "tabtab-bundle"`, `formatVersion`, `appVersion`, `schemaLevel` (son migration numarası) ve `schemaTag`, `createdAt`, `sourceInstanceId` (`system_flag.instance_id`, ilk kullanımda üretilir), `scope` (`projects`|`all`), `projects[{id,code,title}]`, `counts{tablo: n}`, `files{count,bytes,missing[]}`, `audit{events}`, `entries{yol: {sha256,size}}`. Manifest girdi özetlerini taşır; `manifest.json`'un kendi özeti içe aktarma denetim satırına yazılır (`manifestHash`).

### 2.1 Şifreleme

İsteğe bağlı ve **varsayılan açık** (arayüz ve CLI şifresizi yalnız bilerek seçtirir; API `passphrase` ya da `unencrypted: true` ister). `age-encryption` bağımlılığı eklenmedi; belgelenmiş Node `crypto` zarfı: `TABTABENC1\n` | log2N, r, p | tuz(16) | nonce öneki(8) | { uzunluk(4) | AES-256-GCM(64 KiB parça + 16 bayt etiket) }…; anahtar `scrypt(N=2^15, r=8, p=1)`; nonce = önek | sayaç, AAD = başlık | son-parça bayrağı (kesilme tespiti). Yanlış parola ilk parçada `wrong_passphrase`.

## 3. Kapsam

### 3.1 Dışarıda kalanlar

`ceo_user`, `session`, `agent*`, `webauthn_credential` (yalnız imzaların açık anahtarı imza satırıyla gider), `webauthn_challenge`, `enroll_code`, `password_reset_code`, `git_connection` (webhook gizlisi), `notification`, `notify_*`, `idempotency_key`, `job_run`, `runner_*`, `update_run`, `system_flag`, `setup_state`, `approval_policy`, `agent_work_setting`, `issue_claim`, `capture`, `event_log`, `import_map`, `proposal`, arama tabloları, `audit_anchor`, `penpot_meta`, git önbellekleri; bekleyen onaylar ve `approval.assertion_json`; haftalık özet raporları; genel/DM sohbet kanalları. Canary testi (`transfer-secrets.test.ts`) bunu doğrular.

### 3.2 Girenler

Proje, durum, etiket, faz, iş paketi, amaç, ister, risk, teslim, cycle, modül, sayaçlar, bağlantılar, tur kayıtları, sözlük, plan kalemleri, Penpot bağları, sorular (+seçenek, cevap, değişiklik, taslak, tipli cevap, netleştirme), kararlar (+seçenek), spec (+sürüm, kapı, bulgu, kapı sonucu), **imzalar**, işler (+etiket, modül, ilişki, etkinlik, teslim bağı), **karara bağlanmış** onaylar, beklentiler, raporlar, belgeler (+sürüm, bağ, yorum), diyagramlar (+sürüm, iğne, iğne mesajı, işaret), yorumlar, proje/kayıt sohbet kanalları ve mesajları, dosya satırları ve baytları, kayıt bağları, kayıtlı görünümler (yalnız `all`). Sahiplik (hangi proje): doğrudan `project_id`, ebeveyn zinciri ya da çok biçimli kayıt kimliği.

## 4. API

Hepsi `C()` eylemleri (`exportBundle`, `importBundle`, `analyzeImport`, `readTransfer`).

| Uç | Davranış |
|---|---|
| `POST /exports` `{projects: [kimlik/kod…] \| "all", passphrase?, unencrypted?}` | 202, arka plan işi |
| `GET /exports/{id}`, `/exports/{id}/events` (SSE: `progress`, `done`, `failed`) | iş durumu |
| `GET /exports/{id}/download?t=` | tek kullanımlık (jeton), 1 saat; akış bitince dosya silinir |
| `POST /imports` (multipart `file`, `passphrase?`) | akarak diske, boyut sınırı `TABTAB_IMPORT_MAX_BYTES` (2 GiB); doğrular, çözümler, oturum + rapor döner (201) |
| `POST /imports/{id}/apply` `{mappings, dryRun?, confirmMerge?}` | 202 iş; SSE `/imports/{id}/events`, durum `/imports/{id}/job` |
| `GET /imports/{id}`, `DELETE /imports/{id}` | rapor, çöpe at |

Geçici dosyalar `TABTAB_TRANSFER_DIR` (varsayılan `<DATA_DIR>/transfer`) altındadır, 1 saatte silinir; açılışta eski dosyalar süpürülür. Tek seferde tek uygulama (`409 busy`). Fastify `requestTimeout` (30 sn) yükleme süresini sınırlar; büyük paketler için CLI.

### 4.1 CLI

`cli.js export (--project KOD… | --all) --out dosya (--passphrase-file f | --no-encrypt)`; `cli.js import <dosya> [--passphrase-file f] [--dry-run] [--map "KOD=merge|new:YENI|skip"] [--confirm-merge]`. Principal CEO, `via=cli`.

## 5. İçe aktarma

1. **Aç:** şifreliyse çöz (geçici düz dosya), manifesti oku. `formatVersion` büyükse `newer_format`; `schemaLevel` yerelden büyükse `newer_schema` ("önce bu kurulumu güncelleyin"). Eski paketlerde `upgradeRow` zinciri (`SCHEMA_UPGRADERS`) satırları yükseltir; pakette olmayan sütun yerel varsayılanına düşer, bilinmeyen sütun atılır.
2. **Doğrula:** her girdinin adı izin listesinde, manifestte var, `sha256` eşit (uyuşmazlık `sha_mismatch`); fazladan/eksik girdi reddedilir; zip bombası ve CRC denetimi okuyucudadır. Spec sürümünün gövde özeti gövdeden yeniden hesaplanır.
3. **Çözümle (kuru çalıştırma):** proje başına sayılar, çakışmalar (aynı kod, aynı kimlikli proje, var olan ULID'ler, başka projede kullanılan kimlik), seçilebilir eylemler ve öneri, `new` için boş kod önerisi.
4. **Eşleme:** `merge` (kimlikler ve anahtarlar korunur), `new` (yeni ULID'ler + yeni kod: tam sütun eşleşmesi ve JSON sütunlarında ULID taraması; `KOD-…` anahtarları yeni önekle; gövde metinleri ve sürümlü gövdeler değişmez), `skip`. Proje yoksa `merge` "olduğu gibi ekle"dir. Var olan projeyle `merge` paket başka kurulumdan geliyorsa `confirmMerge` ister (`409 merge_confirmation_required`). Proje dışı kayıtlar (dosyalar, sözlük, görünümler) ayrı bir grup (`$instance`).
5. **Uygula:** önce dosya baytları (geçici dosya + özet + tür/boyut/SVG doğrulaması + rename), sonra proje başına `BEGIN IMMEDIATE`, ertelenmiş yabancı anahtar; hata ya da `COMMIT` başarısızlığında geri al ve bu çalıştırmada yeni yazılan baytları sil. Kuru çalıştırma aynı kodu işlem içinde uygular ve `ROLLBACK` eder (sayılar gerçekle aynı). Ekleme sırası: spec ve imzalar `issue`'dan önce (F-1 tetikleyicisi), bağlar sonda. Otomatik artan (`chat_message.seq`, `question_clarification.seq`) yeniden verilir; `question_answer.seq` global benzersiz olduğundan `MAX+1`'den.
6. **Birleştirme kuralları:** yeni kimlik → ekle; var ve aynı → say; var ve farklı → kök kayıtta `updated_at` pakette daha yeniyse güncelle (`version` +1), değilse yerel korunur (`keptLocal`); ekleme-yalnız (sürüm, etkinlik, cevap) tablolarına dokunulmaz. Sürümlü gövdede aynı `n` farklı `body_hash` → çakışma: o kaydın tamamı yerel kalır, rapora yazılır. Bir kimlik başka projeye aitse `id_collision`. Sayaçlar iki tarafın büyüğü.
7. **İmzalar:** `signature.imported = 1`, `imported_from = {instanceId, specId (özgün), signatureId, at, bundleHash}`; özgün imza zamanı ve gövde özeti korunur. Daha önce içe aktarılmış imzanın özgün zinciri korunur. Doğrulayıcı (`webauthnSignatureValid`, `sessionSignatureValid`) kanıtı **özgün spec kimliğiyle** yeniden hesaplar. İmzayı doğrulayan passkey için yalnız açık anahtar, iptalli bir `webauthn_credential` satırı olarak eklenir (etkin passkey sayımına girmez). `signature_current_only` tetikleyicisi için geçmiş sürüm imzalarında güncel sürüm işlem içinde geçici çekilir. Aynı (spec, sürüm) için etkin yerel imza varsa paketteki eklenmez.
8. **Denetim:** her uygulanan grup için `importBundle` (`manifestHash`, kaynak kurulum/sürüm, kaynak proje, kip, sayılar, kaynak denetim özeti); dışa aktarmada `exportBundle`.

## 6. Arayüz

Ayarlar > Taşıma: "Dışa aktar" (proje seçimi, parola + tekrar, şifresiz onay kutusu, SSE ilerleme çubuğu, tek kullanımlık indirme) ve "İçe aktar" (yükle, çözümleme tablosu, eylem seçimi, yeni kod, birleştirme onayı, kuru çalıştır, uygula, sonuç tablosu). Proje sayfasında "Projeyi dışa aktar". Yardım > Taşıma ve SSS bağlantısı.

## 7. Testler

`apps/server/test/transfer/*`: gidiş-dönüş (tüm kayıt türleri + dosya; yeni veritabanında derin eşitlik), `new` kipinde yeniden eşleme (anahtar benzersizliği, imza doğrulaması), kuru çalıştırma çakışmaları, birleştirmede yerelin korunması, gizli sızıntı canary'si, şifreleme (yanlış parola, kesilme), kurcalanmış girdi, daha yeni şema, büyük dosya akışı, HTTP uçları ve yetki. e2e: arayüzden dışa aktarma → ikinci sunucuda içe aktarma.
