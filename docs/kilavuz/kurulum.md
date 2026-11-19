# Kurulum kılavuzu

Bu sayfa kurulumun özetidir. Komutların tamamı, beklenen çıktıları ve geri alma adımları depodaki asıl belgededir: [`deploy/host/KURULUM.md`](../../deploy/host/KURULUM.md). Özetle ilerleyin, ayrıntı gerektiğinde o belgeye bakın. Betikleri **siz** çalıştırırsınız; her betik `--dry-run` ile önce ne yapacağını yazar.

## Gereksinimler {#gereksinimler}

- Bir Mac (macOS). Kurulum betikleri macOS içindir; Linux için destek iddia edilmez.
- Yönetici (sudo) yetkisi olan bir CEO kullanıcısı ve ajanlar için ayrı, yönetici olmayan ikinci bir macOS kullanıcısı (`tabtab-agent`).
- Homebrew ile: `colima docker docker-compose age cosign openssl jq`. `openssl version` çıktısı OpenSSL 3.x/4.x olmalı (macOS'un LibreSSL'i olmaz).
- Güncelleyici için Node 24 (`npm run build -w apps/server` ile derlenmiş güncelleyici).
- Docker Desktop **kurulu olmamalı**; TabTab Colima kullanır.
- Telefondan erişmek isterseniz Mac'e sabit bir yerel IP ve yönlendirici DNS kaydı.
- TabTab imajı GitHub'daki `release` iş akışından çıkan imzalı imajdır; imza doğrulanmadan yığın başlamaz.

## Mimari {#mimari}

TabTab tek bir yerel yığındır: Colima sanal makinesinde iki konteyner (TabTab sunucusu ve Caddy) çalışır. Caddy `https://tabtab.home.arpa` adresini sunar. Adres yalnız bu Mac'ten (`127.0.0.1`) erişilir, ad kısıtlı bir yerel CA ile imzalanır. Veri (SQLite, dosyalar, şifreli yedekler) VM'deki hacimlerde durur. Ajanlar yalnız `/mcp` ve REST API'ye kendi token'larıyla bağlanır; Docker soketine ve CEO dosyalarına erişemez.

## Adımların özeti {#ozet}

Numaralar asıl belgedeki bölümlerdir.

1. **Ön koşullar** (0): Homebrew paketleri. **Docker Desktop'ı kaldırın** (1).
2. **Çapa dizinleri** (2, sudo): `install-anchor.sh` olay zincirinin dışarıda kanıtlanmasını sağlar. Colima'dan önce yapılır.
3. **Colima** (3): `apply-colima-config.sh` ve `colima start`. Telefon istiyorsanız `--lan-ip` verirsiniz.
4. **Ad kısıtlı CA** (4): `deploy/host/ca/make-intermediate-ca.sh`; ardından `test-name-constraints.sh` dört satırın hepsini GEÇTİ vermeli.
5. **CA'yı güvenilir yapma** (5): Mac anahtar zincirine (`security add-trusted-cert`) ve telefona.
6. **Ad çözümleme ve 443 yönlendirmesi** (6, sudo): `install-hosts.sh` ve `install-pf.sh`.
7. **Yedek anahtarı** (7): `age-keygen`; açık anahtar `deploy/backup.pub` olur, gizli anahtarı parola yöneticinize koyun.
8. **Yığını başlatma** (8): `./stack up`. Her seferinde `cosign verify` çalışır; atlayan bayrak yoktur.
9. **Sınır zamanlayıcısı** (9) ve **ajan kullanıcısı** (10, sudo).
10. **İlk passkey** (11), **ajan token'ı** (12) ve **sınır kanıtı** (13). Sihirbaz (`/baslangic`) ilk passkey'den sonra yedek, ilk proje, ajan bağlantısı, bildirimler, veri aktarımı, Penpot ve runner adımlarında da yol gösterir; veri aktarımı için [geçiş kılavuzu](/yardim/gecis).
11. Her aşamada `./stack tabtab doctor` eksikleri ve sıradaki adımı listeler.

## Colima ve ayrı ajan kullanıcısı {#colima}

