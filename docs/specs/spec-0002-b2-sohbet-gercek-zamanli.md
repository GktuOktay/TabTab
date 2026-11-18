Status: İmzalandı — CEO ön onayı, 2026-11-18 (sohbette "hepsini imzaladığımı varsay"), sürüm R1
Lane: 2

# spec-0002 · Backend B2 (sohbet + gerçek zamanlı + zamanlanmış ajan işleri)

- Tarih: 2026-11-18 · Yazar: backend-engineer · İmzacı: CEO
- Bağlam: [backend-mimarisi.md](../mimari/backend-mimarisi.md) (§11 B2 satırı), [spec-0001](spec-0001-backend-b0-b1.md) (biçim, kural numaraları K-n, hata kodları §20.6, görünürlük §20.7, MCP §9), [ADR-0006](../mimari/ADR-0006-gercek-zamanli-kanal.md), [musteri-isterleri.md](../musteri-isterleri.md) §3.7 (F-33..F-39), F-41, F-84, F-119
- Numaralama: kabul ölçütleri spec-0001'in devamıdır (KA-36..); görevler bu belgede T-1.. ile başlar; kural numaraları K-40.. (spec-0001'deki K-33'ten sonra).
- Bu belge spec-0001 §2.2'de B2'ye ertelenen kalemleri kapsar. spec-0001 ile çelişmez; yalnız ekler. Migration numaraları 0100–0199 aralığındadır (paralel fazlar 0200+/0300+ kullanır).

## 1. Amaç

CEO ile ajanlar arasında kalıcı sohbet (proje kanalı + CEO↔ajan DM), tarayıcıya anlık olay akışı (SSE), CEO'nun tanımladığı zamanlanmış ajan işleri ve ajanların bunları MCP ile kullanması. Başarı tanımı (§11 B2 çıkış ölçütü): ajan MCP ile soru açar, CEO rozeti 2 sn içinde SSE ile artar (yoklamasız), CEO cevaplar, ajan `get_answers_since` ile okur; sohbet mesajı ajana `read_messages` ile, ajan mesajı CEO'ya SSE ile ulaşır; müşteri görünümü iç sohbeti ve iç olayları görmez.

## 2. Kapsam

### 2.1 Kapsam içi

| Başlık | İçerik |
|---|---|
| Kanal | Proje başına bir kanal (`kind='project'`) ve ajan başına bir CEO↔ajan DM (`kind='dm'`); tembel oluşturulur |
| Mesaj | Markdown metin (sunucuda arındırılır), `@ajan` bahsi, anahtar bağları (`SR-12`, `SR-S3`, `SR-D1`, `SR-B1`, `SR-ONY1`, `spec-0003`) aynı projedeki kayıtlara çözülür, artan `seq` |
| Okuma imleci | Okuyucu başına (`ceo`, `agent:<id>`) kanal başına son okunan `seq`; okunmamış sayısı |
| SSE | `GET /api/v1/events`: `counter`, `notification`, `message`, `record.changed`; `Last-Event-ID` ile yeniden oynatma (7 gün); yalnız CEO oturumu |
| Zamanlanmış iş | CEO ajan için cron benzeri program tanımlar; zamanı gelince sunucu ajana beklenen (`B-n`) ya da iş (`issue`) açar; denetimde |
| MCP | `post_message`, `read_messages`, `ack_messages`, `list_channels` (ajan serbest metni `untrusted` altında) |
| Ön yüz | Sohbet ekranı `HttpRepo` üzerinden; rozetler ve listeler SSE ile (yoklama yalnız bağlantı yokken yedek); tarayıcı bildirimi SSE ile beslenen veriden |

### 2.2 Kapsam dışı

| Konu | Neden / faz |
|---|---|
| Mesaja dosya/görsel (F-38), sesli not (F-65) | Dosya deposu B3 |
| Mesajdan tek tıkla soru/beklenen/onay (F-35) ve diyagram önizleme | Mock'ta kalır; http modunda sohbet yalnız metin + bağlantı çipi (B3'e dek) |
| FTS5 arama, `search` aracı | B3 |
| Genel (projesiz) kanal | Proje kanalları + DM yeter; genel kanal mock'ta kalır |
| Gerçek müşteri principal'ı | B3 sonrası (Q-5); B2'de müşteri görünümü CEO anahtarıdır, sohbet o görünümde kapalıdır |
| Ajan için SSE | Ajan MCP ile `read_messages`/`get_answers_since` kullanır; uzun bekleme (long-poll) yok, durumsuz MCP korunur (spec-0001 §9.1) |
| Cron saat dilimi ve "kaçırılan çalışmaları telafi" | UTC; kaçırılan her program en çok **bir** kez geç çalışır (§6) |

