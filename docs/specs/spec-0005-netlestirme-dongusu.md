Status: Uygulandı — CEO isteği sohbette, 2026-11-18

# spec-0005 · Netleştirme döngüsü ve otomatik büyüyen metin alanları

Bu belge spec-0001 §7.2 (K-14) ve §9.2'ye ek bir addendumdur.

## 1. Kurallar

- **N-1 Durum.** Soru durumu `clarification_requested` (açık ile cevaplanmış arasında). DB'de `question.status` `open` kalır, `question.clarification = 1` olur; API durumu türetir (CHECK'e ve korunan tablolara dokunulmaz, migration `0400_clarification`).
- **N-2 İstek.** Yalnız CEO, `POST /questions/{id}:clarify { text }`. Soru açıkken (ya da zaten netleştirmedeyken) olur; denetim `requestClarification`; metin iç yorum olarak diziye girer. CEO'nun bekleyen-soru sayacı düşer (top ajandadır).
- **N-3 Arayüz.** Cevap formunda "Netleştirme istiyorum" seçeneği. Şık seçilmemiş serbest metin ("Hiçbiri" metni ya da yalnız yorum) `?` içeriyorsa otomatik netleştirme sayılır: "Netleştirme isteği olarak gönderilecek" notu ve geçersiz kılma anahtarı görünür. Şık seçiliyse hiç sezilmez.
- **N-4 Ajan akışı.** `get_answers_since` aynı `seq` sayacından netleştirme isteklerini `kind: "clarification"` ile verir (cevaplar `kind: "answer"`); CEO metni `untrusted.comment` altında. `get_context.openQuestions` bekleyen soruyu `status` ile gösterir.
- **N-5 Yanıt.** `reply_to_question` (MCP; REST `:reply`): yalnız ajan, yalnız `clarification_requested` soruya, `idempotencyKey` zorunlu. Yorum ekler (her zaman iç), isteğe bağlı şık listesini ve `recommendation`'ı revize eder, soruyu `open` yapar, CEO'ya `soru` bildirimi gider (rozet, SSE, tarayıcı bildirimi). Ajan soruyu cevaplayamaz ya da kapatamaz (K-14 değişmez).
- **N-6 Kapanış.** CEO, netleştirme sürerken de kesin cevap verebilir; cevap `answered` yapar ve `clarification` sıfırlanır. Geri çekme de netleştirmedeyken geçerlidir.
- **N-7 Müşteri görünümü.** Netleştirme ve ajan yorumları `internal` yazılır; müşteri görünümünde gizlidir.
- **N-8 Metin alanları.** Tüm uzun metin alanları `AutoTextarea` (apps/web/src/ui) ile içeriğe göre uzar: en az 3 satır, üst sınır yok, iç kaydırma çubuğu yok. İstisna: sohbet yazma kutusu `maxHeight=40vh`, aşınca kendi içinde kayar (sayfayı ittirmesin diye). Belge/Mermaid kod editörleri kapsam dışı.

## 2. Kabul ölçütleri

- **KA-N1** `?` içeren şıksız metin netleştirme olarak gider; anahtarla cevaba çevrilebilir.
- **KA-N2** Netleştirme sonrası soru açık, `clarification_requested`, sayaçtan düşer; ajan `kind: "clarification"` görür.
- **KA-N3** `reply_to_question` soruyu yeniden `open` yapar, CEO'ya bildirim ve rozet artışı gelir; aynı `idempotencyKey` tekrar yazmaz.
- **KA-N4** Ajan `:clarify` ya da `/answer` çağıramaz (403); CEO `:reply` çağıramaz; bekleme dışında yanıt 409.
- **KA-N5** Metin alanı içerik büyüdükçe uzar, küçülür; sohbet kutusu 40vh'de durur.

## 3. Testler

- domain: `rules-misc.test.ts` (canRequestClarification, canReplyToQuestion, canAnswer/canWithdraw), `authz.test.ts`.
- sunucu: `test/mcp/clarification.test.ts` (geçişler, yetki, MCP bayrağı ve yanıt, bildirim, idempotency, denetim).
- web: `clarification.test.tsx` (seçenek, otomatik sezgi + geçersiz kılma, konuşma, müşteri görünümü), `AutoTextarea.test.tsx`, `http-modules.test.ts`, `browserNotify.test.tsx`.
- e2e: `mcp-clarification.spec.ts` (uçtan uca döngü).
