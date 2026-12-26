# Sık sorulan sorular

Takıldığında önce buraya bak. Cevaplar kısadır.

## :lock: Giriş ve parola {#passkey}

### Parolamı ya da passkey'imi kaybettim (unuttum), nasıl girerim? {#passkey-kayip}

1. Sunucuda `docker compose exec tabtab node apps/server/dist/cli.js reset-password` çalıştır (`./stack` ile kurduysan `./stack tabtab reset-password`).
2. Çıkan 8 kelimelik kodu kopyala. Kod 10 dakika geçerlidir.
3. Giriş ekranında "Parolamı unuttum"a tıkla. Kodu ve yeni parolanı yaz.

> ⚠️ Bu komut eski parolanı hemen kapatır; kodun süresi dolarsa yeniden çalıştır.

### Passkey zorunlu mu? {#ikinci-passkey}

Hayır. Giriş kullanıcı adı ve parolayladır. Passkey isteğe bağlıdır. İstersen Ayarlar > Güvenlik'ten eklersin.

### İlk kurulumu başka cihazdan yapabilir miyim? {#kurulum-kodu}

Evet, ama kurulum kodu gerekir. Docker kurulumunda aynı makineden kurarken de gerekir. Kökteki kurulumda kodu `docker compose exec tabtab cat /data/setup-code.txt` ile alırsın, `./stack` ile kurduysan `./stack tabtab setup-code` ile.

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

Ajan çok istek atmış. Dakikada en çok 120 isteği vardır. Biraz bekleyince düzelir.

### Runner nedir? {#runner}

Runner, sen yokken ajanları çalıştıran isteğe bağlı parçadır. Varsayılan olarak kapalıdır. Kurulum: [Runner](/yardim/runner).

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
- Token'lar duraklamışsa (yeni bilgisayarda ve çapa toplayıcı hiç çalışmadıysa hep böyledir) Ayarlar > Ajanlar'da tanıdıklarını **Devam** ile aç, tanımadığını iptal et.
- Çıktı "yedekteki parola geçerli" derse ve parolayı sonradan değiştirdiysen, ya da "Parola kapalı" derse `reset-password` çalıştır.

> ⚠️ Hesabın ele geçirildiyse geri yüklemeden **önce** [bu adımları](/yardim/kurulum#geri-yukleme) oku.

### Başka bilgisayara taşıyabilir miyim? {#tasima}

Evet. Ayarlar > Taşıma'dan dosyaya al, yenisinde içe aktar. Ayrıntı: [Taşıma](/yardim/tasima).

## :refresh-cw: Güncelleme {#guncelleme}

### Nasıl güncellerim? {#guncelleme-nasil}

Depoyu güncelle (`git pull`), sonra `docker compose up -d --build` çalıştır. Ayrıntı: [Kurulum](/yardim/kurulum#guncelleme).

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
