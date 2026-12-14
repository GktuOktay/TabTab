# ADR-0011: Yedek biçimi ve kabul edilmiş kayıp işareti

- Durum: Kabul edildi (Accepted) · Tarih: 2026-12-14
- Değiştirir: ADR-0005 (kısmen: yedek biçimi ve geri yükleme)
- İlgili: ADR-0004 (denetim zinciri) · Spec: 0021

## Bağlam
`BackupService` yalnız veritabanını yedekliyordu; `/data/files/<2 hane>/<sha256>` altındaki yüklenen dosyalar hiçbir yedekte yoktu ve rehber bunu söylemiyordu. Ayrıca kayıplı `restore --accept-loss` sonrası `/readyz` hep 503 `auditChain=broken` veriyordu: yeni kayıtlar, eski çapaların başka özetle tuttuğu `seq` değerlerini yeniden kullanıyordu.

## Karar
**Tek şifreli arşiv.** `daily-YYYYMMDD.full.age` = `age`( zip( `manifest.json`, `database.db.gz`, `files/<sha256>`… ) ). `age -d` + `unzip` ile TabTab'sız da açılır. Yeni bağımlılık ve migration yok.
- **Manifest v1:** `format: "tabtab-backup"`, `formatVersion: 1`, `createdAt`, `appVersion`, `db {size, sha256}` (açılmış veritabanı), `files {count, bytes, missing[{sha256, reason}]}`. Dosya ya da proje adı yazılmaz; her dosyanın özeti arşivdeki adıdır. Yükleyici bilmediği `formatVersion`'ı yıkıcı adımdan ÖNCE reddeder.
- **Ad türleri:** `full` veritabanı + bütün dosyalar; `partial` veritabanı + sağlam dosyalar (eksikler bildirilir); `db` yalnız veritabanı (tavan aşıldı ya da dosya okunamadı). Ad kuralı `^[A-Za-z0-9._-]+\.(full|partial|db)\.age$`.
- **Tutarlılık:** bayt satırdan ÖNCE yazılır, satırı olan bayt silinmez; önce veritabanı görüntüsü alınır, kilit gerekmez.
- **Sınırlar:** toplam 4 GiB (yaklaşık 10 MiB'lık 400 dosya); aşılırsa her gece uyarı ve yalnız veritabanı. Klasör kabaca 8 × (veritabanı + dosyalar), `pre-restore-*` hariç.
- **Kabul edilmiş kayıp:** kayıplı `restore`, veritabanı DIŞINDAKİ çapa günlüğüne, yeni `restore` kaydının özetine bağlı bir işaret yazar (`kind = restore.<taban>.<üst>`; kanıtsızda `restore-u.…`). Doğrulayıcı yalnız onun kapsadığı eski çapaları geçersiz sayar. Zincir kuralı değişmez. İşaret takastan ÖNCE yazılır; kesintide aynı komut yinelenir. Eski veritabanı doğrulanamıyorsa işaret yazılmaz, 503 sürer; kabul yalnız konsolda `--accept-unexplained` ile verilir ve "kanıtsız" görünür.

## Reddedilen seçenekler
- **Ayrı `.files.age`:** iki dosyanın birbirine uyması gerekir, biri eksikse yedek yanlış tutarlı olur; budama ve dışarı kopya iki kat iş.
- **Ortak havuz (içerik adresli, yedekler arası paylaşılan dosya deposu):** tek bozuk dosya bütün yedekleri etkiler; yedek tek başına açılamaz; budama karmaşıklaşır.
- **`.tabtab` biçimi (taşıma dosyasını yedek yapmak):** taşıma, proje bazlı ve farklı bir sözleşmedir; denetim zinciri ve ayarları taşımaz.
- **Seq'i en yüksek çapadan sürdürmek:** `gap` kuralı gevşer, satır silinebilir.

## Sonuçlar
- Yedek tek dosya, TabTab'sız açılabilir. Gece işi dosya sayısı ve boyutla büyür.
- 1.1.0 ve öncesinin yedeklerinde dosyalar yoktur; 1.1.0 yeni `.full`/`.partial` dosyalarını saymaz, budamaz ve yükleyemez (yıkıcı adımdan önce hata). 1.1.0'a dönüş eski imajla yeter.
- Yedekler veriyle aynı diskte durur ve anahtar kaybolursa açılamaz; dışarı kopya ve anahtar döndürme ayrı bir spec konusudur.
- Çıkış yolu: `formatVersion 2` (zip64 ya da içerik adresli depo) 4 GiB tavanı kalkacaksa.
