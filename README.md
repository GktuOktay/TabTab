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

### Yerel geliştirme

| Komut | Ne çalışır |
|---|---|
| `npm run dev [-- --port N]` | Yalnız ön yüz, **mock veri** (sunucu yok). Sohbet kutusu, Runner, arama, planlama, diyagram tuvali gibi http moduna özgü özellikler görünmez. |
| `npm run dev:http [-- --port N] [--dev-login]` | Gerçek sunucu (development) + ön yüz **http modunda**; Vite `/api`, `/dev`, `/healthz` isteklerini sunucuya vekiller. |

`dev:http` veriyi `.dev-data/` altında tutar (git dışı; silmek sıfırlar). İlk çalıştırmada migrate + demo verisi (projeler, işler, sorular, kayıt sohbetleri) yüklenir. Sunucu yalnız `127.0.0.1`'de dinler, `RP_ID=localhost`, zamanlanmış işler kapalı, git yürütücüsü sahte.

- **İlk passkey:** passkey kayıtlı değilse komut `/kurulum` adresini ve tek kullanımlık kayıt kodunu (10 dk) basar. Adresi aç, kodu gir, Touch ID ile passkey'i `localhost` için kaydet; passkey `.dev-data/` içinde kalır, sonraki çalıştırmalar aynı passkey ile girer. Süre dolarsa komutu yeniden çalıştır (yeni kod basılır). Chrome/Firefox localhost'ta `Secure` çerezi kabul eder; Safari etmez.
- **Passkey'siz giriş (`--dev-login`, ya da `TABTAB_DEV_LOGIN=1`):** `http://localhost:<port>/dev/login` adresini açmak CEO oturumu başlatır (`POST /dev/login` aynı oturumu JSON döner). Yalnız `NODE_ENV=development` **ve** loopback dinleme adresinde geçerlidir; `production`/`test` ya da `0.0.0.0` gibi adreslerde yapılandırma doğrulaması süreci başlatmaz, bayrak yokken yol hiç kurulmaz. Gerçek veriyle ya da paylaşılan bir makinede kullanma.

Dizinler: `apps/web` (React ön yüz), `apps/server` (Fastify + SQLite sunucu, MCP), `packages/domain` (kurallar), `packages/api-contract` (şemalar, `openapi.json`), `deploy` (Compose, Caddy, host kurulumu), `e2e`, `docs` (spec'ler, mimari kararlar, kılavuzlar).
