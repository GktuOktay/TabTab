# Kurulum kılavuzu

Bu sayfa kurulumun özetidir. Komutların tamamı, beklenen çıktıları ve geri alma adımları depodaki asıl belgededir: [`deploy/host/KURULUM.md`](../../deploy/host/KURULUM.md). Özetle ilerleyin, ayrıntı gerektiğinde o belgeye bakın. Betikleri **siz** çalıştırırsınız; her betik `--dry-run` ile önce ne yapacağını yazar.

## Tek komutla kurulum {#tek-komut}

TabTab'ın tamamı (sunucu, ön yüz, runner, çapa toplayıcı, isteğe bağlı Caddy) depo kökündeki tek `compose.yaml` içindedir. Başka bir bilgisayara taşımak için depoyu klonlayıp şunu çalıştırmanız yeterlidir:

```sh
docker compose up -d --build
```

Kaynaktan derler; kayıt defteri, cosign, ana makine yolu, Colima ya da launchd gerekmez. Tüm durum adlandırılmış Docker hacimlerindedir, yayın yalnız `127.0.0.1:7300` adresindedir. Tarayıcıda `http://localhost:7300` açın; kurulum sihirbazı süper admin oluşturmanızı ister.

- **Yedek anahtarı (önerilir):** `age-keygen` ile anahtar üretin, açık anahtarı (`age1...`) depo kökündeki `.env` dosyasına `TABTAB_BACKUP_PUBKEY=age1...` olarak yazın, gizli anahtarı parola yöneticinize koyun. Yazmazsanız yığın yine başlar ama yedekler şifrelenemez ve alınmaz; sihirbaz ve günlük bunu uyarır.
- **Runner (ajan):** arayüzde Ajanlar'dan token üretin; Claude sihirbazındaki tek komut runner token.ını da yazar (elle: `docker exec -i tabtab-single-runner-1 /usr/local/bin/runner-entrypoint set-token < token.txt`) (token ortam değişkenine konmaz, hacimde 0600 dosyadır). Claude girişi: `docker exec -it tabtab-single-runner-1 claude login` (ya da `.env` içine `ANTHROPIC_API_KEY`). Token gelene dek runner bekler; sunucudaki Runner anahtarı varsayılan kapalıdır.
- **Port:** ana makine portu varsayılan `7300`'dür (3000 başka projelerle çakışır); değiştirmek için `TABTAB_PORT=7400 TABTAB_LOCAL=1 ./stack up`. Eski sürüm 3000'de kaldıysa aynı komut yığını yeniden oluşturur; `./stack doctor` portu başka işlem tutuyorsa uyarır.
- **TLS (isteğe bağlı):** `deploy/pki` hazırsa `docker compose --profile tls up -d` ve `.env` içine `TABTAB_ORIGIN=https://tabtab.home.arpa`, `TABTAB_RP_ID=tabtab.home.arpa`.
- **Çapa:** toplayıcı ayrı bir konteynerdir. Ana makinedeki root çapasına göre bağımsızlığı daha zayıftır (Docker erişimi olan hacmi değiştirebilir); haftalık özeti (`tabtab-anchors` hacmindeki `weekly-*.txt`) başka bir yere kopyalamanız önerilir.
- Aynı portları kullandığı için eski `./stack` yığınıyla aynı anda çalıştırmayın. Güvenlik farklarının tam listesi: [`deploy/README.md`](../../deploy/README.md).

Aşağıdaki Colima, CA, `pf` ve ajan kullanıcısı adımları yalnız ana makine sertleştirmeli, imzalı sürüm yolunu (`./stack`) isteyenler içindir.

## Gereksinimler {#gereksinimler}

