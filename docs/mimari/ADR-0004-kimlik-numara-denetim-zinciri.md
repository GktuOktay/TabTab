# ADR-0004: Kayıt kimliği, proje sıra numarası, bağ tablosu, denetim zinciri

- Durum: Önerildi (taslak) · Tarih: 2026-11-18 · Bağlam belgesi: [backend-mimarisi.md](backend-mimarisi.md)

## Bağlam
Kayıtlar bugün `id` + `key` (SRI-51) taşıyor, bağlar `links.from/to` dizileri, denetim salt eklemeli dizi. Sunucuda bütünlük ve kurcalama tespiti gerekiyor.

## Karar (öneri)
- `id` = ULID (sunucu üretir). `key` proje + tür başına `project_counter` ile aynı işlemde artar; numara yeniden kullanılmaz; `UNIQUE(project_id,key)`; kısa kod değişince alias.
- Neden zinciri `record_link(from_type,from_id,to_type,to_id,kind)`; izinli üçlüler `domain`'de tablo; kurala giren bağlar ayrıca FK sütunu (`issue.spec_ref`).
- Sürümlü kayıtlar (spec, belge, diyagram) değiştirilemez sürüm tablolarında; kapı sonucu `version_n`'e bağlı (F-2).
- `audit_event`: `seq` boşluksuz, `hash = sha256(prev_hash || canonical_json(satır))`; UPDATE/DELETE tetikleyiciyle yasak; gece doğrulaması; son hash ajanın yazamadığı yere çapalanır (Q-4).

## Alternatifler
UUIDv7 (eşdeğer, daha uzun gösterim); olay kaynaklı (event-sourced) model (bu ölçek için ağır); bağları JSON sütununda tutmak (sorgu ve FK yok).

## Sonuçlar
SQLite'ta rol ayrımı olmadığı için zincirin güvencesi dosya erişimi yasağı + dış çapadır; yalnız tetikleyici yetmez.
