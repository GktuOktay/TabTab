# ADR-0003: Ajan güven sınırı ve MCP sunucusu

- Durum: Önerildi (taslak) · Kısmen değiştirildi: ADR-0010 (ajan proje açma; `write:projects` + `create_project_direct`) · Tarih: 2026-11-18 · Bağlam belgesi: [backend-mimarisi.md](backend-mimarisi.md)

## Bağlam
N-2 ve spec-0004: ajanın DB'ye, koda, sunulan JS'e, Docker'a erişimi olmamalı; yalnız API. Ajanlar MCP ile çalışacak (3.6, 3.7). Kabul 6: Docker ya da dosya erişimiyle CEO adına eylem üretilemez.

## Seçenekler
| Seçenek | Artı | Eksi |
|---|---|---|
| Ajan tarafında stdio MCP, DB'ye doğrudan bağlanır | Kolay | Güven sınırını yok eder |
| Ajan tarafında stdio MCP, API'ye HTTP ile bağlanan istemci | Sınır korunur | Ek bileşen ajanın makinesinde, sürüm sapması |
| **Sunucuda MCP (Streamable HTTP, /mcp), aynı domain servisleri, ajan token'ı** | Tek kural yolu, tek dağıtım, sunucu imzalı imajda | MCP istemcisinin HTTP taşımayı desteklemesi gerekir |

## Karar (öneri)
MCP sunucusu TabTab imajında, `/mcp` ucunda; yalnız `Bearer tt_agent_…` kabul eder, CEO çerezini kabul etmez; DB bağlantısı açmaz, `domain` servislerini ajan Principal'ı ile çağırır. Token: rastgele 32 bayt, DB'de sha256, kapsam + proje listesi + son kullanma + iptal. Yetki matrisi `domain/authz.ts`'de tek tablo; CEO'ya ait eylemler MCP araç listesinde yok ve sunucuda reddedilir (iki katman). Kapı ajanı kendi yazdığı spec'e kapı sonucu yazamaz. `gate:*` kapsamları yalnız `agency-gate` kimliğine verilir. Dağıtım koşulu: TabTab Docker'ı ajan kullanıcısının erişemediği yerde (Q-2).

## Sonuçlar
- Her red `audit_event(result='denied')`.
- Token başına hız sınırı ve `Idempotency-Key`.
