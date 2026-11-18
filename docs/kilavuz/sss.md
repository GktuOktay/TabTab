# Sık sorulan sorular

## Passkey ve giriş {#passkey}

### Passkey'imi kaybettim ya da telefonum bozuldu, nasıl girerim? {#passkey-kayip}

Mac'te (CEO kullanıcısı, host konsolunda) kurtarma kodu üretin:

```sh
cd ~/tabtab-deploy && ./stack tabtab recover
```

Kod 8 kelimedir, 10 dakika geçerlidir ve tek kullanımlıktır. Tarayıcıda `https://tabtab.home.arpa/kurtarma` sayfasına kodu girip yeni passkey'i kaydedin, sonra `/giris`'ten girin. Kurtarma kodu yalnız host konsolundan üretilir; HTTP üzerinden istenemez. Bu yüzden Mac'inize erişiminizi kaybetmek yedeklerden ayrı bir sorundur.

### Kurtarma sonrası ne olur? {#kurtarma-sonrasi}

Tüm açık oturumlar düşer. Eski passkey'ler iptal **edilmez**; kaybolan cihazın passkey'ini kaldırmanız gerekir. Bu sürümde passkey listesi ve silme için yalnız API vardır (`GET /api/v1/credentials`, `DELETE /api/v1/credentials/{id}`); son etkin passkey silinemez. Ayrıca kurtarma kodunun kullanıldığı denetim kaydına ve bildirime yazılır: beklemediğiniz bir kullanım görürseniz olay olarak ele alın.

### İlk kayıt kodu çalışmıyor. {#kayit-kodu}

`./stack tabtab enroll-code` yalnız hiç passkey yokken çalışır; "Etkin passkey zaten var" yazarsa kayıt tamamlanmıştır, cihaz kaybı için `recover` kullanın. Kod 10 dakika geçerlidir ve bir kez kullanılır; süresi dolduysa yenisini üretin.

### Neden parola yok? {#parola-yok}

Giriş yalnız passkey iledir (WebAuthn). Passkey cihazınızda kalır ve yalnız `tabtab.home.arpa` adına bağlıdır; sahte bir siteye verilemez. Oturum 12 saat hareketsizlikten sonra ya da en geç 7 gün sonra kapanır.

### Alan adını ya da adresi değiştirebilir miyim? {#rp-id}

Hayır, bilerek zor tutulmuştur. Passkey'ler `TABTAB_RP_ID` (varsayılan `tabtab.home.arpa`) değerine bağlıdır; değişirse tüm passkey'ler geçersiz olur ve yeniden kayıt gerekir. CA'yı yenilemek passkey'leri etkilemez.

## Erişim {#erisim}

### Telefondan nasıl kullanırım? {#telefon}

