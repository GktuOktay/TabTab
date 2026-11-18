# ADR-0006: Gerçek zamanlı kanal

- Durum: Önerildi (taslak) · Tarih: 2026-11-18 · Bağlam belgesi: [backend-mimarisi.md](backend-mimarisi.md)

## Bağlam
Rozet, bildirim, sohbet ve kayıt değişikliği CEO'ya hızlı ulaşmalı (kabul 1: < 1 dk; hedef < 2 sn). Tek kullanıcı, birkaç sekme ve telefon.

## Seçenekler
| Seçenek | Artı | Eksi |
|---|---|---|
| **SSE (`GET /api/v1/events`) + yazmalar REST** | Basit, HTTP/2 üzerinden, `Last-Event-ID` ile yeniden oynatma, proxy dostu | Tek yönlü |
| WebSocket | Çift yönlü | Ek protokol, kimlik ve CSRF ayrıca |
| Yoklama | En basit | Gecikme, gereksiz yük |

## Karar (öneri)
SSE. Olaylar `event_log` tablosuna yazılır (kısa tutma, 7 gün); `id` = ULID; yeniden bağlanınca kaçırılanlar oynatılır. Olay türleri: `counter`, `notification`, `message`, `record.changed` (`type,id,version`), `maintenance`. Görünürlük süzmesi olay gönderiminde uygulanır (F-3). Canvas eşzamanlı düzenleme gerekirse (3.10) WebSocket ayrı ADR.