## 3. Varsayımlar

- V-1 SSE tek süreçte, bellek içi dağıtıcı + `event_log` tablosu (replay). Çoklu süreç yok (ADR-0001).
- V-2 Sohbet iç kayıttır; mesajlarda `visibility` yoktur, müşteri görünümünde kanal/mesaj/okunmamış sayısı/`message` olayı yoktur (F-41).
- V-3 Mesajlar düzenlenmez ve silinmez (B2); denetim her `sendMessage`'ı yazar (K-30).
- V-4 Ajan mesaj yazabilmesi için `write:comments` kapsamı, okuması için `read` kapsamı gerekir (mevcut kapsam kümesi; yeni kapsam eklenmez). Ajan yalnız token projelerinin kanallarını ve kendi DM'ini görür.

## 4. Veri modeli (migration `0100_chat_realtime.sql`)

| Tablo | Alanlar | Not |
|---|---|---|
| `chat_channel` | `id` (ULID) PK, `kind` (`project`,`dm`), `project_id` FK NULL, `agent_id` FK NULL, `created_at` | `CHECK` türe göre alanlar; kısmi `UNIQUE(project_id) WHERE kind='project'`, `UNIQUE(agent_id) WHERE kind='dm'` |
| `chat_message` | `seq INTEGER PRIMARY KEY AUTOINCREMENT`, `id` UNIQUE, `channel_id` FK, `author` (`ceo` ya da agent id), `body`, `mentions` (JSON dizi agent id), `links` (JSON `[{type,id,key}]`), `created_at` | `INDEX(channel_id, seq)`; `seq` küresel artan |
| `chat_read_cursor` | `reader` (`ceo`/`agent:<id>`), `channel_id` FK, `last_seq` | PK ikili; imleç geri gitmez |
| `event_log` | `id` (ULID) PK, `type`, `project_id` NULL, `visibility` (`internal`,`customer`), `payload_json`, `created_at` | `INDEX(created_at)`; 7 gün tutulur (`cleanup` işi) |
| `agent_schedule` | `id`, `agent_id` FK, `project_id` FK, `title`, `body`, `cron` (5 alan), `kind` (`expectation`,`issue`), `enabled`, `next_run_at`, `last_run_at`, `last_result_id`, `created_at`, `updated_at`, `version` | `INDEX(enabled, next_run_at)` |

Tetikleyici eklenmez (mesaj değişmezliği servis katmanında; `triggers.sql` paralel fazlarla çakışmasın diye dokunulmaz). `chat_message` ve `event_log` korunan tablo listesinde değildir.

## 5. Kurallar

