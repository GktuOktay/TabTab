Status: Uygulandı, WP-12 (F-61..F-63, F-99), 2026-11-19

# WP-12 · Zengin soru türleri, soru turu, "cevabınla değiştirdim"

spec-0005'in (netleştirme döngüsü) üzerine eklemedir; eski davranış (tek seçim, `/answer`) aynen sürer.

## 1. Kurallar

- **T-1 Türler.** `kind`: `single` (varsayılan), `multi` (en az/en çok şık: `spec.min/max`), `yesno`, `ranking` (tüm şıklar, CEO sıralar), `number` (`spec.min/max/step/unit`), `date` (`spec.minDate/maxDate`), `text`. `multi` ve `ranking` en az iki şık ister; `yesno`, `number`, `date`, `text` şık almaz.
- **T-2 Veri.** Migration `1700_question_types` yalnız ekler: `question.kind/spec_json/recommended_json/round_id`, `question_option.diagram_id/diagram_nodes`, `question_round`, `question_typed_answer`, `question_draft`, `question_change`. `question.status` CHECK'i ve korunan `question_answer` değişmez: tipli cevapta `question_answer` satırı yine yazılır (sıra `seq`, "bir kez" kuralı), değer `question_typed_answer`da, insan okur özeti `custom`dadır.
- **T-3 Tipli cevap.** `POST /questions/{id}:answer-typed { value, comment? }` (yalnız CEO, If-Match). Değer türe uymalı (tür, şık kimliği, sınır, adım, tarih biçimi); aksi 422. Tek seçim `/answer` yolunda kalır; tipli soru `/answer` ile cevaplanamaz (422). Ajan 403, kapalı soru 409.
- **T-4 Öneri ve Tab.** Ajan `ask_question.recommended` (0 tabanlı şık sırası / `yes` / `number` / `date`) verir; sunucu şık kimliklerine çevirip türe göre doğrular. Hayalet metin `recommendation` ya da değerin özeti. Cevap alanında Tab: tek seçimde önerilen şık, çoklu seçimde önerilen şıklar, sıralamada önerilen sıra, evet/hayır, sayı, tarih (metin türünde öneri yok). Hiçbir zaman otomatik gönderilmez. Pano kuyruğunda Tab ve "Öneriyi seç" yalnız önerisi olan sorularda cevap gönderir; öneri yoksa "için öneri yok" notu düşer.
- **T-5 Sıralama girdisi.** Sürükle-bırak; klavyede öğeye odaklanıp Boşluk ile tut, ↑↓ ile taşı, Boşluk ile bırak (Alt+↑↓ doğrudan taşır); öğe başına yukarı/aşağı düğmesi; canlı bölge taşımayı duyurur.
- **T-6 Diyagramda göster.** Şık `diagram: { diagramId, nodeIds }` taşıyabilir (diyagram aynı projeye ait olmalı). Bağlantı `/mimari?d=<id>&n=<düğümler>`: tuval o düğümler seçili açılır.
- **T-7 Soru turu.** `ask_question.roundId` (+ `roundTitle`) ile birlikte gönderilen sorular tek turdur. `/sorular/tur/{roundId}`: tüm sorular tek akışta, ilerleme çubuğu, "Hazır olanları gönder" (geçerli cevapları sırayla yollar; geçersiz olan gönderimi durdurur), "Taslağı kaydet". Taslak `PUT /questions/{id}/draft` ile sunucuda saklanır (sürümü artırmaz, ajan akışına ve ajan görünümüne girmez), cevapla silinir; yarım tur kaldığı yerden sürer.
- **T-8 Cevabınla değiştirdim.** Ajan, cevaplanmış soru için `report_change_from_answer { id, summary, changes[{type, ref, summary, before?, after?}] }` yazar (REST `POST /questions/{id}/changes`). Soru cevaplanmamışsa 409. CEO sorunun sayfasında cevabın altında görür (bağlı kayıt anahtarı varsa bağlantı), bildirim alır. Ajan cevabı değiştiremez.
- **T-9 MCP.** `get_answers_since`: tipli cevap `answer.value` altında (sıralamada `optionIds` CEO sırasıyla); metin türünün değeri değer olarak değil `untrusted.text` altında döner. `get_question`: `kind`, `roundId`, `spec`, `answer.value`, değişiklik sayısı.

## 2. Testler

- domain: `question-types.test.ts` (tanım, değer doğrulama, cevap/taslak/bildirim kuralları, yetki, hayalet).
- sunucu: `test/mcp/question-types.test.ts` (tur, sınır/öneri reddi, diyagram bağı, tipli cevap ve feed, taslak, değişiklik bildirimi), `tools-list.snapshot.test.ts`.
- web: `typed.test.tsx` (her tür, Tab hayaleti, klavye sıralama, taslak, soru turu, diyagram bağı, değişiklik kaydı, Pano kuyruğu ve Tab triyajı), `http-modules.test.ts`.
- e2e: `zz-wp12-question-types.spec.ts` (ajan 3 tipli soruluk tur gönderir; CEO Tab hayaleti, klavye sıralama, sayı, taslak; ajan tipli cevapları okur ve değişikliği bildirir; diyagramda göster).
