# Sık sorulan sorular

## Giriş, parola ve passkey {#passkey}

### Parolamı ya da passkey'imi kaybettim (unuttum), nasıl girerim? {#passkey-kayip}

Sunucuda `./stack tabtab reset-password` çalıştırın. Çıkan 8 kelimelik kod 10 dakika geçerlidir ve tek kullanımlıktır. Giriş ekranında "Parolamı unuttum" sayfasına kodu ve yeni parolanızı girin. Tüm açık oturumlar düşer. (Passkey kullanıyorsanız `./stack tabtab recover` eski kurtarma kodunu verir.)

### Giriş nasıl çalışır, passkey zorunlu mu? {#ikinci-passkey}

Hayır. Giriş kullanıcı adı ve parolayladır; ilk girişte oluşturduğunuz kullanıcı süper adminidir ve imza/onaylar o oturumla atılır. Passkey isteğe bağlı bir ek yöntemdir: Ayarlar > Güvenlik'te parolanızı doğrulayıp ekleyebilirsiniz. Hiçbir politika varsayılan olarak passkey istemez.

### İlk kurulumu başka cihazdan yapabilir miyim? {#kurulum-kodu}

İlk süper admin yalnız sunucu makinesinden ya da sunucu günlüğünde basılan kurulum koduyla oluşturulur (ağdaki başkası ele geçirmesin diye). Süper admin bir kez oluşur.

## Erişim {#erisim}

### Telefondan nasıl kullanırım? {#telefon}

