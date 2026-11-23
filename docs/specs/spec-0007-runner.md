# spec-0007: TabTab Runner

**Durum:** Uygulandı — CEO isteği sohbette, 2026-11-18

**Öncelik (CEO):** token en değerli kaynaktır; her şey ölçülür.

## 1. Amaç

Ajanlar sürekli açık oturumlarda boşta beklemesin. `apps/runner` (Node 24, TS) macOS `tabtab-agent` kullanıcısı olarak çalışır, sunucuyu long-poll ile dinler ve yalnız **eyleme dönüşebilir** bir olay geldiğinde `claude -p` ile kısa bir çalışma başlatır. Her çalışmanın token kullanımı sunucuya yazılır; Ajanlar sayfasında ölçülür ve bir haftalık elle temel ölçümle karşılaştırılır.

## 2. Güvenlik sınırı

- Runner yalnız **ajan token'ının** izin verdiğini yapar. İmza, onay, cevap, karar CEO eylemidir; runner'da CEO yolu yoktur ve ajan matrisinde (`ACTIONS`) bu eylemler zaten ajana kapalıdır.
- Token **dosyadan** okunur (`TABTAB_TOKEN_FILE`, izin 0600 değilse başlamaz). Ortam değişkenine konmaz, günlüğe yazılmaz (günlük bilinen token'ı siler), `claude` argv'sinde görünmez. `claude`'a, 0600 izinli ve çalışma bitince silinen geçici bir `--mcp-config` dosyası ile verilir.
- Olay metinleri ve önceki özet `untrusted` veridir: istemde çitli (`<untrusted-events>`, `<summary>`) verilir, kapanış etiketi taklitleri etkisizleştirilir.
- Duraklatılmış/iptal token'da sunucu 401 döner; runner boşta bekler (token duraklatma saygı görür).
- Kill switch sunucudadır: `runner_setting.enabled`, **varsayılan KAPALI**. Değişim CEO eylemidir ve denetlenir (`setRunnerSettings`).

## 3. Uyandırma kaynağı: `GET /api/v1/agent/inbox?wait=60&cursor=`

Ajan token'ı gerekir (CEO oturumu 403). Yalnız **o ajana** ait, **izlenen projelerdeki** olaylar döner. İmleç ISO zamandır; olay kimlikleri kararlıdır (`tür:kaynak:zaman`), runner tekilleştirir. Boş yanıtta imleç iki saniye geri sarılır (yazma/damga yarışı payı).

Olaylar mevcut tablolardan türetilir (yeni tetikleyici/olay tablosu yok):

| Olay | Kaynak |
|---|---|
| `question_answered` | ajanın sorusu cevaplandı / karara dönüştü |
| `clarification_requested` | ajanın spec'inde CEO değişiklik istedi ya da ajanın sorusunda CEO netleştirme (karşı soru) istedi; metin = CEO yorumu |
| `issue_assigned` / `issue_available` | atanmış / atamasız, kilitsiz, duraklatılmamış `todo` iş |
| `diagram_mark` | ajanın diyagramına CEO işareti |
| `approval_decided` | ajanın istediği onay (git eylemi dahil) karara bağlandı |
| `comment` | ajanın iş/spec'ine CEO yorumu (netleştirme bekleyen sorudaki yorum `comment` değil, `clarification_requested` olur). Sohbet kaynaklı olay yoktur: sohbet ürün yüzeyinden kaldırıldı (HTTP `/chat` uçları ve tablolar geriye dönük durur, ajan görmez) |

Süzülenler: okuma, ajanın kendi yazdıkları, "Yaptım / Tamam / Teşekkürler / 👍" gibi eyleme dönüşmeyen onay iletileri (`isAck`), kill switch kapalıyken her şey, listede olmayan projeler, ajanın kapsamı dışındaki projeler.

Yanıt ayrıca ayarları, bugünkü token kullanımını ve olayların işlerine ait **oturum eşlemesini** (`sessions`) taşır.

## 4. Debounce ve toplu işleme

Aynı iş kaydının olayları ilk olaydan itibaren `debounceMinutes` (varsayılan 10) toplanır; pencere dolunca **tek** çalışma olur. İmleç yalnız işlenmiş olaylara kadar kalıcılaşır (`state.json`); çökme sonrası bekleyenler yeniden alınır. Hatalı çalışma yeniden denenmez (token yakmayı önler); yeni olay yeni çalışma doğurur.

## 5. Oturum eşlemesi (`runner_session`)

İş kaydı (issue/question/spec/diagram/approval) → Claude oturum kimliği, son kullanım, bağlam büyüklüğü tahmini, özet. Karar (`decideSession`):

- aynı iş **ve** `lastUsedAt` ≤ önbellek TTL (varsayılan 55 dk) **ve** bağlam ≤ eşik (varsayılan 80 000 token) → `claude -p --resume <id>`;
- aksi halde **taze** başlangıç: kayıtlı özet (≤ 800 token) + yeni olaylar. Yeni iş her zaman yeni oturumdur;
- sürdürme başarısız olursa bir kez taze denenir; ikisi de ölçülür.

**Oturum anahtarı soruyu soran konuşmadır.** CEO'nun cevabı, soruyu soran konuşmada (aynı Claude oturumu) işlenir; soru başına yeni bağlam açılmaz. Sunucu olayın `itemKind/itemId` alanını gelen kutusunda anahtara çevirir (`subjectKey` = asıl soru/onay anahtarı):

- **Soru** (`question_answered`, `clarification_requested`, sorudaki `comment`): sorunun `relatedTo` ile verilen üst kaydı (issue/spec/diagram, `question.parent_kind/parent_id`); yoksa soruyu soran çalışmanın anahtarı (`question.origin_session_key`, soru açıldığında ajanın `runner_active` kaydından yazılır: runner `runs/start` ile çalışmayı bildirir, bitişte `recordRun` siler); ikisi de yoksa sorunun kendisi.
- **Onay** (`approval_decided`): `specId` ile bağlıysa o spec; değilse onayın kendisi.
- Karar TTL/bağlam eşiği kuralları aynıdır; taze başlangıçta üst kaydın özeti (`save_work_summary`) kullanılır.
- Debounce çözümlenmiş anahtara göre gruplar: aynı işteki birkaç cevap tek çalışma olur.

Ajan, çalışmasının sonunda MCP `save_work_summary {item, summary}` ile özeti yazar (≤ 3200 karakter ≈ 800 token; yalnız kendi projelerindeki kayıt; denetlenir).

## 6. Triage ve model yönlendirme

İsteğe bağlı ucuz ön kontrol (`triageEnabled`, varsayılan açık, model `haiku`, tek tur, MCP yok): "eylem gerekli mi, hangi model?" Cevap bozuksa güvenli taraf (eyleme geç). Çalışma modeli varsayılan `sonnet`; triage yalnız `haiku/sonnet`'e yönlendirebilir. **Opus yalnız** `architecture`/`security` etiketli işlerde kullanılır (bu işlerde triage atlanır).

## 7. İstem

Asgari: iş anahtarı, olaylar (güvenilmez, çitli), kuralların kısa işaretçisi: önce `get_agent_guide` (kaynak [ajan standardı](../kilavuz/ajan-standardi.md)), sonra `claim_issue`, kira süresinin yarısı dolmadan `renew_claim`, işi `move_issue` / `create_report` ile ilerlet, bitince `release_claim`; CEO adına eylem yok, sonda `save_work_summary`. Sohbet araçları yoktur. Taze başlangıçta ek olarak özet. İstem stdin'den gider.

## 8. Sınırlar

`maxConcurrent` (varsayılan 1), günlük token sınırı (UTC gün; girdi+çıktı+önbellek okuma+yazma; varsayılan 2 000 000; aşılınca runner yeni iş almaz ve CEO'ya `runner_cap` bildirimi gider), sessiz saatler (runner makinesinin yerel saati, gece yarısını aşan aralık dahil), kill switch, proje başına açma listesi. Sınır/sessiz saatte bekleyen olaylar korunur, imleç onaylanmaz.

## 9. Ölçüm

Runner her çalışma için `POST /api/v1/agent/runner-runs` yazar: iş, model, `resumed|fresh|triage`, girdi/çıktı/önbellek okuma/önbellek yazma tokenı (`claude -p --output-format json` `usage`), süre, sonuç (`done|no_action|error|capped|timeout`), oturum kimliği, bağlam tahmini. Sunucu aynı çağrıda oturum eşlemesini günceller.

`GET /api/v1/runner/metrics?days=7` (CEO): iş başına token (triage dahil toplam / tamamlanan benzersiz iş), önbellek isabet oranı (`okuma / (girdi+okuma+yazma)`), resumed/fresh/triage çalışma başı ortalama, günlük kullanım ve sınır, elle temel ölçüm ve karşılaştırma (`tasarruf = 1 - runner/manuel`).

**Manuel temel ölçüm:** `POST /api/v1/runner/baseline` (CEO): gün, etiket, iş sayısı ve token alanları ya da `claude` usage JSON'u (tam çıktı, yalnız `usage` ya da dizi). Bir haftalık elle çalışma bununla kaydedilir.

## 10. Arayüz (Ajanlar, http modu)

Runner kartı: açma/kapama anahtarı, proje başına işaret, debounce/TTL/eşzamanlılık/günlük sınır/sessiz saat/modeller, triage anahtarı; metrikler; manuel ölçüm formu (elle ya da usage JSON) ve karşılaştırma grafiği.

## 11. Uygulama

- Sözleşme: `packages/api-contract/src/runner.ts`, `openapi.json` yeniden üretildi.
- Sunucu: göç `1500_runner.sql` (yalnız yeni tablolar: `runner_setting`, `runner_session`, `runner_run`, `runner_baseline`), `apps/server/src/runner/*`, MCP `save_work_summary`.
- Runner: `apps/runner`; kurulum örneği `deploy/host/tabtab-runner.plist.example` (kurulmaz).
- Testler: runner birim (karar, debounce, sınırlar, sessiz saat, triage), sahte `claude` ikilisiyle bütünleşme, sunucu (ajan başına süzgeç, ölçüm yetkisi, metrikler), web (kart, metrikler), e2e (`zz-runner.spec.ts`).

## 12. Bilinen sınırlar

- Gelen kutusu olayları tablolardan türetilir; `issue_available` için `updated_at` değişimi yeterlidir (aynı işin her güncellemesi yeni olay üretebilir; debounce ve `claim` kilidi bunu sınırlar).
- Bağlam büyüklüğü tahmindir (`(girdi+okuma+yazma)/tur + çıktı`).
- Günlük sınır UTC gününe göredir; sessiz saat runner makinesinin yerel saatine.
