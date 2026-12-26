# ADR-0012: Kurtarma anahtarı ve kodsuz ilk kurulum

- Durum: Kabul edildi (Accepted) · Tarih: 2026-12-23
- Değiştirir: ADR-0008 (kısmen: ilk admin erişimi ve parola kurtarma)
- İlgili: ADR-0004 (denetim zinciri), ADR-0011 (yedek) · Spec: 0025

## Bağlam
Parola unutulunca tek yol terminaldeki `reset-password` komutuydu. Docker kurulumunda aynı bilgisayardan bile kurulum kodu isteniyordu: yayın portundan gelen istek sunucuya loopback değil, ağ geçidi adresi (`172.30.0.1`) olarak görünür.

## Seçenekler

**Parola sıfırlama**
- A. E-posta bağlantısı: internet ve SMTP hesabı ister.
- B. Yalnız terminal (önceki durum): kullanıcıyı terminale bağlar.
- C. Kurtarma anahtarı (seçilen).

**Docker'da aynı bilgisayarı tanıma**
- A. Bütün özel ağlara izin: runner ve diğer konteynerler hizmet adıyla kodsuz kurabilir.
- B. Bearer kaynak listesini kullanmak: liste runner adresini (`172.30.0.4`) içerir; runner kodsuz kurabilir.
- C. Ayrı ayar, tek adres (seçilen): konteyner hizmet adı ya da IP ile kodsuz kuramaz.

## Karar
- **Kurtarma anahtarı:** 8 kelime (128 bit), süresiz, bir kez kullanılır. Yalnız özeti saklanır. Hesap açılınca, sıfırlamadan sonra ve Ayarlar > Güvenlik'te mevcut parolayla yenilenince bir kez gösterilir. `reset-password` son çare olarak kalır ve anahtarı da geçersiz kılar.
- **Geri yükleme:** anahtar yalnız doğrulanmış şu anki veritabanı aynı anahtarı tutuyorsa geçerli kalır.
- **Kodsuz kurulum:** yalnız veritabanı boşken (`ceo_user`, `agent_token`, `project` satırı yok) ve adres loopback ya da `TABTAB_SETUP_OPEN_SOURCE` (tek IP) iken. Yerel kipte hem istek adresi hem soket adresi izinli olmalıdır. Liste, CIDR ve geçersiz değer açılışı durdurur. Yerel kip dışında ayar etkisizdir. İçinde kayıt olan hesapsız kurulum loopback'ten bile kod ister.
- **E-posta yok:** yerel bir uygulamanın parola sıfırlamasını internete ve bir posta hesabına bağlardı.

## Reddedilen seçenekler
Yukarıdaki A ve B seçenekleri (her iki başlıkta).

## Sonuçlar
- Terminal açmadan ilk kurulum ve parola sıfırlama. Anahtar ve parola birlikte kaybolursa `reset-password` gerekir.
- Migration `3700_recovery_key.sql` `ceo_user` tablosuna iki boş geçilebilir sütun ekler. Kod geri alınsa da migration dosyası, günlük girdisi ve sütunlar kalır. Eski imaj yeni şemalı veritabanında başlamaz; dönüş, güncelleme öncesi yedeği eski imajla geri yüklemekle olur.
- `/auth/password/reset` artık yeni anahtarı döner.

**Kalan risk (kabul edildi)**
- Boş kurulumda, hesap açılana kadar, runner, başka bir konteyner ya da ana makinedeki bir süreç yayın portundan (`host.docker.internal`) hesabı önce açabilir. Adres kuralı bu isteği ana makineden ayıramaz.
- Yayın `127.0.0.1` dışına açılırsa ağdaki başka cihaz ağ geçidi gibi görünebilir. Ayar o durumda kaldırılmalıdır; kullanıcının kendi compose override dosyası denetlenmez.
- `tls` profilinde Caddy'nin 443 portundan gelen konteyner loopback sayılır (önceden de böyleydi); boş veritabanı kuralı sınırlar.
- Ağ geçidi arkasındakiler tek hız sınırı kovasını paylaşır (yalnız gecikme).
- İki sekme aynı anda anahtar yenilerse yalnız sonuncu çalışır.
- İndirilen anahtar dosyası ele geçerse, sunucuya erişebilen biri parolayı sıfırlayabilir. Şüphede anahtar yenilenir.
