# ADR-0001: Backend yığını ve veritabanı

- Durum: Önerildi (taslak) · Tarih: 2026-11-18 · Bağlam belgesi: [backend-mimarisi.md](backend-mimarisi.md)

## Bağlam
Kurallar bugün istemcideki mock store'da (`src/mocks/store.ts`) ve testleri (`rules.test.ts`) TS'de. F-1 ve F-2 kural açıkları kuralın tek yerde ve test altında olmasının önemini gösterdi. CEO tercihi .NET + React, zorunlu değil (N-8). Tek kullanıcı, birkaç bin kayıt, yerel kurulum.

## Seçenekler
| Seçenek | Artı | Eksi | Çıkış maliyeti |
|---|---|---|---|
| A: ASP.NET Core 9 Minimal API + EF Core + SQLite/PostgreSQL | Tercih edilen yığın, güçlü tipler, EF migration, Fido2NetLib | Kuralların C#'a yeniden yazılması, istemci kopyasıyla sapma riski, MCP C# SDK daha yeni | Orta |
| B: Node 22 + TS, Fastify + Drizzle + better-sqlite3 | Kurallar ve testler tek `domain` paketinde, tip paylaşımı, MCP başvuru SDK'sı | Tercihten sapma, Node çalışma zamanı | Düşük (domain saf TS; HTTP katmanı ince) |
| Veritabanı: SQLite (WAL) | Tek dosya, kolay yedek, sıfır işletme | Tek yazıcı, DB kullanıcı ayrımı yok | Drizzle ile PostgreSQL'e geçiş |
| Veritabanı: PostgreSQL | Rol ayrımı, eşzamanlılık | Ek konteyner, yedek karmaşası | — |

## Karar (öneri)
B + SQLite (WAL). Ağırlıklı puan 4,6'ya 3,6 (belgede §2). CEO onayı gerekir (Q-1). PostgreSQL tetikleri: eşzamanlı yazıcı > 50, FTS5 yetersizliği ya da DB düzeyi rol ayrımı ihtiyacı.

## Sonuçlar
- Monorepo: `apps/web`, `apps/server`, `packages/domain`.
- A seçilirse yalnız `domain` C#'a çevrilir; API sözleşmesi, MCP araçları ve dağıtım aynı kalır; istemci tipleri OpenAPI'den üretilir.
