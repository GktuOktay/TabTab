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
- :user-round: Tarayıcıda admin hesabını kullanıcı adı ve parolayla oluşturursun. Kurtarma anahtarını saklarsın.
- :archive: Yedek anahtarı önerilir. Yedekler aynı diskte durur; anahtarı kaybedersen açılamaz.
- :plug: Sonra Claude'u bağlarsın.

## :rocket: Kur {#tek-komut}

1. **Docker'ı** kur ve aç. Mac ve Windows için [Docker Desktop](https://www.docker.com/products/docker-desktop/), Linux için Docker Engine.
2. TabTab klasöründe bir terminal aç.
3. Bu komutu yapıştır. İlk seferde birkaç dakika sürer.
4. Tarayıcıda `http://localhost:7300` adresini aç.
5. Karşılama sihirbazında kullanıcı adı ve parola seç. Parola en az 12 karakter olmalı. Bu hesap süper admindir.
6. Ekrana gelen **kurtarma anahtarını** sakla. Anahtar yalnız bir kez gösterilir. Kopyala ya da indir, parola yöneticine kaydet. Parolanı unutursan bununla yenisini belirlersin.

```sh
docker compose up -d --build
```

> 💡 Her şey yalnız bu bilgisayarda çalışır. Ağdaki başka cihazlar erişemez.