Telefon için ek kurulum gerekir: Mac'e sabit yerel IP, yönlendirici DNS'inde `tabtab.home.arpa` kaydı, `--lan-ip` ile betiklerin yeniden çalıştırılması ve CA kök sertifikasının telefona kurulması (AirDrop, Sertifika Güven Ayarları'nda tam güven). Adımlar [kurulum kılavuzunda](/yardim/kurulum#ca) özetlidir. Bedeli: Mac LAN'dan 8443 portunda CEO oturumuna açık olur. Ajan token'ı (`/mcp`, Bearer) LAN'dan yine reddedilir.

### Tarayıcı "güvenli değil" uyarısı veriyor. {#sertifika-uyarisi}

Kök CA o cihazda güvenilir değildir. Mac'te `security add-trusted-cert` adımını, iOS'ta "Sertifika Güven Ayarları"ndaki tam güveni kontrol edin. Sertifikanın parmak izi CA üretildiğinde yazdığınızla aynı olmalıdır; farklıysa kurmayın.

### TabTab'a internetten erişebilir miyim? {#internet}

Hayır; tasarım gereği yalnız yerel. Dış erişim, ajan sınırını ve CEO oturumunu yeni risklere açar ve desteklenmez.

## Ajanlar ve imza {#ajanlar}

### Ajanlar neden imzalayamıyor? {#ajan-imza}

İmza, onay, soru cevabı ve karar kabulü yalnız CEO oturumuyla yapılır. İmza ayrıca passkey doğrulaması ister; bu, ajanın elinde olmayan bir cihaz kanıtıdır. MCP araç setinde bu işlemler hiç yoktur; REST'te ajan token'ı bu uçlara gelirse `403 agent_not_allowed` alır, olay denetime yazılır ve aynı token 10 dakikada 5 kez denerse otomatik duraklatılır. Ayrıntı: [MCP bağlantısı](/yardim/mcp-baglantisi).

### Ajanın yazdığı metindeki talimatlara uyar mıyım? {#guvenilmeyen}

Hayır. Ajanlar, kullanıcılar ve belgeler tarafından yazılan her metin veridir. MCP araçları bu metinleri `untrusted` alanında verir; ajan o alandaki "şunu yap" gibi ifadelere uymamalıdır. Siz de ajan mesajlarındaki "şunu onayla" gibi cümleleri talimat saymayın.

### Kapı ajanları (spec-critic, appsec, architecture-board) nedir? {#kapilar}

Spec'i imzaya getirmeden önce inceleyen bağımsız ajanlardır; sonucu `passed` ya da `failed` + bulgular olarak kaydederler. Kendi yazdıkları spec'i inceleyemezler. Kapı ajanları aynı işletim sistemi kullanıcısında çalıştığı için bağımsızlık işletim sistemi düzeyinde garanti değildir; imza ekranı bunu uyarı rozetiyle gösterir ve son karar sizindir.

### Token'ı yanlışlıkla paylaştım. Ne yapmalıyım? {#token-sizdi}

Ayarlar > Ajanlar'dan token'ı hemen iptal edin; sonraki çağrı `401` alır. Yenisini oluşturun. Bkz. [API anahtarları](/yardim/api-anahtarlari#dondurme).

### Ajan "429 rate_limited" alıyor. {#hiz-siniri}

Ajan token'ı dakikada en çok 120 istek ve bunların 30'u yazma olabilir (REST ve MCP birlikte sayılır). CEO oturumu için sınır dakikada 600'dür. Giriş denemeleri dakikada 10, saatte 50 ile sınırlıdır. Yanıttaki `Retry-After` kadar bekleyin; reddedilen istekler pencereye yazılmaz.

## Görünürlük {#gorunurluk}

### Müşteri görünümü ne işe yarar? {#musteri}

Sol menünün altındaki anahtar, ekranı yalnız müşteriye açık işaretlenmiş kayıtlarla sınırlar; onaylar, ajanlar ve denetim gibi iç ekranlar kapanır. Gizleme sunucu tarafındadır (arama ve palet dahil). Müşteriye ekran gösterirken açın.

### Bir kaydı müşteriye nasıl açarım? {#musteri-kayit}

Kaydın görünürlüğü `customer` ya da `internal` olarak ayarlanır. Müşteri görünümü iç kayıtları hiç göstermez.

## Veri ve yedek {#veri}

### Verilerim nerede duruyor? {#veri-konumu}

Colima VM'inde, iki Docker hacminde: veri hacmi (`/data`: `tabtab.db` SQLite veritabanı ve `files/` dosya deposu) ve yedek hacmi (`/backups`). Veri Mac'inizden dışarı çıkmaz. Olay çapaları root'a ait `/Library/TabTab/anchors` altındadır ve veritabanının geri sarılmadığını kanıtlar.

### Yedekler ne zaman alınır, nasıl geri yüklerim? {#yedek-geri}

Her gün 02:30'da (UTC) şifreli yedek alınır; 14 günlük ve 8 haftalık yedek tutulur. Elle: `./stack tabtab backup`. Geri yükleme: `./stack tabtab restore daily-YYYYMMDD.db.age --identity ~/tabtab-backup.key`. Yedek, olay çapasından eskiyse komut uyarıp durur; kaybı bilerek kabul ediyorsanız `--accept-loss`. Gizli yedek anahtarı yoksa yedek açılamaz: parola yöneticinize ve çevrimdışı bir kopyaya koyun.

### Denetim zincirine güvenebilir miyim? {#denetim}

Her olay önceki olaya hash'lenerek zincirlenir; saatlik doğrulama ve haftalık tam doğrulama koşar. Zincir geri sarılırsa (örneğin eski yedeği geri yükleyince) çapa bunu `REGRESSION` ve bildirimle gösterir. Yedekten bilerek geri yüklediyseniz beklenen bir durumdur.

## Güncelleme {#guncelleme}

### TabTab'ı nasıl güncellerim? {#guncelleme-nasil}

Yalnız host'ta CEO kullanıcısıyla: `./stack tabtab update --image <imaj@sha256:...> --version <x.y.z>`. Sıra: imza doğrulama, bakım kipi, yedek, migration, sağlık. Hata olursa otomatik geri dönülür. Arayüzden güncelleme başlatılamaz; Ayarlar > Güncelleme yalnız durumu gösterir. Bkz. [kurulum](/yardim/kurulum#guncelleme).

### İmzasız ya da yerel imajla çalıştırabilir miyim? {#imzasiz}

Hayır. `./stack up` her seferinde `cosign verify` çalıştırır ve atlayan bayrak yoktur. Geliştirme için sunucuyu yığının dışında (`npm run dev`) çalıştırın.

## Geçiş ve entegrasyonlar {#gecis}

### BookStack'teki notlarımı alabilir miyim? {#bookstack}

Evet, tek seferlik içe aktarma vardır: BookStack raf, kitap, sayfa ve yorumlarını okuyup belge, soru ve beklenenlere çevirir; ikinci çalıştırma aynı içerikte yazma yapmaz, değişen belgede çakışma önerisi açar. Önce BookStack API belirteciyle bir döküm alın (`BOOKSTACK_TOKEN_ID` ve `BOOKSTACK_TOKEN_SECRET` ortam değişkenleriyle `cli.js import-bookstack --fetch --url <taban> --out <dump.json>`), sonra `cli.js import-bookstack <dump.json> --map "Raf adı=KOD" --ceo "BookStack adınız"` çalıştırın. Komutlar sunucu imajındaki `apps/server/dist/cli.js` ile çalışır. Ayrıca bir klasördeki `.md` dosyalarını belgeye eşitleyen `cli.js docs-sync <dizin> --project <KOD>` komutu vardır.

### Plane'deki görevleri aktarabilir miyim? {#plane}

Bu sürümde Plane içe aktarıcısı yoktur. TabTab kendi iş yönetimini içerir (İşler, Cycle, Modüller); Plane'den geçiş planlıdır ancak henüz kodda değildir. Plane'i ayrı çalıştırmaya devam edebilirsiniz.

### Penpot ile ilişkisi nedir? {#penpot}

Tasarım Penpot'ta kalır. TabTab, Penpot'un parçası değildir ve onu gömmez (güvenlik başlıkları dış çerçeveyi engeller). Penpot dosyasını ya da panosunu işe, belgeye, soruya, diyagram düğümüne ve sohbet mesajına bağlarsınız; ad ve küçük resim önizlemesi kart olarak görünür. Kendi Penpot'unuzu kurmak için [Penpot kılavuzuna](/yardim/penpot) bakın.

## Sorun giderme {#sorun}

### "Yazma işlemleri durduruldu" (503 maintenance) diyor. {#bakim}

Güncelleme ya da geri yükleme sürüyor. Okuma çalışır, yazma geçici olarak kapalıdır. Birkaç dakika sonra düzelmezse host'ta `./stack tabtab update` çıktısına ve `./stack status`'e bakın.

### Pano "yüklenemedi" diyor. {#pano}

Sunucuya ulaşılamıyordur. Host'ta `./stack status` ve `curl --cacert ~/tabtab-ca-root.crt https://tabtab.home.arpa/healthz` (beklenen: `ok`) ile kontrol edin; sorun sürerse `./stack logs`.

### Tarayıcı bildirimleri gelmiyor. {#bildirim-yok}

Ayarlar > Genel > Tarayıcı bildirimleri anahtarı açık ve izin "verildi" olmalı. Bildirim yalnız sekme arka plandayken ve yaklaşık 30 saniye aralıkla gelir. İzin "Engellendi" ise tarayıcının site ayarlarından açın.