Colima, Docker'ı bir VM içinde çalıştırır; soket (`~/.colima/default/docker.sock`) yalnız CEO kullanıcısına aittir. Bu yüzden `./stack` komutlarını yalnız CEO kullanıcısı çalıştırır ve ajan kullanıcısı konteynerleri durduramaz, veritabanına dokunamaz. Colima yalnız `127.0.0.1` üzerinde dinlemelidir: `lsof -nP -iTCP -sTCP:LISTEN` çıktısında `*:` ya da `0.0.0.0` görmemelisiniz.

`tabtab-agent` kullanıcısı `create-agent-user.sh` ile açılır: yönetici değildir, sudo yetkisi yoktur, ev dizini 0700'dür. Claude Code **yalnız bu kullanıcıda** kurulur ve çalışır. Sınır, `verify-boundary.sh` ile iki modda (CEO ve ajan oturumundan) kanıtlanır; ajan oturumundan `docker ps` hata vermeli, CEO yolları okunamamalıdır.

## Caddy CA'sı ve telefon {#ca}

`make-intermediate-ca.sh`, yalnız `tabtab.home.arpa` adı için sertifika verebilen bir kök ve ara CA üretir (`example.com` gibi başka bir ad için geçerli sertifika çıkmaz). Dosyalar `~/tabtab-deploy/pki/` altındadır ve Caddy'ye salt okunur bağlanır; bu dizin yoksa Caddy ve `./stack up` başlamaz.

Mac'te kök sertifika yalnız TLS için güvenilir yapılır:

```sh
security add-trusted-cert -r trustRoot -p ssl -k ~/Library/Keychains/login.keychain-db ~/tabtab-ca-root.crt
```

**Telefon (iOS):** `~/tabtab-ca-root.crt` dosyasını AirDrop ile gönderin; Ayarlar'da "Profil indirildi" > Yükle; sonra Ayarlar > Genel > Hakkında > Sertifika Güven Ayarları'ndan kökü tam güvenilir yapın. Sertifikanın SHA-256 parmak izi, CA üretilirken yazdığınız değerle **birebir** aynı olmalıdır. Telefon için ayrıca `--lan-ip` ile Colima, `pf` ve sınır kontrolü betiklerini yeniden çalıştırmak ve yönlendirici DNS'ine `tabtab.home.arpa` kaydı eklemek gerekir; bedeli, Mac'in LAN'dan 8443 portunda CEO oturumuna açık olmasıdır (`/mcp` ve Bearer'lı istekler LAN'dan reddedilir).

## İlk passkey ve ikinci cihaz {#passkey}

```sh
cd ~/tabtab-deploy && ./stack tabtab enroll-code
```

Komut 8 kelimelik, 10 dakika geçerli, tek kullanımlık bir kod yazar. Tarayıcıda `https://tabtab.home.arpa` adresini açın: taze kurulumda sizi **kurulum sihirbazı** (`/baslangic`) karşılar; Ortam kontrolü adımından sonra Passkey adımında kodu girip passkey'i oluşturun (Touch ID, telefon ya da güvenlik anahtarı). `/kurulum` doğrudan kod ekranıdır. Adres çubuğunda geçerli sertifika görünmelidir. Kayıt kodu yalnız hiç passkey yokken çalışır.

Kurulumun neresinde olduğunuzu ve sıradaki adımı görmek için istediğiniz an `./stack tabtab doctor` çalıştırın: salt okunur bir denetimdir (araçlar, Colima, konteynerler, portlar, CA, ajan kullanıcısı), `[ok]`, `[uyarı]` ya da `[KALDI]` basar ve sıradaki adımları listeler; hiçbir şeyi değiştirmez.

