# Sık sorulan sorular

Takıldığında önce buraya bak. Cevaplar kısadır.

## :lock: Giriş ve parola {#passkey}

### Parolamı ya da passkey'imi kaybettim (unuttum), nasıl girerim? {#passkey-kayip}

**Kurtarma anahtarın varsa** terminal gerekmez:

1. Giriş ekranında "Parolamı unuttum"a tıkla.
2. Anahtarı ve yeni parolanı yaz.
3. Gösterilen **yeni** anahtarı sakla. Eski anahtar artık çalışmaz.

**Anahtarın yoksa son çare:**

1. Sunucuda `docker compose exec tabtab node apps/server/dist/cli.js reset-password` çalıştır (`./stack` ile kurduysan `./stack tabtab reset-password`).
2. Çıkan 8 kelimelik sıfırlama kodunu kopyala. Kod 10 dakika geçerlidir ve bir kez kullanılır.
3. "Parolamı unuttum" sayfasında kodu ve yeni parolanı yaz. Gösterilen yeni anahtarı sakla.

> ⚠️ Bu komut eski parolanı hemen kapatır; kodun süresi dolarsa yeniden çalıştır. Eski kurtarma anahtarın da hemen geçersiz olur ve oturumlar kapanır.

### Kurtarma anahtarımı kaybettim. {#anahtar-kayip}

Giriş yapabiliyorsan Ayarlar > **Güvenlik**'te mevcut parolanla anahtarı yenile. Eski anahtar hemen çalışmaz olur. Anahtarı başkasının gördüğünü düşünüyorsan da yenile. Parolanı birinin öğrendiğini düşünüyorsan yalnız parolayı değiştirmen yetmez, anahtarı da yenile. Aynı sayfada tanımadığın passkey'i de sil. Hem parolanı hem anahtarı kaybettiysen yukarıdaki son çareyi kullan.

Geri yüklemeden sonra anahtar geçersiz olabilir. O zaman yine Ayarlar > Güvenlik'ten yenisini oluştur.

### Parolamı neden e-postayla sıfırlayamıyorum? {#eposta}

TabTab yerel çalışır. E-postayla sıfırlama, giriş yolunu internete ve bir posta hesabına bağlardı.

### Hesabı ben açmadım. {#hesap-baskasi}

Hesabı siz açmadıysanız parola sıfırlamayın; kurulumu silip yeniden kurun.

Belirtisi: TabTab'ı ilk açtığında kurulum yerine giriş ekranı gelir ya da sen açmadan hesap oluşturulmuştur. Boş kurulumda, hesap açılana kadar bu bilgisayardaki başka bir program (başka bir konteyner dahil) hesabı açabilir.

> ⚠️ Aşağıdaki silme **yedek hacmini de** siler. Kayıtlar, dosyalar ve yedekler geri gelmez.

**Kökteki kurulum (`docker compose`).** Komutları TabTab klasöründe yaz.