- Docker çalıştıran herhangi bir makine: Linux (Docker Engine), macOS, Windows (WSL + Docker Desktop). macOS şart değildir (ADR-0008).
- Compose 2.24+, `age`, `cosign`; güncelleyici için Node 24 (`npm run build -w apps/server`).
- **Hızlı yerel kurulum (önerilen):** `TABTAB_LOCAL=1 ./stack up`, tarayıcıda `http://localhost:7300`. TLS/Caddy yok, yayın yalnız `127.0.0.1`. Ağdaki başka cihazlar erişemez.
- **İsteğe bağlı sertleştirme (macOS):** ayrı yönetici olmayan kullanıcı (`tabtab-agent`), Colima, `pf`, çapa dizinleri, ad kısıtlı CA ile `https://tabtab.home.arpa`. Aşağıdaki Colima/CA/çapa adımları yalnız bunu isteyenler içindir; Homebrew: `colima docker docker-compose age cosign openssl jq`; Docker Desktop'sız çalışmak bu modda önerilir.
- Telefondan ya da başka cihazdan erişmek isterseniz TLS (Caddy) ve sabit yerel IP gerekir.
- TabTab imajı GitHub'daki `release` iş akışından çıkan imzalı imajdır; imza doğrulanmadan yığın başlamaz.

## Yerel derleme {#yerel-derleme}

Henüz imzalı bir imaj yayımlanmadıysa (ya da yalnızca denemek istiyorsanız) imajı depodan kendi makinenizde derleyebilirsiniz. Docker ve Compose 2.24+ yeterlidir; `release.env`, `cosign` ve `age` gerekmez.

```sh
cd deploy
TABTAB_LOCAL=1 TABTAB_BUILD=1 ./stack up      # imajı derler (tabtab:local), başlatır, sağlık denetimini bekler
./stack tabtab logs                            # son satırda "İlk kurulum" kodu (süper admin için)
```

Sonra tarayıcıda `http://localhost:7300` adresini açın; kurulum sihirbazı süper admin oluşturmanızı ister. Aynı makineden kod gerekmez, başka cihazdan kurarsanız günlükteki kod gerekir. Sonraki komutlarda (`down`, `status`, `logs`) da `TABTAB_LOCAL=1 TABTAB_BUILD=1` ön ekini kullanın.

