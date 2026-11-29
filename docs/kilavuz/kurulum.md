# Kurulum kılavuzu

TabTab'ı bilgisayarına kurmak tek komuttur. Bir kez yaparsın.

:::flow
:download: Docker'ı kur
:terminal: Tek komutu çalıştır
:globe: Tarayıcıda aç
:::

## :list-checks: Özet {#ozet}

- :download: Docker lazım.
- :terminal: `docker compose up -d --build` komutu yeter.
- :user-round: Tarayıcıda admin hesabını oluşturursun.
- :archive: Yedek anahtarı önerilir.
- :plug: Sonra Claude'u bağlarsın.

## :rocket: Kur {#tek-komut}

1. **Docker'ı** kur ve aç. Mac ve Windows için [Docker Desktop](https://www.docker.com/products/docker-desktop/), Linux için Docker Engine.
2. TabTab klasöründe bir terminal aç.
3. Bu komutu yapıştır. İlk seferde birkaç dakika sürer.
4. Tarayıcıda `http://localhost:7300` adresini aç.
5. Karşılama sihirbazında kullanıcı adı ve parola seç. Parola en az 12 karakter olmalı. Bu hesap süper admindir.

```sh
docker compose up -d --build
```

> 💡 Her şey yalnız bu bilgisayarda çalışır. Ağdaki başka cihazlar erişemez.

## :archive: Yedek anahtarı (önerilir) {#yedek}

Yedek anahtarı yoksa TabTab yedek **almaz**. Bir kez ayarla.

1. Terminalde `age-keygen` komutunu çalıştır.
2. Çıkan **açık** anahtarı (`age1...`) TabTab klasöründeki `.env` dosyasına şöyle yaz: `TABTAB_BACKUP_PUBKEY=age1...`
3. **Gizli** anahtarı parola yöneticine kaydet.
4. Komutu yeniden çalıştır: `docker compose up -d --build`

> ⚠️ Gizli anahtarı kaybedersen yedekler açılamaz.

Yedek her gün otomatik alınır. İstediğin an elle almak için `./stack backup` yaz.

Saklanan yedekler: son 3 gün, 1 hafta önceki ve 1 ay önceki. Yenisi gelince eskiler kendiliğinden silinir.

## :user-check: Passkey (isteğe bağlı) {#passkey}

Parola yeter. Passkey zorunlu değildir. İstersen Ayarlar > **Güvenlik**'ten eklersin.

## :plug: Claude'u bağla {#claude}

1. `http://localhost:7300/baslangic?s=ajan` adresini aç.
2. **Claude'u bağla** düğmesine bas.
3. Çıkan komutu kopyala ve terminale yapıştır.

Ayrıntı: [MCP bağlantısı](/yardim/mcp-baglantisi).

## :refresh-cw: Güncelleme {#guncelleme}

1. TabTab klasöründe depoyu güncelle: `git pull`
2. Aynı kurulum komutunu yeniden çalıştır.

```sh
docker compose up -d --build
```

Verilerin silinmez.

## :wrench: Sorun giderme {#sorun-giderme}

| Ne oluyor | Ne yap |
|---|---|
| Sayfa açılmıyor | `docker compose ps` yaz. Hepsi "running" olmalı. Değilse komutu yeniden çalıştır. |
| Parolamı unuttum | `./stack tabtab reset-password` çalıştır. Çıkan 8 kelimeyi giriş ekranındaki "Parolamı unuttum" sayfasına yaz. Kod 10 dakika geçerlidir. |
| Başka cihazdan kuruyorum, kod istiyor | Sunucuda `./stack tabtab setup-code` çalıştır. Çıkan kodu yaz. |
| Port 7300 dolu | Teknik ayrıntıdaki "Port" bölümüne bak. |
| Her şey karışık | `./stack tabtab doctor` salt okunur bir kontrol yapar. Neyin eksik olduğunu yazar. |

:::details Teknik ayrıntı
### Port, TLS ve çapa {#port}

- **Port:** varsayılan `7300`. Değiştirmek için: `TABTAB_PORT=7400 TABTAB_LOCAL=1 ./stack up`.
- **TLS (isteğe bağlı):** `deploy/pki` hazırsa `docker compose --profile tls up -d`. `.env` içine `TABTAB_ORIGIN=https://tabtab.home.arpa` ve `TABTAB_RP_ID=tabtab.home.arpa` yaz.
- **Çapa:** olay zincirinin kanıtını tutan ayrı bir konteynerdir. Haftalık özeti (`tabtab-anchors` hacmindeki `weekly-*.txt`) başka bir yere kopyala.
- Eski `./stack` yığınıyla aynı anda çalıştırma. Aynı portları kullanırlar. Tam liste: `deploy/README.md`.

### Gereksinimler {#gereksinimler}

Docker çalıştıran her makine olur: Linux, macOS, Windows (WSL ve Docker Desktop). Compose 2.24 ya da üstü gerekir.

### Yerel derleme {#yerel-derleme}

Henüz imzalı bir imaj yoksa imaj depodan derlenir:

```sh
cd deploy
TABTAB_LOCAL=1 TABTAB_BUILD=1 ./stack up
./stack tabtab logs
```

Bu modda imza doğrulaması yoktur. Yalnız kendi makinende dene. Başkasına dağıtma.

### Süper admin ve kurulum kodu {#admin}

Süper admin bir kez oluşur. Aynı makineden kod gerekmez. Başka cihazdan kuruyorsan sunucu günlüğündeki kodu gir: `./stack tabtab logs tabtab | grep "kurulum kodu"`. Kod veri hacminde `/data/setup-code.txt` dosyasındadır ve tek kullanımlıktır.

### Mimari {#mimari}

Yerel modda tek yığındır: sunucu, ön yüz, runner ve çapa toplayıcı. Tüm veri adlandırılmış Docker hacimlerindedir. Ajanlar yalnız `/mcp` ve REST API'ye kendi token'larıyla bağlanır.

### Sertleştirilmiş macOS kurulumu {#colima}

İsteyen için: Colima, ayrı yönetici olmayan `tabtab-agent` kullanıcısı, `pf` ve ad kısıtlı CA ile `https://tabtab.home.arpa`. Adımlar ve geri alma komutları `deploy/host/KURULUM.md` dosyasındadır. Betikler `--dry-run` ile önce ne yapacağını yazar. Her adımda `./stack tabtab doctor` sıradaki adımı söyler.

### Telefon ve sertifika (CA) {#ca}

Telefonda kullanmak için TLS ve sabit yerel IP gerekir. Kök sertifika Mac'te şöyle güvenilir yapılır:

```sh
security add-trusted-cert -r trustRoot -p ssl -k ~/Library/Keychains/login.keychain-db ~/tabtab-ca-root.crt
```

iOS'ta sertifikayı AirDrop ile gönder, Ayarlar > Genel > Hakkında > Sertifika Güven Ayarları'ndan tam güven ver. Parmak izi, CA üretirken yazdığın değerle aynı olmalıdır.

### İmzalı güncelleme ve geri yükleme {#imzali-guncelleme}

```sh
./stack tabtab update --image ghcr.io/<sahip>/<repo>/tabtab@sha256:<digest> --version <x.y.z>
./stack tabtab restore daily-YYYYMMDD.db.age --identity ~/tabtab-backup.key
```

Güncelleme sırası: imza doğrulama, bakım kipi, yedek, migration, sağlık denetimi. Hata olursa otomatik geri dönülür. Olay çapası yedekten ilerideyse `restore` önce uyarır. Kaybı bilerek kabul edersen `--accept-loss` ekle.

### Dış bildirim: e-posta ve ntfy {#dis-bildirim}

Varsayılan olarak bildirimler yalnız uygulama içinde ve tarayıcıdadır. E-posta ya da ntfy için host'taki `.env` dosyasına ayar yazılır. Parola ve belirteç değer olarak değil, dosya yolu olarak verilir:

```sh
TABTAB_SMTP_HOST=smtp.example.com
TABTAB_SMTP_PORT=587
TABTAB_SMTP_USER=tabtab@example.com
TABTAB_SMTP_PASS_FILE=/run/secrets/tabtab/smtp-pass
TABTAB_MAIL_FROM=tabtab@example.com
TABTAB_MAIL_TO=ben@example.com
TABTAB_NTFY_URL=https://ntfy.example.com
TABTAB_NTFY_TOPIC=tabtab-gizli-konu
TABTAB_NTFY_TOKEN_FILE=/run/secrets/tabtab/ntfy-token
```

Sır dosyalarını `compose.override.yaml` içinde `tabtab` servisine `volumes: ["./secrets:/run/secrets/tabtab:ro"]` ile bağla (`chmod 600`). Sonra `./stack up`. Dışarı yalnız bildirim başlığı ve bağlantısı gider. E-posta en fazla 10 dakikada bir özet olarak gelir.

### Sınırı doğrulama {#verify-boundary}

```sh
~/tabtab-deploy/verify-boundary.sh --ceo --out ~/tabtab-deploy/verify-ceo-$(date +%Y%m%d).txt
```

Tüm satırlar GEÇTİ olmalı. CEO hesabında Claude Code çalışırken betik bilerek KALIR.

### Ek sorun giderme {#sorun-giderme-ek}

| Belirti | Çözüm |
|---|---|
| `imza doğrulanamadı; yığın BAŞLATILMADI` | `release.env` içindeki `TABTAB_REPO` ve `TABTAB_IMAGE` yanlış olabilir. Etiket değil `@sha256:` digest'i gerekir. |
| Sunucu çıkış kodu 78 | Geçersiz ortam değişkeni. Mesajı oku, ayrıntı `deploy/README.md` dosyasındadır. |
| Yazma 503 `maintenance` | Güncelleme sürüyor. `./stack tabtab update` çıktısına bak. |
| Tarayıcı sertifika uyarısı veriyor | Kök CA güvenilir değil. Yukarıdaki CA bölümüne bak. |
:::