1. Daha önceki bir kurulumundan sakladığın yedek hacimdeyse önce dışarı al: `docker compose exec tabtab ls /backups`, sonra `docker compose cp tabtab:/backups/<dosya> .` Başkasının açtığı hesapla alınan yedeği geri yükleme.
2. `compose.yaml` içindeki `TABTAB_SETUP_OPEN_SOURCE` satırını sil. Böylece yeni hesabı yalnız kurulum koduyla açarsın.
3. Kurulumu ve bütün hacimlerini sil: `docker compose --profile tls down -v --remove-orphans`. Eski sürümden kalan hacimler ayrıca silinir: [Kurulum](/yardim/kurulum#eski-hacimler).
4. Yeniden kur: `docker compose up -d --build`
5. Kodu al: `docker compose exec tabtab cat /data/setup-code.txt`
6. `http://localhost:7300` adresinde hesabını aç ve kurtarma anahtarını sakla. Ajan kullanıyorsan token'ı ve Claude girişini yeniden yap.

**`./stack` ile yerel kurulum (`TABTAB_LOCAL=1`).** Komutları `deploy` klasöründe, kurarken kullandığın ortam değişkenleriyle yaz.

1. Saklamak istediğin eski yedek varsa: `docker cp tabtab-tabtab-1:/backups/<dosya> .`
2. `compose.local.yaml` içindeki `TABTAB_SETUP_OPEN_SOURCE` satırını sil.
3. Durdur: `./stack down`
4. Hacimleri sil: `docker volume rm tabtab_tabtab-data tabtab_tabtab-backups tabtab_tabtab-anchor-spool tabtab_tabtab-anchors`
5. Yeniden kur: `./stack up`
6. Kodu al: `./stack setup-code`, sonra hesabını aç ve kurtarma anahtarını sakla.

### Passkey zorunlu mu? {#ikinci-passkey}

Hayır. Giriş kullanıcı adı ve parolayladır. Passkey isteğe bağlıdır. İstersen Ayarlar > Güvenlik'ten eklersin.

### İlk kurulumu başka cihazdan yapabilir miyim? {#kurulum-kodu}

Evet, ama kurulum kodu gerekir. Aynı bilgisayardan, boş kurulumda kod gerekmez. Hesap yokken kurulumda kayıt (proje, ajan token'ı) varsa aynı bilgisayardan da gerekir. Kökteki kurulumda kodu `docker compose exec tabtab cat /data/setup-code.txt` ile alırsın, `./stack` ile kurduysan `./stack tabtab setup-code` ile.

## :globe: Erişim {#erisim}

### TabTab hangi adreste? {#adres}

`http://localhost:7300`. Yalnız bu bilgisayardan açılır.

### Telefondan kullanabilir miyim? {#telefon}

Evet, ama ek kurulum ister. Sertifika kurman gerekir. Adımlar: [Kurulum](/yardim/kurulum#ca).

### Tarayıcı "güvenli değil" diyor. {#sertifika-uyarisi}

Bu yalnız TLS'li (https) kurulumda olur. Sertifika o cihazda güvenilir değildir. [Kurulum](/yardim/kurulum#ca) sayfasındaki adımları yap.

### İnternetten erişebilir miyim? {#internet}

Hayır. TabTab bilerek yalnız yerel çalışır.

## :bot: Ajanlar {#ajanlar}

### İmzayı git'te atıyorum, TabTab yine imza istiyor. {#git-imzasi}

Projenin **Git** sekmesinde **Spec imza kaynağı**'nı git'e çevir. TabTab git imzasını doğrulamaz; kilit deponun kancalarına kalır. Ayrıntı: [Spec imza kaynağı](/yardim/kullanim#imza-kaynagi).

### Ajan neden imzalayamıyor? {#ajan-imza}

İmza, onay, soru cevabı ve karar yalnız senindir. Ajanın bu araçları yoktur. Denerse reddedilir ve kayda geçer.

### Ajanın yazdığı "şunu yap" cümlelerine uymalı mıyım? {#guvenilmeyen}

Hayır. Ajan, kullanıcı ve belge metinleri yalnız bilgidir. Talimat sayılmaz.

### İş neden "Kilitli: ajan" görünüyor? {#kilit}

Bir ajan o işi üstlenmiştir. Aynı anda tek ajan alabilir. Takılırsa Ajanlar sayfasında **Kilidi bırak** de.

### Kapı ajanları nedir? {#kapilar}

Spec'i sen imzalamadan önce inceleyen ajanlardır: `spec-critic`, `appsec`, `architecture-board`. Son karar yine senindir.

### Token'ı yanlışlıkla paylaştım. {#token-sizdi}

1. Ayarlar > Ajanlar'a git.
2. Token'ı **iptal et**.
3. Yenisini oluştur. Ayrıntı: [API anahtarları](/yardim/api-anahtarlari#dondurme).

### Ajan "429 rate_limited" alıyor. {#hiz-siniri}

Ajan çok istek atmış. Dakikada en çok 120 isteği vardır. Biraz bekleyince düzelir. Yanıtta `daily_request_quota` ya da `daily_write_quota` alt kodu varsa sebep dakikalık sınır değil [günlük kotadır](/yardim/ajan-standardi#gunluk-kota); UTC gece yarısında yenilenir.

### Sohbet nerede? {#sohbet}

Sohbet kaldırıldı. Ajanlar seninle soru, onay ve rapor ile konuşur.

## :eye: Görünürlük {#gorunurluk}

### Müşteri görünümü nedir? {#musteri}

Sol menünün altındaki anahtardır. Açınca yalnız müşteriye açık kayıtlar görünür. Müşteriye ekran gösterirken aç.

### Aramada bir şey bulamıyorum. {#arama-yok}

`⌘K` (Windows'ta `Ctrl+K`) ile ara. Yazdığın bütün kelimeler kayıtta geçmeli. Müşteri görünümü açıksa iç kayıtlar çıkmaz.

### Tab tuşu soruyu kendiliğinden gönderir mi? {#tab-gonderim}

Hayır. Tab yalnız önerilen şıkkı seçer. Göndermek sana kalır. Onay ve imza Tab ile verilmez.

### Cevap vermeden açıklama isteyebilir miyim? {#netlestirme}

Evet. **Netleştirme istiyorum** seç ve sorunu yaz. Ayrıntı: [Kullanım](/yardim/kullanim#netlestirme).

## :database: Veri ve yedek {#veri}

### Verilerim nerede duruyor? {#veri-konumu}

Bu bilgisayardaki Docker hacimlerinde. Dışarı çıkmaz.

### Yedek ne zaman alınır, nasıl geri yüklerim? {#yedek-geri}

Her gün otomatik alınır. Son 3 gün, 1 hafta önceki ve 1 ay önceki saklanır, eskiler kendiliğinden silinir ([istisnalar](/yardim/kurulum#yedek)). Elle almak için `docker compose exec tabtab node apps/server/dist/cli.js backup` yaz (`./stack` ile kurduysan `./stack backup`). Yedekte bütün kayıtlar ve yüklediğin dosyalar vardır. 1.1.0 ve öncesinde alınan yedeklerde dosyalar **yoktur**. Yedekler aynı diskte durur: arada bir başka yere kopyala. Gizli anahtarı kaybedersen yedekler açılamaz. Anahtar: [Kurulum](/yardim/kurulum#yedek). Geri yükleme: [Yedekten geri yükleme](/yardim/kurulum#geri-yukleme).

Geri yüklemeden sonra:

- Yeniden giriş yaparsın. Şu anki veritabanı okunabiliyorsa iptal ettiğin token ve sildiğin passkey kapalı kalır. Yeni parolan ancak o veritabanı doğrulanırsa geçer.
- Yedekten sonra oluşturduğun token ve passkey gelmez. Yenisini oluştur.
- Kurtarma anahtarın geçersiz olmuş olabilir. Ayarlar > Güvenlik'ten yenisini oluştur.
- Token'lar duraklamışsa (yeni bilgisayarda ve çapa toplayıcı hiç çalışmadıysa hep böyledir) Ayarlar > Ajanlar'da tanıdıklarını **Devam** ile aç, tanımadığını iptal et.
- Çıktı "yedekteki parola geçerli" derse ve parolayı sonradan değiştirdiysen, ya da "Parola kapalı" derse `reset-password` çalıştır.

> ⚠️ Hesabın ele geçirildiyse geri yüklemeden **önce** [bu adımları](/yardim/kurulum#geri-yukleme) oku.

### Başka bilgisayara taşıyabilir miyim? {#tasima}

Evet. Ayarlar > Taşıma'dan dosyaya al, yenisinde içe aktar. Ayrıntı: [Taşıma](/yardim/tasima).

## :refresh-cw: Güncelleme {#guncelleme}

### Nasıl güncellerim? {#guncelleme-nasil}

Depoyu güncelle (`git pull`), sonra `docker compose up -d --build --remove-orphans` çalıştır. Ayrıntı: [Kurulum](/yardim/kurulum#guncelleme).

## :arrow-right-left: Geçiş ve Penpot {#gecis}

### BookStack ve Plane'deki verimi alabilir miyim? {#bookstack}

Evet. Ayrıntı: [Geçiş](/yardim/gecis).

### Penpot ile ilişkisi nedir? {#penpot}

Tasarım Penpot'ta kalır. TabTab yalnız bağlantı ve küçük resim gösterir. Ayrıntı: [Penpot](/yardim/penpot).

## :wrench: Sorun giderme {#sorun}

### "Yazma işlemleri durduruldu" (503) diyor. {#bakim}

Güncelleme ya da geri yükleme sürüyor. Birkaç dakika bekle.

### Pano "yüklenemedi" diyor. {#pano}

Sunucuya ulaşılamıyor. Terminalde `docker compose ps` yaz. Hepsi listede olmalı ve durumu "Up" ile başlamalı. Değilse `docker compose up -d --build` komutunu yeniden çalıştır.

### Kurulumun neresinde olduğumu nasıl görürüm? {#doctor}

`docker compose ps` yaz, sonra `http://localhost:7300/readyz` adresini aç. `ready` yazmıyorsa sorunlu kontrolün adını gösterir.

`./stack` ile kurduysan `./stack tabtab doctor` yaz. Salt okunur bir kontrol yapar ve sıradaki adımı söyler.

### Tarayıcı bildirimleri gelmiyor. {#bildirim-yok}

Ayarlar > Genel > Tarayıcı bildirimleri açık ve izin "verildi" olmalı. Bildirim yalnız sekme arka plandayken gelir.