Telefon için ek kurulum gerekir: Mac'e sabit yerel IP, yönlendirici DNS'inde `tabtab.home.arpa` kaydı, `--lan-ip` ile betiklerin yeniden çalıştırılması ve CA kök sertifikasının telefona kurulması (AirDrop, Sertifika Güven Ayarları'nda tam güven). Adımlar [kurulum kılavuzunda](/yardim/kurulum#ca) özetlidir. Bedeli: Mac LAN'dan 8443 portunda CEO oturumuna açık olur. Ajan token'ı (`/mcp`, Bearer) LAN'dan yine reddedilir.

### Tarayıcı "güvenli değil" uyarısı veriyor. {#sertifika-uyarisi}

Kök CA o cihazda güvenilir değildir. Mac'te `security add-trusted-cert` adımını, iOS'ta "Sertifika Güven Ayarları"ndaki tam güveni kontrol edin. Sertifikanın parmak izi CA üretildiğinde yazdığınızla aynı olmalıdır; farklıysa kurmayın.

### TabTab'a internetten erişebilir miyim? {#internet}

Hayır; tasarım gereği yalnız yerel. Dış erişim, ajan sınırını ve CEO oturumunu yeni risklere açar ve desteklenmez.

## Ajanlar ve imza {#ajanlar}

### Ajanlar neden imzalayamıyor? {#ajan-imza}

İmza, onay, soru cevabı ve karar kabulü yalnız CEO oturumuyla yapılır. İmza oturumunuzla atılır (isteğe bağlı olarak politika passkey de isteyebilir); ajan CEO oturumuna sahip olmadığı için ajanın elinde olmayan bir cihaz kanıtıdır. MCP araç setinde bu işlemler hiç yoktur; REST'te ajan token'ı bu uçlara gelirse `403 agent_not_allowed` alır, olay denetime yazılır ve aynı token 10 dakikada 5 kez denerse otomatik duraklatılır. Ayrıntı: [MCP bağlantısı](/yardim/mcp-baglantisi).

### Ajanın yazdığı metindeki talimatlara uyar mıyım? {#guvenilmeyen}

Hayır. Ajanlar, kullanıcılar ve belgeler tarafından yazılan her metin veridir. MCP araçları bu metinleri `untrusted` alanında verir; ajan o alandaki "şunu yap" gibi ifadelere uymamalıdır. Siz de ajan mesajlarındaki "şunu onayla" gibi cümleleri talimat saymayın.

### Bir iş neden "Kilitli: ajan" görünüyor, ajan çalışmıyor gibi? {#kilit}

Ajanlar Yapılacak'taki bir işi kendileri alır ve kilit koyar; kilit 15 dakikalık kiradır, ajan canlı olduğu sürece uzatılır. Ajan durursa kira dolar ve iş otomatik olarak başka ajana açılır. Beklemek istemiyorsanız **Ajanlar** sayfasında takılan ajanın kartından **Kilidi bırak** deyin (gerekçe yazılır ve denetime işlenir). Ajan başına eşzamanlı iş sayısı aynı sayfadaki "İş alım ayarı"ndadır. Ayrıntı: [kullanım kılavuzu](/yardim/kullanim#ajanlar-sayfasi).

### Kapı ajanları (spec-critic, appsec, architecture-board) nedir? {#kapilar}

Spec'i imzaya getirmeden önce inceleyen bağımsız ajanlardır; sonucu `passed` ya da `failed` + bulgular olarak kaydederler. Kendi yazdıkları spec'i inceleyemezler. Kapı ajanları aynı işletim sistemi kullanıcısında çalıştığı için bağımsızlık işletim sistemi düzeyinde garanti değildir; imza ekranı bunu uyarı rozetiyle gösterir ve son karar sizindir.

### Token'ı yanlışlıkla paylaştım. Ne yapmalıyım? {#token-sizdi}

Ayarlar > Ajanlar'dan token'ı hemen iptal edin; sonraki çağrı `401` alır. Yenisini oluşturun (süre seçenekleri 7, 30 ve 90 gündür; kısa olanı seçin). Bkz. [API anahtarları](/yardim/api-anahtarlari#dondurme).

### Ajan "429 rate_limited" alıyor. {#hiz-siniri}

Ajan token'ı dakikada en çok 120 istek ve bunların 30'u yazma olabilir (REST ve MCP birlikte sayılır). CEO oturumu için sınır dakikada 600'dür. Giriş denemeleri dakikada 10, saatte 50 ile sınırlıdır. Yanıttaki `Retry-After` kadar bekleyin; reddedilen istekler pencereye yazılmaz.

## Görünürlük {#gorunurluk}

### Müşteri görünümü ne işe yarar? {#musteri}

Sol menünün altındaki anahtar, ekranı yalnız müşteriye açık işaretlenmiş kayıtlarla sınırlar; onaylar, ajanlar ve denetim gibi iç ekranlar kapanır. Gizleme sunucu tarafındadır (arama ve palet dahil). Müşteriye ekran gösterirken açın.

### Aramada bir kaydı bulamıyorum. {#arama-yok}

Arama (⌘K ya da `/ara`) tam metindir: birden çok sözcüğün hepsi geçmelidir, son sözcük önek sayılır. Proje, durum ve tarih süzgeçlerini kontrol edin. Müşteri görünümü açıksa iç kayıtlar ve sohbet mesajları sonuçta çıkmaz. Ajan token'ı yalnız kendi projelerinin kayıtlarını arar. Ayrıntı: [kullanım kılavuzu](/yardim/kullanim#arama).

### Tab tuşu soruyu kendi kendine mi gönderiyor? {#tab-gonderim}

Cevap kutusunda Tab yalnız önerilen şıkkı seçip gerekçeyi yazar; göndermek için siz basarsınız. Pano'daki "Sıradaki kararlar" listesinde Tab önerisi olan soruyu cevaplar ama ilk seferde "Tab ile cevap gönderilecek" onayı sorulur. Onay ve imza hiçbir koşulda Tab ile verilmez. Ayarlar > Genel > Tab kısayolları'ndan kapatabilirsiniz. Ayrıntı: [kullanım kılavuzu](/yardim/kullanim#tab).

### Cevap vermeden ajandan açıklama isteyebilir miyim? {#netlestirme}

Evet: soru sayfasında **Netleştirme istiyorum** seçip ne bilmek istediğinizi yazın. Soru açık kalır, ajan yorumla yanıtlar ve soru yeniden sizi bekler. Ayrıntı: [kullanım kılavuzu](/yardim/kullanim#netlestirme).

### Bir kaydı müşteriye nasıl açarım? {#musteri-kayit}

Kaydın görünürlüğü `customer` ya da `internal` olarak ayarlanır. Müşteri görünümü iç kayıtları hiç göstermez.

## Veri ve yedek {#veri}

### Verilerim nerede duruyor? {#veri-konumu}

Colima VM'inde, iki Docker hacminde: veri hacmi (`/data`: `tabtab.db` SQLite veritabanı ve `files/` dosya deposu) ve yedek hacmi (`/backups`). Veri Mac'inizden dışarı çıkmaz. Olay çapaları root'a ait `/Library/TabTab/anchors` altındadır ve veritabanının geri sarılmadığını kanıtlar.

### Yedekler ne zaman alınır, nasıl geri yüklerim? {#yedek-geri}

Her gün 02:30'da (UTC) şifreli yedek alınır; 14 günlük ve 8 haftalık yedek tutulur. Elle: `./stack tabtab backup`. Geri yükleme: `./stack tabtab restore daily-YYYYMMDD.db.age --identity ~/tabtab-backup.key`. Yedek, olay çapasından eskiyse komut uyarıp durur; kaybı bilerek kabul ediyorsanız `--accept-loss`. Gizli yedek anahtarı yoksa yedek açılamaz: parola yöneticinize ve çevrimdışı bir kopyaya koyun.

### Bir projeyi başka bir bilgisayardaki TabTab'a nasıl taşırım? {#proje-tasima}

Proje sayfası > Ayarlar > Taşıma bölümünde **Dışa aktar** tek bir `.tabtab.tar.gz` arşivi indirir; hedef kurulumda aynı yerde **İçe aktar** ile arşivi seçersiniz (yalnız süper admin, ajanlar yapamaz). İçe aktarma her zaman **yeni** bir proje kurar: tüm kayıtlar yeni kimlik alır, bağlantılar yeniden kurulur, ek dosyalar yazılır. Arşivdeki proje kodu hedefte doluysa "kod kullanımda" uyarısı çıkar; kutuya farklı bir kod (2-5 büyük harf) yazın, iş/soru/karar anahtarları yeni kodla yeniden yazılır. Komut satırı: `./stack tabtab` kabuğunda `node dist/cli.js project export <kod> -o /backups/proje.tabtab.tar.gz` ve hedefte `node dist/cli.js project import /backups/proje.tabtab.tar.gz [--code KOD]`.

Arşive girenler: iş, durum/etiket/cycle/modül, soru-karar, spec ve sürümleri, onaylar, belgeler ve diyagramlar (sürümleriyle), yorumlar, sohbet, sözlük, Penpot bağlantıları, plan, bağlantılar ve yüklenen dosyalar. Girmeyenler: parolalar, oturumlar, passkey ve **spec imzaları** (imzalı spec'ler hedefte "imza bekliyor" olur, yeniden imzalanır), ajan token'ları, git bağlantıları ve webhook sırları, zamanlanmış işler, bildirimler. Ajan adları hedefte aynı adlı ajana, yoksa "ceo"ya eşlenir. Eski denetim zinciri hedef zincire kopyalanmaz (zincir bozulmasın diye); arşivde salt okunur `audit-history.json` olarak durur ve hedefe `project.imported` olayı yazılır. Metin gövdelerinin (belge, iş açıklaması) içindeki eski kimliklere işaret eden bağlantılar yeniden yazılmaz. Arşiv bir dosya gibi korunmalıdır: proje içeriğinin tamamını taşır, şifreli değildir.

### Denetim zincirine güvenebilir miyim? {#denetim}

Her olay önceki olaya hash'lenerek zincirlenir; saatlik doğrulama ve haftalık tam doğrulama koşar. Zincir geri sarılırsa (örneğin eski yedeği geri yükleyince) çapa bunu `REGRESSION` ve bildirimle gösterir. Yedekten bilerek geri yüklediyseniz beklenen bir durumdur.

## Güncelleme {#guncelleme}

### TabTab'ı nasıl güncellerim? {#guncelleme-nasil}

Yalnız host'ta CEO kullanıcısıyla: `./stack tabtab update --image <imaj@sha256:...> --version <x.y.z>`. Sıra: imza doğrulama, bakım kipi, yedek, migration, sağlık. Hata olursa otomatik geri dönülür. Arayüzden güncelleme başlatılamaz; Ayarlar > Güncelleme yalnız durumu gösterir. Bkz. [kurulum](/yardim/kurulum#guncelleme).

### İmzasız ya da yerel imajla çalıştırabilir miyim? {#imzasiz}

Hayır. `./stack up` her seferinde `cosign verify` çalıştırır ve atlayan bayrak yoktur. Geliştirme için sunucuyu yığının dışında (`npm run dev`) çalıştırın.

## Geçiş ve entegrasyonlar {#gecis}

### BookStack'teki notlarımı alabilir miyim? {#bookstack}

Evet. BookStack raflarını proje, kitapları ve sayfaları belge yapar; "Sorular" ve "Beklenenler" dizinlerini soru ve beklenene, "Spec'ler", "Kararlar/ADR", "İsterler" ve "Raporlar" kitaplarını spec, karar, ister ve rapor kayıtlarına çevirir. Sayfa revizyonları belge sürümü olur (dökümde varsa), görseller ve ekler dosya deposuna alınır, etiketler gövdeye yazılır. İkinci çalıştırma aynı içerikte yazma yapmaz; BookStack'te sonradan değişen belgede çakışma önerisi açılır, sizin düzeltmeniz ezilmez. Geçmiş imzalar taşınmaz: `İMZALIYORUM` yazan bir yorum bile imza üretmez, spec'i yeniden imzalarsınız. Yedek, kuru çalıştırma, aktarım ve doğrulama adımları için [Plane ve BookStack'ten geçiş](/yardim/gecis) kılavuzuna bakın. Bir klasördeki `.md` dosyalarını belgeye eşitleyen `docs-sync <dizin> --project <KOD>` komutu da vardır.

### Plane'deki görevleri aktarabilir miyim? {#plane}

Evet. Plane projelerini, durumlarını, etiketlerini, işlerini (numarasıyla: `SRI-51` yine `SRI-51`), alt işleri, ilişkileri, yorumları, cycle ve modülleri `import-plane` komutu aktarır; `--dry-run` hiçbir şey yazmadan ne olacağını gösterir, `import-verify --source plane` sayı ve kimlik düzeyinde doğrular. Tek atananlı işte ilk atanan atanan olur, kalan atananlar bir notla yazılır; ekler yalnız ad ve boyut olarak not edilir (dosya içeriği gelmez); pages, intake, görünümler ve epikler taşınmaz. Adım adım: [Plane ve BookStack'ten geçiş](/yardim/gecis#plane).

### Penpot ile ilişkisi nedir? {#penpot}

Tasarım Penpot'ta kalır. TabTab, Penpot'un parçası değildir ve onu gömmez (güvenlik başlıkları dış çerçeveyi engeller). Penpot dosyasını ya da panosunu işe, belgeye, soruya, diyagram düğümüne ve sohbet mesajına bağlarsınız; ad ve küçük resim önizlemesi kart olarak görünür. Kendi Penpot'unuzu kurmak için [Penpot kılavuzuna](/yardim/penpot) bakın.

## Sorun giderme {#sorun}

### "Yazma işlemleri durduruldu" (503 maintenance) diyor. {#bakim}

Güncelleme ya da geri yükleme sürüyor. Okuma çalışır, yazma geçici olarak kapalıdır. Birkaç dakika sonra düzelmezse host'ta `./stack tabtab update` çıktısına ve `./stack status`'e bakın.

### Kurulumun neresinde olduğumu nasıl görürüm? {#doctor}

Host'ta `cd ~/tabtab-deploy && ./stack tabtab doctor` salt okunur bir denetim yapar: araçlar, Colima, konteynerler, portlar, CA, ajan kullanıcısı ve sınır; her satır `[ok]`, `[uyarı]` ya da `[KALDI]` yazar ve sonda sıradaki adımları listeler. Hiçbir şeyi değiştirmez. Tarayıcıda taze kurulumda `/baslangic` sihirbazı da aynı işi adım adım yapar ve Ayarlar > Genel'de "Kurulum %x" kartı kalan isteğe bağlı adımları gösterir.

### Pano "yüklenemedi" diyor. {#pano}

Sunucuya ulaşılamıyordur. Host'ta `./stack status` ve `curl --cacert ~/tabtab-ca-root.crt https://tabtab.home.arpa/healthz` (beklenen: `ok`) ile kontrol edin; sorun sürerse `./stack logs`.

### Telefonuma ya da e-postama bildirim gelsin istiyorum. {#dis-bildirim}

Sunucuda e-posta (SMTP) ve/veya ntfy ayarlanmışsa Ayarlar > Bildirimler'de kanal başına "e-posta" ve "ntfy" anahtarları çıkar (varsayılan kapalı); ayarlanmamışsa yalnız bir ipucu görürsünüz. Dışarı yalnız başlık ve bağlantı gider; e-posta en fazla 10 dakikada bir özet olarak gelir, sessiz saatler ve susturulan projeler geçerlidir. Kurulum ve "Test gönder": [Kurulum kılavuzu](/yardim/kurulum#dis-bildirim).

### Tarayıcı bildirimleri gelmiyor. {#bildirim-yok}

Ayarlar > Genel > Tarayıcı bildirimleri anahtarı açık ve izin "verildi" olmalı. Bildirim yalnız sekme arka plandayken ve yaklaşık 30 saniye aralıkla gelir. İzin "Engellendi" ise tarayıcının site ayarlarından açın.