- **İmza doğrulaması yoktur.** `./stack` her seferinde "yerel derleme: imza doğrulaması YOK, yalnız bu makine" uyarısını basar. Bu mod yalnız kendi makinenizde denemek içindir; ağa açmayın, başkasına dağıtmayın. Üretim için imzalı imaj kullanın.
- **Yedek anahtarı:** `deploy/backup.pub` yoksa `age-keygen` (ana makinede yoksa derlenen imajdakiyle) ile bir anahtar çifti üretilir; **gizli anahtar `deploy/backup.key` dosyasına** yazılır (yalnız sahibine açık, git dışı). Bu dosyayı güvenli bir yere taşıyın; yedekleri yalnız o açar. Anahtar üretilemezse boş bir yer tutucu bağlanır ve kurulum sihirbazı yedek adımını uyarı olarak gösterir; yığın yine başlar.
- **Veri hacmi:** `/data` adlandırılmış Docker hacmidir (Docker Desktop, Colima ve Linux'ta aynı); sahiplik imajdan gelir, elle `chown` gerekmez. Hacmi ana makine klasörüne bağlamayın.
- **Güncelleme:** depoyu güncelleyip aynı komutu yeniden çalıştırın; imaj yeniden derlenir, veri hacmi kalır.

## Mimari {#mimari}

TabTab tek bir yerel yığındır (yerel modda tek konteyner, `http://localhost:7300`). macOS sertleştirmeli kurulumda Colima sanal makinesinde iki konteyner (TabTab sunucusu ve Caddy) çalışır. Caddy `https://tabtab.home.arpa` adresini sunar. Adres yalnız bu Mac'ten (`127.0.0.1`) erişilir, ad kısıtlı bir yerel CA ile imzalanır. Veri (SQLite, dosyalar, şifreli yedekler) VM'deki hacimlerde durur. Ajanlar yalnız `/mcp` ve REST API'ye kendi token'larıyla bağlanır; Docker soketine ve CEO dosyalarına erişemez.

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
10. **Süper admin** (sihirbazın 1. adımı), **ajan token'ı** (12) ve (macOS sertleştirmesinde) **sınır kanıtı** (13). Sihirbaz (`/baslangic`) çekirdekte yalnız karşılama, süper admin ve (isteğe bağlı) yedek bilgisidir. Proje, Claude bağlantısı (tek tıkla, tüm projeler, 1 yıl), bildirimler, sistem kontrolü ve runner "Sonraki adımlar" kartlarından açılan isteğe bağlı sihirbazlardır; veri aktarımı (`/baslangic/aktarim`, [geçiş kılavuzu](/yardim/gecis)) ve Penpot (`/baslangic/penpot`) kendi ayrı sihirbazlarıdır. Hiç proje oluşturmadan da kurulum tamamlanır.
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

## İlk giriş: süper admin {#admin}

Tarayıcıda adresi açın (yerel mod: `http://localhost:7300`): taze kurulumda sizi **kurulum sihirbazı** (`/baslangic`) karşılar. 1. adım **Süper admin oluştur**: kullanıcı adı ve parola (en az 12 karakter) belirleyin. Oluşturduğunuz kullanıcı süper adminidir; imza ve onaylar bu oturumla yapılır. İlk kurulum yalnız sunucunun bulunduğu makineden yapılabilir; başka bir cihazdan kuruyorsanız sunucu günlüğünün başında basılan **kurulum kodunu** girin (sunucuda `./stack tabtab setup-code`; kod ayrıca günlükte de yazar: `./stack tabtab logs tabtab | grep "kurulum kodu"`). Kod veri hacminde `/data/setup-code.txt` dosyasına da yazılır; tek kullanımlıktır ve süper admin oluşunca silinir. Sihirbaz bu komutu sayfada kopyalanabilir olarak gösterir. Süper admin yalnız bir kez oluşturulur.

Parolanızı unutursanız sunucuda `./stack tabtab reset-password` çalıştırın; verdiği 8 kelimelik kodu (10 dk, tek kullanım) giriş ekranındaki "Parolamı unuttum" sayfasında yeni parolayla girin (tüm oturumlar düşer).

Kurulumun neresinde olduğunuzu ve sıradaki adımı görmek için istediğiniz an `./stack tabtab doctor` çalıştırın: salt okunur bir denetimdir (araçlar, Colima, konteynerler, portlar, CA, ajan kullanıcısı), Docker'ı ve portları denetler (macOS'ta ayrıca isteğe bağlı Colima/CA/ajan kullanıcısı; diğer sistemlerde bunlar atlanır); `[ok]`, `[uyarı]` ya da `[KALDI]` basar ve sıradaki adımları listeler; hiçbir şeyi değiştirmez.

**Passkey isteğe bağlıdır:** istersen Ayarlar > **Güvenlik** sekmesinde parolanı yeniden doğrulayıp passkey ekleyebilirsin; girişte ek seçenek olur, onay politikalarında "passkey ile onay" kipi seçilebilir. Hiçbir yerde zorunlu değildir. Ayrıntı: [kullanım kılavuzu](/yardim/kullanim#guvenlik), karar kaydı `docs/mimari/ADR-0008-parola-girisi-super-admin.md`.

## Passkey (isteğe bağlı) {#passkey}

Passkey zorunlu değildir (ADR-0008). Eklemek için Ayarlar > Güvenlik: parolanızı doğrulayın, cihazı kaydedin. Passkey'ler `TABTAB_RP_ID` alan adına bağlıdır (yerel kullanımda `localhost`, TLS'li kurulumda `tabtab.home.arpa`); değişirse kayıtlı passkey'ler geçersiz olur, parola girişi etkilenmez. Tarayıcı passkey için güvenli bağlam (https ya da `localhost`) ister.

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
| Parolamı unuttum | `./stack tabtab reset-password` kodu + giriş ekranındaki "Parolamı unuttum". |
| İlk kurulumda "yalnız bu makineden ya da kurulum koduyla" | Başka cihazdan kuruyorsunuz: sunucu günlüğündeki kurulum kodunu girin ya da sunucu makinesinden kurun. |

Tam geri alma sırası ve her adımın geri alma komutu asıl belgenin sonundadır.