**Kurulum kodu ne zaman sorulur?** Aynı bilgisayardan boş bir kurulum açıyorsan sorulmaz: kullanıcı adı ve parola yeter. Başka bir cihazdan bağlanıyorsan ya da hesap yokken kurulumda kayıt (proje, ajan token'ı) varsa sorulur. Kodun nasıl alınacağı: [Süper admin ve kurulum kodu](#admin).

> ⚠️ Kod sormamanın bir bedeli var. Hesabı açana kadar, yalnız boş kurulumda, bu bilgisayardaki başka bir program hesabı senden önce açabilir. Başka bir konteyner de buna dahildir. Kurulumdan hemen sonra hesabını aç. Kurulum yerine giriş ekranı gelirse [hesabı siz açmadıysanız](/yardim/sss#hesap-baskasi) adımlarını uygula.
>
> Kodsuz kurulumu kapatmak için `compose.yaml` içindeki `TABTAB_SETUP_OPEN_SOURCE` satırını sil (`./stack` ile yerel kurulumda `deploy/compose.local.yaml`), sonra `docker compose up -d` yaz (`./stack` ile `./stack up`). Portu `127.0.0.1` dışındaki bir adrese yayınlayacaksan bu satırı **mutlaka** sil. TLS kurulumunda bu satırı silmek kodsuz kurulumu kapatmaz: aynı bilgisayardan açılan boş kurulumda yine kod sorulmaz. TLS'te Caddy'nin 443 dinleyicisini ağa **açma**: oradan gelen her istek bu bilgisayardan sayılır ve boş kurulumda kod sorulmaz. Yerel ağın dinleyicisi 444'tür. Hazır ayarda ikisi de yalnız bu bilgisayara yayınlanır.

**E-posta neden yok?** TabTab yerel çalışır. E-postayla sıfırlama, giriş yolunu internete ve bir posta hesabına bağlardı. Onun yerine kurtarma anahtarı vardır.

## :archive: Yedek anahtarı (önerilir) {#yedek}

Yedek anahtarı yoksa TabTab yedek **almaz**. Bir kez ayarla.

1. Terminalde `age-keygen` komutunu çalıştır.
2. Çıkan **açık** anahtarı (`age1...`) TabTab klasöründeki `.env` dosyasına şöyle yaz: `TABTAB_BACKUP_PUBKEY=age1...`
3. **Gizli** anahtarı parola yöneticine kaydet.
4. Komutu yeniden çalıştır: `docker compose up -d --build`

> ⚠️ Gizli anahtarı kaybedersen yedekler açılamaz. Anahtar bir kez kaybolunca geri getirilemez.

Yedek her gün otomatik alınır. İstediğin an elle almak için `./stack backup` yaz. Kökteki kurulumda (`docker compose` ile kurduysan) şunu yaz:

```sh
docker compose exec tabtab node apps/server/dist/cli.js backup
```

Çıktıda `.full.age` ile biten bir dosya adı görürsün. Bu bir **tam yedek**.

**Yedekte ne var:**
- Bütün kayıtların.
- Yüklediğin dosyalar (ekler, görseller).

**Yedekte ne yok:**
- `.env` dosyası ve parolalar.
- TLS sertifikaları.
- Çapa günlüğü.
- Gizli yedek anahtarı.

> ⚠️ 1.1.0 ve öncesinde alınan yedeklerde yüklenen dosyalar **yoktur**. Yalnız kayıtlar vardır. Güncelledikten hemen sonra yeni bir tam yedek al.

> ⚠️ Yedekler TabTab'ın kendi diskinde durur. Disk bozulursa yedekler de gider. Arada bir yedek dosyasını başka bir yere kopyala: `docker compose cp tabtab:/backups/<dosya> .`

Yedek dosyasının adı üç türden biridir:
- `.full.age`: kayıtlar ve bütün dosyalar.
- `.partial.age`: kayıtlar ve sağlam olan dosyalar. Bazı dosyalar bozuk olduğu için eksiktir. Ekranda uyarı çıkar.
- `.db.age`: yalnız kayıtlar. Dosyalar çok büyükse ya da yedek alınamadıysa böyle olur.

Saklanan yedekler: son 3 gün, 1 hafta önceki ve 1 ay önceki. Yenisi gelince eskiler kendiliğinden silinir. Yedek klasörü bu yüzden kabaca 8 kat yer tutar (kayıtlar + dosyalar).

İki istisna var: en yeni tam yedek (`.full.age`) ve geri yüklemeden önce alınan `pre-restore-*` dosyaları kendiliğinden silinmez. İşin bitince `pre-restore-*` dosyalarını elle sil. TabTab'dan sildiğin bir veri, onu içeren yedekler silinene kadar yedeklerde kalır. İmzalı güncelleme başarısız olur ve geri dönüş de tamamlanamazsa şifresiz `pre-update-*.db` dosyası da kalır.

## :refresh-cw: Yedekten geri yükleme {#geri-yukleme}

Önce gizli yedek anahtarının dosyasını bul (örnek: `~/tabtab-backup.key`). Anahtar yoksa yedek açılamaz.

> ⚠️ Hesabın ele geçirildiği için geri yüklüyorsan **önce** aşağıdaki "Hesabın ele geçirildiyse" adımlarını oku. İlk adım geri yüklemeden öncedir.

**Kökteki kurulum (`docker compose`):**

Var olan verinin üzerine geri yüklerken yalnız `tabtab` servisini durdur, `docker compose down` kullanma. Her geri yüklemeden ve her yinelemeden önce `docker compose ps` ile `anchor` servisinin "Up" yazdığına bak; değilse `docker compose up -d anchor` yaz ve 1 dakika bekle.

```sh
docker compose stop tabtab
docker compose run --rm --no-deps -v "$HOME/tabtab-backup.key:/tmp/age-identity:ro" tabtab \
  node apps/server/dist/cli.js restore /backups/daily-YYYYMMDD.full.age --identity /tmp/age-identity
docker compose up -d
```

`YYYYMMDD` yerine yedeğin tarihini yaz. Docker "Address already in use" derse sunucu hâlâ çalışıyordur: önce `docker compose stop tabtab` ile durdur, sonra yinele.

**`./stack` ile kurduysan:**

```sh
./stack restore daily-YYYYMMDD.full.age --identity ~/tabtab-backup.key
```

macOS'ta çapa toplayıcıyı `deploy/host/KURULUM.md` ile kurduysan, geri yüklemeden önce `sudo launchctl print system/local.tabtab.anchor | head -n 12` ile yüklü olduğuna bak: çıktıda `watch paths` görünmeli (`state = not running` normaldir, tetiklenince çalışır).

> 💡 Linux'ta "permission denied" görürsen: anahtar dosyası yalnız senin kullanıcına açıktır, TabTab'ın kullanıcısı (10001) onu okuyamaz. Geri yüklemeden önce `sudo chown 10001 ~/tabtab-backup.key`, sonra `sudo chown "$USER" ~/tabtab-backup.key` yaz. macOS'ta buna gerek yok.

**TabTab "kayıp var" derse:** Yedek, şu anki kayıtlardan eskidir. Aradaki yeni kayıtlar gider. Bunu kabul ediyorsan komuta `--accept-loss` ekle.

**"İşaret yazılmadı" derse:** Şu anki veritabanı doğrulanamadı. Nedenini biliyorsan (örneğin disk bozuldu), sunucuyu açmadan komuta `--accept-loss --accept-unexplained` ekleyip yinele. Kökteki kurulumda yinelemeden önce yine `anchor` servisine bak (yukarıda). Nedenini bilmiyorsan dur ve önce incele.

**Yeni bir bilgisayara geri yükleme:**
1. TabTab klasörünü ve `.env` dosyasını yeni bilgisayara koy.
2. `docker compose build` yaz.
3. `docker compose run --rm init` yaz.
4. Yedek dosyasını bilgisayara kopyala ve yukarıdaki `run` komutuna şunu ekle: `-v "$PWD/<dosya>:/tmp/yedek.age:ro"`. Komutun sonunda `restore /tmp/yedek.age` yaz.
5. `docker compose up -d` yaz.

Sunucuyu geri yüklemeden önce başlattıysan `anchor_mismatch` hatası çıkar. İçinde veri yoksa şunları yaz, sonra baştan başla:

```sh
docker compose down
docker volume rm tabtab-single_tabtab-data tabtab-single_tabtab-anchor-spool tabtab-single_tabtab-anchors
```

Yedek hacmine (`tabtab-single_tabtab-backups`) dokunma.

Yanlış yedeği yüklediysen aynı adımlarla doğrusunu yükleyebilirsin; o yedekte bulunmayan kayıtların sayısı gösterilir ve onayın istenir. Çıktı isterse `--accept-unexplained` da eklenir.

**Bir dosya eksik çıkarsa:** Aynı dosyayı yeniden yükle. Dosya bozuksa önce diskteki halini kenara al. Kaynağı yoksa eski bir `.full.age` yedeğinden al: `age -d` ile aç, `unzip` ile içinden dosyayı çıkar. Sonraki yedek yine `full` olur.

**Geri yüklemeden sonra:**

- Yeniden giriş yaparsın.
- Şu anki veritabanı okunabiliyorsa, iptal ettiğin token ve sildiğin passkey kapalı kalır. Yeni parolan ise ancak o veritabanı doğrulanırsa geçer.
- Yedekten sonra oluşturduğun token ve passkey gelmez. Yenisini oluştur.
- Kurtarma anahtarın geçersiz olmuş olabilir. Konsol bunu söyler. Ayarlar > **Güvenlik**'ten yenisini oluştur.
- Token'lar duraklamış olabilir (yeni bilgisayarda ve çapa toplayıcı hiç çalışmadıysa hep böyledir). Ayarlar > **Ajanlar**'da tanıdıklarını **Devam** ile aç, tanımadığını iptal et.
- Çıktı "yedekteki parola geçerli" derse ve parolayı sonradan değiştirdiysen, ya da "Parola kapalı" derse `reset-password` çalıştır (komut: aşağıda, [Sorun giderme](#sorun-giderme) tablosunda).
- Onaylar, spec imzaları, git bağlantıları ve zamanlanmış işler yedekteki haline döner. Gözden geçir.
- Onay gerektiren bir iş passkey istiyorsa ve passkey'in yoksa Ayarlar > **Güvenlik**'ten ekle ya da onay kuralını değiştir.

> ⚠️ Daha önce yapılmış bir işi yeniden onaylama. İş iki kez yapılır.

**Hesabın ele geçirildiyse** sırayla dört adım:

**1. adım: parolayı kapat.** Komut eski parolayı ve kurtarma anahtarını hemen geçersiz kılar, bütün oturumları sonlandırır.

```sh
# Kökteki kurulum
docker compose exec tabtab node apps/server/dist/cli.js reset-password
# ./stack ile kurduysan
./stack reset-password
```

**2. adım: geri yükle.** `--accept-loss` gerekir, çünkü 1. adım yeni bir denetim kaydı yazar. Kökteki kurulumda önce `anchor` servisine bak (yukarıda):

```sh
docker compose stop tabtab
docker compose run --rm --no-deps -v "$HOME/tabtab-backup.key:/tmp/age-identity:ro" tabtab \
  node apps/server/dist/cli.js restore /backups/daily-YYYYMMDD.full.age --identity /tmp/age-identity --accept-loss
docker compose up -d
```

`./stack` ile kurduysan:

```sh
./stack restore daily-YYYYMMDD.full.age --identity ~/tabtab-backup.key --accept-loss
```

**3. adım: yeni kod üret ve 10 dakika içinde kullan.** 1. adımdaki komutu yeniden çalıştır. Çıkan kodu giriş ekranındaki "Parolamı unuttum" sayfasına yaz. Ardından gösterilen yeni kurtarma anahtarını sakla.

**4. adım: gözden geçir.** Önce passkey'leri kontrol et, tanımadığını sil. Saldırganın passkey'i varsa sen silene kadar giriş yapabilir. Sonra ajanlara ve token'lara bak, tanımadığını sil ya da iptal et. En son webhook'lu git bağlantısını yeniden kaydet.

> ⚠️ Geri yükleme 1. adımın kodunu geçersiz kılar. Kapalı parola, şu anki veritabanı okunabiliyorsa kapalı kalır. Okunamıyorsa ya da 1. adımı atladıysan, geçerli parola 3. adıma kadar çalışır.

**Eski sürümle geri yüklediysen:**

> ⚠️ **1.2.0 ve öncesinde bu korumalar yoktur.** O sürümle geri yüklediysen:

- `reset-password` ile yeni parola koy.
- İptal ettiğin ya da duraklattığın token'ları yeniden iptal et. Emin değilsen hepsini iptal edip yenisini üret.
- Sildiğin passkey'leri yeniden sil.
- Webhook kullanıyorsan git bağlantısını yeniden kaydet.
- Onay kurallarını sıkılaştırdıysan yeniden ayarla.
- Duraklattığın ajanları yeniden duraklat.

İmzalı güncelleme başarısız olup geri dönerse geri yüklemeyi güncellemeden önceki sürüm yapar. 1.2.0 ya da öncesinden güncellerken o geri dönüşte bu korumalar yoktur; yukarıdaki adımları uygula.

## :user-check: Passkey (isteğe bağlı) {#passkey}

Parola yeter. Passkey zorunlu değildir. İstersen Ayarlar > **Güvenlik**'ten eklersin.

## :plug: Claude'u bağla {#claude}

1. `http://localhost:7300/baslangic?s=ajan` adresini aç.
2. **Claude'u bağla** düğmesine bas.
3. Çıkan komutu kopyala ve terminale yapıştır.

Ayrıntı: [MCP bağlantısı](/yardim/mcp-baglantisi).

## :refresh-cw: Güncelleme {#guncelleme}

**Güncellemeden önce** (kökteki `docker compose` kurulumu):

1. Çalışan imajı ayrı bir adla sakla, çünkü güncelleme `:local` adını yeni imaja verir: `docker tag tabtab/tabtab:local tabtab/tabtab:onceki`
2. Yedek al: `docker compose exec tabtab node apps/server/dist/cli.js backup`
3. Çıktıda adı yazan dosyayı dışarı kopyala: `docker compose cp tabtab:/backups/<dosya> .` 1.2.0'ın ilk tam yedeği aynı günün `.db.age` dosyalarını siler, 1.1.0 ise `.full.age` yükleyemez.

**Güncelle:**

1. TabTab klasöründe depoyu güncelle: `git pull`
2. Şu komutu çalıştır:

```sh
docker compose up -d --build --remove-orphans
```

`--remove-orphans`, yeni sürümde olmayan eski runner konteynerini kaldırır. Kayıtlarını ve hacimleri silmez.

Kontrol et. Yalnız başlık satırı çıkmalı, altında konteyner olmamalı:

```sh
docker ps -a --filter label=com.docker.compose.project=tabtab-single --filter label=com.docker.compose.service=runner
```

Bir konteyner çıkarsa güncelleme komutunu `--remove-orphans` ile yeniden çalıştır. Yine çıkarsa ilk sütundaki kimlikle kaldır: `docker rm -f <kimlik>`. Hacimler silinmez.

Verilerin silinmez. Güncelledikten hemen sonra yine yedek al (yukarıdaki `backup` komutu). Dosya adı `.full.age` ile bitmeli ve `UYARI` çıkmamalı.

**Ajanların için iki değişiklik:**

- `save_work_summary` artık `write:issues` izni ister. Ajanının token'ında bu izin yoksa Ayarlar > Ajanlar ekranından izni olan yeni bir token üret.
- `get_agent_guide` aracı kalktı. Ajan dosyalarını projene kopyaladıysan bu aracı çağıran satırı sil.

### Eski token'ı iptal et (önerilir) {#eski-token}

Runner TabTab'dan kaldırıldı, ama ona verilen token geçerli kalır. **Claude'u bağla** komutunu eski runner konteyneri çalışırken kullandıysan komut aynı token'ı runner'a da yazdı. Bu token 365 gün geçerli olabilir ve bütün projelere erişebilir. Yeni token üretmek eskisini iptal etmez.

> ⚠️ Bu token, bu bilgisayardaki Claude Code'un da kullandığı token olabilir. Önce iptal edersen Claude Code'un bağlantısı kopar. Sırayı değiştirme.

1. Önce yukarıdaki gibi `--remove-orphans` ile güncelle. Güncellemeden önce bağlanırsan eski komut yeni token'ı da runner'a yazar.
2. **Claude'u bağla** adımını yeniden yap ([Claude'u bağla](#claude)). Claude Code'u yeniden başlat. Aynı ajanla bağlandığın başka bilgisayar varsa orada da yap.
3. Ayarlar > Ajanlar ekranında `claude-code` ajanının **eski** token'larının hepsini iptal et. Yalnız az önce oluşturduklarını bırak.

   Ayırt etmek için: liste en yeniden eskiye sıralıdır, en yeni token en üst satırdadır. **Claude'u bağla** adımında süreyi değiştirmediysen (1 yıl) **Bitiş** tarihi en geç olan da odur. Birden fazla bilgisayarda yeniden bağlandıysan en üstten o kadar satır yenidir.

Runner'a elle başka bir ajanın token'ını verdiysen o token'ı da iptal et. Runner'a hiç token verilmediyse bu bölüm gerekmez.

### Eski runner hacimlerini sil (isteğe bağlı) {#eski-hacimler}

Bu bölüm token iptalinden ayrıdır; hacimleri saklasan da [eski token'ı iptal et](#eski-token). TabTab bu hacimleri kendiliğinden silmez. TabTab'ın veritabanı ve dosyaları bu hacimlerde değildir; oturum geçmişinde kayıt metinlerinin kopyaları olabilir.

Silmeden önce bak (salt okunur):

```sh
docker run --rm --network none --entrypoint ls -v tabtab-single_runner-work:/w:ro tabtab/tabtab:local -la /w
```

Bir klasör görürsen içinde gönderilmemiş (push edilmemiş) kod olabilir. Önce onu sakla.

> ⚠️ Silme geri alınamaz.

```sh
docker volume rm tabtab-single_runner-state tabtab-single_runner-home tabtab-single_runner-work
```

Bilmen gerekenler:
- `runner-state` ajan token'ını tutar. Dosyayı silmek token'ı iptal etmez ([eski token'ı iptal et](#eski-token)).
- `runner-home` Claude girişini tutar. Silmek girişi yalnız bu bilgisayardan kaldırır. Claude hesabının ayarlarından o oturumu da kapat.
- `runner-home` git kimlik bilgisi de tutabilir. Tutuyorsa onu git sağlayıcında iptal et.
- `runner-home` Claude'un oturum geçmişini de tutabilir. İçinde kayıt metinleri ve kod parçaları olabilir.
- `.env` içinde `ANTHROPIC_API_KEY` varsa ve anahtarı başka yerde kullanmıyorsan Anthropic Console'da iptal et. Bu satırı ve `TABTAB_RUNNER_IMAGE` satırını `.env` dosyasından silebilirsin.
- Hacimleri silmezsen bu sırlar diskte kalır. Hacimleri yedekleme ve paylaşma.
- `docker compose down -v` bu üç hacmi artık silmez, çünkü tanımda yoklar.

### Elle kurulmuş launchd runner'ı {#eski-launchd}

Runner'ı macOS'ta launchd hizmeti olarak elle kurduysan hizmeti kaldır, token dosyasını sil ve token'ı iptal et. Eski örnek dosyadaki adlar şunlardı (değiştirdiysen kendi adlarını kullan):

- Hizmet adı: `com.tabtab.runner`
- Hizmet dosyası: `/Library/LaunchDaemons/com.tabtab.runner.plist`
- Token dosyası: `/Users/tabtab-agent/.tabtab-runner/agent.token`

### Eski sürüme dönmek {#eski-surum}

- Runner'ın kaldırılması veritabanını değiştirmez; tek başına ele alınınca yalnız imaj değiştirerek dönülür.
- Aynı sürüm kurtarma anahtarı için veritabanını değiştirir (`3700_recovery_key.sql`). 1.2.x'ten gelen kullanıcı "Veritabanı değiştiyse" adımlarını izler. Bu yüzden güncelleme öncesi yedek zorunludur.
- Eski sürüme dönersen ya da eski bir yedeği eski sürümle açarsan runner açık gelebilir. Yeni sürüm runner'ın kapalı durumunu korumaz, çünkü runner yoktur. O sürümde Ajanlar ekranından runner'ı kapat.

Sürüm notunda "veritabanı değişti" yazıyorsa aşağıdaki "veritabanı değiştiyse" adımlarını izle. Kurtarma anahtarını getiren sürümde veritabanı değişikliği vardır. 1.2.0 ve 1.2.1'de veritabanı değişikliği yok.

*Veritabanı değişmediyse:*

1. `.env` dosyasına şu satırı ekle: `TABTAB_IMAGE=tabtab/tabtab:onceki`
2. `docker compose up -d --no-build tabtab` yaz.
3. Hemen bir yedek al.

Güncellemeden sonra eklediğin kayıtlar ve dosyalar durur.

*Veritabanı değiştiyse:* Eski imaj yeni şemalı veritabanında **başlamaz**. Güncelleme öncesi yedeği eski imajla geri yüklersin.

> ⚠️ Güncellemeden sonra eklediğin kayıtlar ve dosyalar gider.

Gerekenler: güncellemeden önce sakladığın `tabtab/tabtab:onceki` imajı, dışarı kopyaladığın `.full.age` dosyası ve gizli yedek anahtarı. Aynı gün alınan yeni yedek aynı adı taşır; bu yüzden hacimdeki dosyayı değil, dışarı kopyaladığını kullan. Önce `docker image ls tabtab/tabtab:onceki` ile imajın durduğuna bak.

1. `.env` dosyasına şu satırı ekle: `TABTAB_IMAGE=tabtab/tabtab:onceki`
2. Yedeği bu imajla geri yükle. `<dosya>` yerine kopyaladığın dosyanın adını yaz. Önce `anchor` servisine bak ([Yedekten geri yükleme](#geri-yukleme)).

```sh
docker compose stop tabtab
docker compose run --rm --no-deps -v "$HOME/tabtab-backup.key:/tmp/age-identity:ro" -v "$PWD/<dosya>:/tmp/yedek.age:ro" tabtab \
  node apps/server/dist/cli.js restore /tmp/yedek.age --identity /tmp/age-identity --accept-loss
```

3. Başlat: `docker compose up -d --no-build`

Komut "İşaret yazılmadı" derse ya da Linux'ta "permission denied" görürsen [Yedekten geri yükleme](#geri-yukleme) bölümüne bak.

İki durumda da: eski sürümde kalmak istediğin sürece `.env` satırını silme, yoksa sonraki `docker compose up` yeni sürümü başlatır. Yeniden güncellemeden önce bu satırı sil.

## :wrench: Sorun giderme {#sorun-giderme}

| Ne oluyor | Ne yap |
|---|---|
| Sayfa açılmıyor | `docker compose ps` yaz. Hepsi listede olmalı ve durumu "Up" ile başlamalı. Değilse `docker compose up -d --build` komutunu yeniden çalıştır. |
| Parolamı unuttum | Giriş ekranındaki "Parolamı unuttum" sayfasına kurtarma anahtarını ve yeni parolanı yaz. Anahtar yoksa son çare: `docker compose exec tabtab node apps/server/dist/cli.js reset-password` çalıştır (`./stack` ile kurduysan `./stack tabtab reset-password`). Çıkan 8 kelimeyi giriş ekranındaki "Parolamı unuttum" sayfasına yaz. Kod 10 dakika geçerlidir ve bir kez kullanılır. Kurtarma anahtarı da geçersiz olur. Bu komut eski parolanı hemen kapatır; kodun süresi dolarsa yeniden çalıştır. |
| Kurulum kodu isteniyor | Sunucuda `docker compose exec tabtab cat /data/setup-code.txt` çalıştır (`./stack` ile kurduysan `./stack tabtab setup-code`). Çıkan kodu yaz. |
| Port 7300 dolu | Teknik ayrıntıdaki "Port" bölümüne bak. |
| Her şey karışık | `docker compose ps` yaz, sonra `http://localhost:7300/readyz` adresini aç. `ready` yazmıyorsa sorunlu kontrolün adını gösterir. `./stack` ile kurduysan `./stack tabtab doctor` yaz: salt okunur bir kontrol yapar, neyin eksik olduğunu yazar. |

:::details Teknik ayrıntı
### Port, TLS ve çapa {#port}

- **Port:** varsayılan `7300`. Değiştirmek için kökteki kurulumda `.env` dosyasına `TABTAB_PORT=7400` yaz, sonra `docker compose up -d`; adres `http://localhost:7400` olur. `./stack` ile kurduysan: `TABTAB_PORT=7400 TABTAB_LOCAL=1 ./stack up`.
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

Süper admin bir kez oluşur. Aynı bilgisayardan, boş kurulumda kod gerekmez. Başka bir cihazdan (TLS'te 444 dinleyicisinden bağlanman dahil), kodsuz kurulum kapatıldıysa ya da hesap yokken kurulumda kayıt varsa kurulum kodu gerekir. TLS'te 443 dinleyicisinden gelen istek ise her zaman bu bilgisayardan sayılır; onu ağa açma. Kökteki kurulumda: `docker compose exec tabtab cat /data/setup-code.txt`. `./stack` ile kurduysan: `./stack tabtab setup-code`. Kod veri hacminde `/data/setup-code.txt` dosyasındadır ve tek kullanımlıktır.

### Mimari {#mimari}

Yerel modda tek yığındır: sunucu, ön yüz ve çapa toplayıcı. Tüm veri adlandırılmış Docker hacimlerindedir. Ajanlar yalnız `/mcp` ve REST API'ye kendi token'larıyla bağlanır.

### Sertleştirilmiş macOS kurulumu {#colima}

İsteyen için: Colima, ayrı yönetici olmayan `tabtab-agent` kullanıcısı, `pf` ve ad kısıtlı CA ile `https://tabtab.home.arpa`. Adımlar ve geri alma komutları `deploy/host/KURULUM.md` dosyasındadır. Betikler `--dry-run` ile önce ne yapacağını yazar. Her adımda `./stack tabtab doctor` sıradaki adımı söyler.

### Telefon ve sertifika (CA) {#ca}

Telefonda kullanmak için TLS ve sabit yerel IP gerekir. Telefon için Caddy'nin 443 dinleyicisini ağa açma; yerel ağın dinleyicisi 444'tür. Kök sertifika Mac'te şöyle güvenilir yapılır:

```sh
security add-trusted-cert -r trustRoot -p ssl -k ~/Library/Keychains/login.keychain-db ~/tabtab-ca-root.crt
```

iOS'ta sertifikayı AirDrop ile gönder, Ayarlar > Genel > Hakkında > Sertifika Güven Ayarları'ndan tam güven ver. Parmak izi, CA üretirken yazdığın değerle aynı olmalıdır.

### İmzalı güncelleme ve geri yükleme {#imzali-guncelleme}

```sh
./stack tabtab update --image ghcr.io/<sahip>/<repo>/tabtab@sha256:<digest> --version <x.y.z>
./stack tabtab restore daily-YYYYMMDD.full.age --identity ~/tabtab-backup.key
```

Güncelleme sırası: imza doğrulama, bakım kipi, yedek, migration, sağlık denetimi. Hata olursa otomatik geri dönülür. Olay çapası yedekten ilerideyse `restore` önce uyarır. Kaybı bilerek kabul edersen `--accept-loss` ekle. Ayrıntı: [Yedekten geri yükleme](#geri-yukleme).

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

Sır dosyalarını `compose.override.yaml` içinde `tabtab` servisine `volumes: ["./secrets:/run/secrets/tabtab:ro"]` ile bağla (`chmod 600`). Sonra `docker compose up -d`. `./stack` ile kurduysan ayarları `release.env` dosyasına yaz, `./secrets:/run/secrets/tabtab:ro` satırını `tabtab` servisinin `volumes` listesine ekle (`deploy/compose.yaml`; `TABTAB_LOCAL=1` ile kurduysan `deploy/compose.local.yaml`), sonra kurarken kullandığın `./stack up` komutunu yeniden çalıştır. Dışarı yalnız bildirim başlığı ve bağlantısı gider. E-posta en fazla 10 dakikada bir özet olarak gelir.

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