| # | Kural | Test |
|---|---|---|
| K-40 | **Mesaj gönderme.** CEO ya da `write:comments` kapsamlı ajan. Kanal görünür olmalı (ajan: token projesi ya da kendi DM'i; değilse `404`). Metin 1..4000, arındırılır (K-41). Müşteri görünümünde `403 customer_view_readonly`. Aynı işlemde denetim `sendMessage` (`record_type='message'`). Ajan kendi DM'inde yazar; CEO her DM'e yazar. | `chat/chat-service.test.ts`, KA-36 |
| K-41 | **Arındırma.** NFC, `\r\n→\n`, gizli/bidi/kontrol karakterleri (K-32 kümesi, `\n`/`\t` hariç) çıkarılır, ham HTML başlangıcı `<`+(harf,`/`,`!`,`?`) `&lt;` olur (reddedilmez: ajan `Array<string>` yazabilir); boş kalan metin `422`. İstemci ayrıca HTML'siz işler (React öğeleri, `dangerouslySetInnerHTML` yok). | `domain/test/chat.test.ts`, KA-37 |
| K-42 | **Bahis ve bağ.** `@<agentId>` metinde geçen kayıtlı ajanlar `mentions`'a; anahtar desenleri kanal projesindeki kayda çözülürse `links`'e yazılır (çözülemeyen yok sayılır, DM'de bağ çözülmez). Bağlar yazım anında çözülür ve değişmez. | `chat/chat-service.test.ts` |
| K-43 | **Okuma imleci.** CEO `POST /chat/channels/{id}:read {upTo?}` imleci ilerletir (geri gitmez, mevcut en büyük `seq`'i aşmaz). Ajan `ack_messages` ile kendi imlecini. Okunmamış = imleçten büyük `seq` ve yazar okuyucu değil. Okuma `read_messages` ile imleci ilerletmez (en az bir kez teslim, `get_answers_since` ile aynı model). Okuma yetki matrisinde denetim dışı. | `chat/chat-read.test.ts`, KA-38 |
| K-44 | **Mesaj listesi.** `GET /chat/channels/{id}/messages?before=<seq>&limit` eskiden yeniye sayfa (varsayılan 50, en çok 200, `before` imleci); ajan için `since`. Sunucu görünürlüğü ve kanal kapsamını sorguda uygular. | KA-36 |
| K-45 | **Olay akışı.** `GET /events` yalnız CEO oturumu (Bearer `403 agent_not_allowed`, kimliksiz `401`). Olaylar işlem COMMIT'inden sonra dağıtılır (geri alınan işlem olay üretmez). Her olay `event_log`'a işlemle birlikte yazılır, `id`=ULID. `Last-Event-ID` (başlık ya da `?lastEventId=`) sonrası olaylar sırayla oynatılır; 7 günden eski ya da bilinmeyen id için `event: reset` gönderilir (istemci tüm sorguları yeniler). 15 sn'de bir `:` yorum satırı (heartbeat). Müşteri görünümü oturumu yalnız `visibility='customer'` olayları alır (§7). | `events/sse.test.ts`, KA-39..41 |
| K-46 | **Olay türleri.** `counter` (`{}`; istemci `/counters`'ı yeniden okur, yük sayı taşımaz), `notification` (`{id,kind,urgent,projectId}`, başlık yok; kaynak `notification` satırının görünürlüğü), `message` (`{channelId,projectId,seq,author}`; hep `internal`), `record.changed` (`{type,id}`; hep `internal`; her başarılı denetimli yazmadan), `maintenance` (ayrılmış). Olay yükü serbest metin taşımaz. | `events/events-service.test.ts` |
| K-47 | **Zamanlanmış iş.** Yalnız CEO tanımlar/değiştirir/siler (`createSchedule|updateSchedule|deleteSchedule` C). Cron 5 alan (dk saat gün ay haftanın-günü; `*`, liste, aralık, `/adım`), UTC. Zamanı gelince (`tick`, 30 sn) sunucu `system` principal'ıyla: `kind='expectation'` ise beklenen `B-n` (kaynak `schedule:<id>`), `kind='issue'` ise `backlog` iş açar (ajan atanan); CEO bildirimi; denetim `runSchedule`. `next_run_at` ileri alınır; kaçırılan çalışmalar tek çalıştırmayla kapanır (aynı `tick` içinde en çok bir kez). Ajan/proje yoksa ya da ajan duraklatılmışsa çalıştırılmaz, `last_result` `skipped:<neden>` olur. Geçersiz cron `422`. | `domain/test/cron.test.ts`, `schedules/schedules.test.ts`, KA-42 |
| K-48 | **MCP sohbet araçları.** Ajan `post_message` (`write:comments`), `read_messages`/`ack_messages`/`list_channels` (`read`). Mesaj metni çıktıda `untrusted` altındadır. `post_message` `idempotencyKey` zorunlu. Ajan CEO eylemini sohbetten tetikleyemez (mesaj soru cevabı/onay yazmaz). | `mcp/chat-tools.test.ts`, KA-43 |

## 6. API

Principal: C = CEO oturumu, A(kapsam) = ajan token'ı. Tümü `/api/v1` altında; sohbet uçları müşteri görünümünde `404`.

| Yöntem | Yol | Principal | İstek → Yanıt | Hatalar |
|---|---|---|---|---|
| GET | `/chat/channels` | C, A(read) | → `{items:[{id,kind,projectId,agentId,name,unread,lastMessageAt,lastSeq}], totalUnread}` | — |
| GET | `/chat/channels/{id}/messages` | C, A(read) | `before?,since?,limit?` → `{items:[Message], nextBefore, lastSeq}` | `404` |
| POST | `/chat/channels/{id}/messages` | C, A(write:comments) | `{text}` (+`Idempotency-Key` ajan için zorunlu) → `201 Message` | `404`, `422`, `403` |
| POST | `/chat/channels/{id}:read` | C | `{upTo?}` → `{cursor,unread}` | `404` |
| GET | `/chat/unread` | C | → `{totalUnread, channels:[{id,unread}]}` | — |
| GET | `/events` | C | SSE (`text/event-stream`) | `401`, `403` |
| GET | `/schedules` | C, A(read: kendi) | → `{items:[Schedule]}` | — |
| POST | `/schedules` | C | `{agentId,projectId,title,body?,cron,kind}` → `201` | `422`, `404` |
| PATCH | `/schedules/{id}` | C | If-Match; `{title?,body?,cron?,enabled?}` → `Schedule` | `412`, `422` |
| DELETE | `/schedules/{id}` | C | If-Match → `204` | `412` |

`Message` = `{id,seq,channelId,author,text,mentions,links,createdAt}`. Sayfalama imleci `seq`'tir (artan tam sayı), keyfi biçim değil. Hız sınırı mevcut kovalarla; SSE bağlantısı oturum kovasından yalnız bağlanma anında bir istek sayılır; bir oturumda en çok 8 eşzamanlı akış, fazlası `429`.

## 7. Yetki matrisi (B2 satırları)

| Eylem | CEO | CEO (müşteri görünümü) | Ajan | Not |
|---|---|---|---|---|
| Kanal/mesaj okuma | evet | `404` | `read`; yalnız token projeleri + kendi DM'i | Ajan başka ajanın DM'ini göremez |
| `sendMessage` | evet | `403 customer_view_readonly` | `write:comments`, aynı kapsam kuralı | Denetimli |
| İmleç (`:read`) | evet | `404` | `ack_messages` (kendi imleci) | Denetim dışı |
| `GET /events` | evet | evet (yalnız `customer` olaylar: `counter`, müşteri-görünür `notification`) | `403 agent_not_allowed` | Ajan token'ı SSE'ye bağlanamaz |
| Zamanlama CRUD | evet | `403` | `403 agent_not_allowed` (okuma: `read`, kendi programı) | Ajan kendi programını değiştiremez |
| `runSchedule` | — | — | — | `system` principal; yalnız `tick` |

## 8. MCP araçları (spec-0001 §9.2'ye ek)

| Araç | Girdi | Çıktı | Kapsam | Denetim |
|---|---|---|---|---|
| `list_channels` | `{}` | `{items:[{id,kind,projectId,unread,lastSeq}]}` | `read` | — |
| `post_message` | `{projectId?, text, idempotencyKey}` (`projectId` yoksa CEO ile DM) | `{id,seq,channelId}` | `write:comments` | `sendMessage` |
| `read_messages` | `{projectId?, since?: int, limit?}` (`since` yoksa saklı imleç) | `{channelId, items:[{id,seq,author,mentions,links,at,untrusted:{text}}], cursor}` | `read` | — |
| `ack_messages` | `{projectId?, upTo: int}` | `{cursor}` | `read` | — |

`tools/list` anlık görüntüsü 28 → 32 araç. Bilerek olmayan eylemler listesi değişmez.

## 9. Kabul ölçütleri

| # | Ölçüt | Tür |
|---|---|---|
| KA-36 | CEO proje kanalına ve ajan DM'ine mesaj yazar; ajan kendi kapsamındaki kanala yazar, kapsam dışı proje kanalına ve başka ajanın DM'ine `404`; müşteri görünümünde tüm sohbet uçları `404`/yazma `403`; liste `seq` sırasındadır, `before` ile sayfalanır. | E |
| KA-37 | Metindeki gizli karakterler çıkar, `<script>` `&lt;script>` olur, bahisler ve aynı projedeki anahtar bağları çözülür, başka projenin anahtarı çözülmez; 4001 karakter `422`. | B + E |
| KA-38 | Okunmamış sayısı karşı tarafın mesajlarıyla artar, kendi mesajınla artmaz; `:read` ile sıfırlanır, imleç geri gitmez; ajan `read_messages` imleci ilerletmez, `ack_messages` ilerletir; iki tür iki okuyucuda bağımsızdır. | E |
| KA-39 | SSE: CEO bağlanınca `ready` olayı gelir; ajan token'ı `403`, kimliksiz `401`; ajan soru açınca (MCP) `counter`, `notification`, `record.changed` olayları gelir; geri alınan işlem olay üretmez. | E |
| KA-40 | `Last-Event-ID` ile yeniden bağlanan istemci kaçırdığı olayları sırayla alır, çift almaz; bilinmeyen/eski id `reset` alır; müşteri görünümü oturumu iç kayıt (`record.changed`, `message`, iç `notification`) olaylarını almaz. | E |
| KA-41 | Aynı oturumda 9. eşzamanlı akış `429`; bağlantı kapanınca dağıtıcıdan düşer (sızıntı yok). | E |
| KA-42 | Cron ayrıştırıcı (`*/15`, listeler, aralıklar, gün/haftanın günü), `nextRun` doğru; vakti gelen program beklenen ya da iş açar (kaynak `schedule:<id>`), `next_run_at` ilerler, denetim `runSchedule`, ajan duraklatılmışsa `skipped`; kaçırılan 5 çalışma tek kayıt üretir; geçersiz cron `422`; ajan program oluşturamaz (`403`). | B + E |
| KA-43 | MCP: `post_message` → CEO SSE `message` + okunmamış artar; CEO yazınca `read_messages` mesajı `untrusted` altında döner; `ack_messages` sonrası `since`siz çağrı boş; `idempotencyKey` yeniden denemede aynı mesaj; `tools/list` anlık görüntüsü 32 araç. | E |
| KA-44 | **E2E (çıkış ölçütü):** ajan MCP ile soru açar → açık CEO sayfasında rozet yenileme **olmadan** ≤ 2 sn'de artar (SSE) → CEO cevaplar → ajan `get_answers_since` ile okur; ayrıca CEO Sohbet ekranından yazar, ajan `read_messages` ile okur, ajan `post_message` yazar, mesaj sayfada yenilemesiz görünür. | E2E |
| KA-45 | SSE koptuğunda (bağlantı yok) ön yüz 30 sn yedek yoklamaya döner, bağlanınca yoklama durur; tarayıcı bildirimi yeni soru/onay için SSE ile güncellenen listeden beslenir (mevcut görülmüş-kümesi korunur). | birim |
| KA-46 | Sözleşme: `packages/api-contract` yeni şemaları ve `openapi.json` güncel (`npm run openapi` farksız), `tsc -b`, lint 0 hata, mevcut tüm testler yeşil. | B |

## 10. Görevler

| # | Görev | Bağımlılık |
|---|---|---|
| T-1 | Bu spec; domain: `cron.ts`, `chat.ts` (arındırma, bahis/bağ çıkarımı), authz eylemleri (`streamEvents`, `createSchedule`, `updateSchedule`, `deleteSchedule`, `markChannelRead`) | — |
| T-2 | Migration 0100, `event_log` + `EventService` (işlem sonrası dağıtım, `Uow` kancası, bildirim kancası) | T-1 |
| T-3 | Sözleşme: `chat.ts`, `events.ts`, `schedules` şemaları, OpenAPI | T-1 |
| T-4 | Sohbet servisi, repo, rotalar | T-2, T-3 |
| T-5 | SSE rotası (replay, heartbeat, görünürlük, eşzamanlı sınır), `cleanup` (event_log 7 gün) | T-2 |
| T-6 | Zamanlanmış işler: servis, rotalar, `tick` zamanlayıcısı | T-1, T-2 |
| T-7 | MCP araçları, `tools/list` anlık görüntüsü | T-4 |
| T-8 | Ön yüz: `repo.chat`, Sohbet (http), SSE kancası, yoklama yedeği, tarayıcı bildirimi | T-3..T-5 |
| T-9 | Testler (§11), E2E KA-44 | tümü |

## 11. Test haritası

| KA | Test dosyası |
|---|---|
| KA-36, 37, 38 | `apps/server/test/chat/chat-service.test.ts`, `chat/chat-read.test.ts`, `packages/domain/test/chat.test.ts` |
| KA-39, 40, 41 | `apps/server/test/events/sse.test.ts`, `events/events-service.test.ts` |
| KA-42 | `packages/domain/test/cron.test.ts`, `apps/server/test/schedules/schedules.test.ts` |
| KA-43 | `apps/server/test/mcp/chat-tools.test.ts`, `mcp/tools-list.snapshot.test.ts` (güncellendi) |
| KA-44 | `e2e/tests/realtime-chat.spec.ts` |
| KA-45 | `apps/web/src/data/live.test.tsx`, `apps/web/src/features/chat/http-chat.test.tsx` (Sohbet ekranı, KA-36 ön yüz) |
| KA-46 | `packages/api-contract` testleri, kök `tsc -b`/`lint`/`test`/`build` |

## 12. Riskler ve kararlar

- R-1 SSE yükü tek süreç, tek kullanıcı: bellek içi abone listesi yeter; oturum başına 8 akış sınırı sızıntıyı sınırlar.
- R-2 `record.changed` her denetimli yazmada üretilir; yük küçük ve metinsizdir, istemci yalnız ilgili sorguyu geçersiz kılar.
- R-4 Ön yüzde mock Sohbet (`ChatPage`: genel kanal, soru/iş/belge dönüşümü, diyagram) mock modunda aynen kalır; http modunda `HttpChatPage` yalnız metin + bağlantı çipi gösterir (F-35/F-36 dönüşümleri B3'e dek yok).
- R-3 Mesaj `seq` ve olay kimliği ayrıdır: kanal sayfalama `seq`, SSE yeniden oynatma ULID.
- Varsayım (CEO onayı sohbette verildi): "genel" kanal B2'de yok; müşteri görünümünde SSE `counter` olayı yük taşımaz, zamanlaması dışında bilgi sızdırmaz.
