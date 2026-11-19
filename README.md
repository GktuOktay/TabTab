# TabTab

TabTab, bir CEO'nun yapay zeka ajanlarıyla yürüttüğü işleri tek yerden yönettiği, kendi Mac'inizde çalışan bir masadır. Ajanlar soru sorar, spec yazar, iş yapar; kararlar, spec imzaları (passkey ile) ve geri alınması zor eylemlerin onayı yalnız sizdedir. Veri makinenizden çıkmaz.

- **Pano**: sizi bekleyen sorular, imzalar, onaylar ve takılan işler tek kuyrukta.
- **Karar zinciri**: soru, karar, spec ve iş birbirine bağlıdır; imzasız spec'in işi başlamaz.
- **Ajan sınırı**: ajanlar MCP ve REST üzerinden yalnız kapsamı ve projesi sınırlı bir token ile bağlanır; imza, onay ve karar yetkisi yoktur.
- **Değiştirilemez denetim kaydı**: her olay zincirlenir ve dışarıda çapalanır.
- **Müşteri görünümü**, belgeler, diyagramlar, sohbet, işler (liste, pano, tablo), tarayıcı bildirimleri ve ⌘K komut paleti.

## Kılavuzlar

| Kılavuz | İçerik |
|---|---|
| [Kullanım](docs/kilavuz/kullanim.md) | Kavramlar, günlük akış, imza, onay, kısayollar, ayarlar |
| [Kurulum](docs/kilavuz/kurulum.md) | Colima, ad kısıtlı CA, passkey, yedek, güncelleme ([ayrıntılı adımlar](deploy/host/KURULUM.md)) |
| [Sık sorulan sorular](docs/kilavuz/sss.md) | Passkey kaybı, telefon, yedek, geçiş |
| [MCP bağlantısı](docs/kilavuz/mcp-baglantisi.md) | Ajan token'ı, kapsamlar, güvenli kayıt, hata kodları |
| [API anahtarları](docs/kilavuz/api-anahtarlari.md) | Token türleri, saklama, webhook, REST ve OpenAPI |
| [Penpot](docs/kilavuz/penpot.md) | Penpot kurulumu ve TabTab ile ilişkisi |

Kılavuzlar uygulamanın içinde de **Yardım** (`/yardim`) sayfasında, aramayla birlikte okunur.

## Dal akışı

`develop` (günlük iş, hızlı CI: typecheck, lint, test, build) -> `test` (tam CI: e2e, gizli değer taraması, audit) -> `main`. `main`'e yalnız `test`'ten PR açılır. Yerelde: `npm run verify:quick` / `npm run verify:full`.

## Geliştirme

Node 24 gerekir.

```sh
npm ci
npm run dev            # ön yüz (mock veri)
npm run typecheck && npm run lint && npm test
npm run build
npm run e2e            # sunucu + ön yüz + sanal passkey ile uçtan uca testler
```

Dizinler: `apps/web` (React ön yüz), `apps/server` (Fastify + SQLite sunucu, MCP), `packages/domain` (kurallar), `packages/api-contract` (şemalar, `openapi.json`), `deploy` (Compose, Caddy, host kurulumu), `e2e`, `docs` (spec'ler, mimari kararlar, kılavuzlar).