Cihaz kaybına hazırlık olarak **ikinci bir passkey** kaydedin. Sihirbazın Passkey adımında "İkinci passkey ekle" düğmesi vardır; sonradan ya da başka bir cihazdan Ayarlar > **Güvenlik** sekmesinde **Passkey ekle** deyin (mevcut passkey'inizle onay ister, diğer oturumları kapatır). Telefonu eklemek için bu sayfayı telefonda açın. Passkey'leri aynı sekmeden adlandırır ve iptal edersiniz (son passkey iptal edilemez). Passkey'lerin hepsi kaybolursa `./stack tabtab recover` kodunu `/kurtarma` sayfasında kullanırsınız (eski passkey'ler iptal edilmez, tüm oturumlar düşer). Ayrıntı: [SSS](/yardim/sss#passkey-kayip), [kullanım kılavuzu](/yardim/kullanim#guvenlik).

## Yedek {#yedek}

Yedekler `age` ile şifrelenir; yalnız açık anahtar (`deploy/backup.pub`) sunucuya gider. Gizli anahtar (`~/tabtab-backup.key`) sizde kalır: parola yöneticinize ve çevrimdışı bir kopyaya koyun. Kaybederseniz yedekler açılamaz.

- Sunucu her gün 02:30'da (UTC) otomatik yedek alır; 14 günlük ve 8 haftalık yedek tutulur.
- Elle yedek: `./stack backup`
- Dosyalar `tabtab-backups` hacmindeki `/backups` içinde, `daily-YYYYMMDD.db.age` adıyla durur.

## Güncelleme ve geri yükleme {#guncelleme}

Güncelleme yalnız host'ta, CEO kullanıcısıyla yapılır; arayüz yalnız durumu gösterir. Yeni sürümün imaj adresini GitHub release özetinden alın:

```sh
./stack tabtab update --image ghcr.io/<sahip>/<repo>/tabtab@sha256:<digest> --version <x.y.z>
```

Sıra: imza doğrulama, bakım kipi (yazma 503), şifreli yedek ve geri dönüş anlık görüntüsü, imaj çekme, migration, başlatma, sağlık denetimi. Çıkış kodları: 0 kuruldu; 1 imza/politika reddi (hiçbir şey değişmedi); 2 otomatik geri dönüldü; 3 geri dönüş de başarısız (bakım açık kalır, `/backups/pre-update-*.db` dosyası silinmez, elle müdahale gerekir).

Geri yükleme:

```sh
./stack tabtab restore daily-YYYYMMDD.db.age --identity ~/tabtab-backup.key
```

Olay çapası yedekten ilerideyse komut önce uyarır ve hiçbir şeyi değiştirmez; kaybı bilerek kabul ediyorsanız `--accept-loss` ekleyin.

## Dış bildirim: e-posta ve ntfy (isteğe bağlı) {#dis-bildirim}

Varsayılan olarak bildirimler yalnız uygulama içinde ve tarayıcıda gelir. Dışarıya (e-posta ya da ntfy) bildirim yalnız sunucuda yapılandırırsanız çalışır; yapılandırmazsanız Ayarlar > Bildirimler'de yalnız bir ipucu görünür, anahtarlar çıkmaz.

Ayarlar host'taki ortam dosyasında (`~/tabtab-deploy/.env`, Compose bunu okur) durur; **parola ve belirteç değer olarak değil, dosya yolu olarak verilir**:

```sh
# E-posta (SMTP). TLS zorunludur: smtps:// ya da STARTTLS'li 587. Düz bağlantı yalnız localhost için kabul edilir.
TABTAB_SMTP_HOST=smtp.example.com
TABTAB_SMTP_PORT=587
TABTAB_SMTP_USER=tabtab@example.com
TABTAB_SMTP_PASS_FILE=/run/secrets/tabtab/smtp-pass   # tek satır, yalnız parola
TABTAB_MAIL_FROM=tabtab@example.com
TABTAB_MAIL_TO=ben@example.com                        # virgülle birden çok alıcı
# (ya da tek satırda: TABTAB_SMTP_URL=smtps://kullanici@smtp.example.com:465)

# ntfy. Adres https olmalı (düz http yalnız localhost).
TABTAB_NTFY_URL=https://ntfy.example.com
TABTAB_NTFY_TOPIC=tabtab-gizli-konu
TABTAB_NTFY_TOKEN_FILE=/run/secrets/tabtab/ntfy-token  # isteğe bağlı
```

Sır dosyalarını konteynere salt okunur bağlamak için `compose.override.yaml` içine `tabtab` servisi altında `volumes: ["./secrets:/run/secrets/tabtab:ro"]` ekleyin (`chmod 600`). Sonra `./stack up`.

Nasıl çalışır:

- Ayarlar > Bildirimler'de kanal başına (Sorular, Onaylar, Sohbet vb.) **e-posta** ve **ntfy** anahtarı çıkar; ikisi de varsayılan **kapalı**dır.
- **Sessiz saatler** ve **susturulan proje** dış bildirimi de keser; "acil onaylar aşsın" anahtarı açıksa acil geri alınamaz onaylar yine gelir.
- İçerik asgaridir: yalnız bildirim başlığı ve bağlantısı. Ajanların yazdığı serbest metin, ek ve gizli bilgi dışarı çıkmaz.
- E-posta **özet** olarak gelir: en fazla 10 dakikada bir tek e-posta, içinde biriken başlıklar. ntfy her bildirim için ayrı gider.
- Gönderim hatasında 1 dk ve 5 dk sonra yeniden denenir (toplam 3 deneme); sonra "başarısız" kalır. Son teslimler aynı ekranda görünür.
- **Test gönder** düğmesi yapılandırılmış kanallara tek bir deneme iletisi yollar (dakikada en fazla bir; denetim kaydına yazılır).

## Sınırı doğrulama {#verify-boundary}

```sh
~/tabtab-deploy/verify-boundary.sh --ceo --out ~/tabtab-deploy/verify-ceo-$(date +%Y%m%d).txt
```

Tüm satırlar GEÇTİ olmalı ve çıkış kodu 0 olmalıdır. CEO hesabında Claude Code çalışırken betik bilerek KALIR (ajan süreçleri CEO kullanıcısında olmamalıdır). Ajan oturumunda `~/verify-boundary.sh --agent --ceo-user <KULLANICI>` çalıştırılır. Betik her 30 dakikada bir zamanlayıcıyla da koşar (`install-boundary-check.sh`). CA bitişine 30 gün kala UYARI verir.

## Sorun giderme {#sorun-giderme}

| Belirti | Neden ve çözüm |
|---|---|
| `pki/ eksik` | Ad kısıtlı CA üretilmemiş: `deploy/host/ca/make-intermediate-ca.sh` çalıştırın. |
| `backup.pub yok` | Yedek alıcı anahtarı yok: `age-keygen -y ... > deploy/backup.pub`. |
| `imza doğrulanamadı; yığın BAŞLATILMADI` | `release` işi bitmemiş ya da `release.env` içindeki `TABTAB_REPO`/`TABTAB_IMAGE` yanlış. Etiket değil, `@sha256:` digest'i gerekir. Doğru davranıştır, atlanamaz. |
| `release.env yok` | `deploy/release.env.example` dosyasını `~/tabtab-deploy/release.env` olarak kopyalayıp doldurun. |
| Tarayıcı sertifika uyarısı veriyor | Kök CA anahtar zincirinde güvenilir değil (adım 5) ya da telefonda "tam güven" açılmadı. |
| `/mcp` Bearer'sız 401 yerine 403 dönüyor | Caddy kaynağı listede olmayan bir adresten görüyor: `./stack logs caddy` içinde `remote_ip` değerine bakın, yalnız VM/ağ geçidi adresini `Caddyfile` listesine ekleyin (LAN adresi asla). |
| Kaynak IP yanlış çözülüyor / oran sınırı herkese aynı | Caddy'nin Compose ağı adresi 172.30.0.2 değil. `./stack down`, `docker network rm tabtab_tabtab-net`, `./stack up`. |
| Sunucu açılmıyor, çıkış kodu 78 | Geçersiz ortam değişkeni (ör. `TABTAB_TRUSTED_PROXY` geniş blok). Mesajı okuyun; ayrıntı için `deploy/README.md`. |
| Yazma işlemleri 503 `maintenance` veriyor | Güncelleme sürüyor ya da yarım kalmış; `./stack tabtab update` çıktısına bakın. |
| `verify-boundary.sh --ceo` KALIYOR | CEO kullanıcısında Claude Code gibi ajan süreci çalışıyor; ajan işlerini `tabtab-agent` kullanıcısına taşıyın. |
| `enroll-code`: "Etkin passkey zaten var" | Kayıt kodu yalnız ilk kurulumdadır; cihaz kaybı için `recover`. |

Tam geri alma sırası ve her adımın geri alma komutu asıl belgenin sonundadır.
