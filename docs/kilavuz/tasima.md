# Başka bilgisayara taşıma (dışa ve içe aktarma)

Bir projeyi ya da bütün TabTab'ı tek bir `.tabtab` dosyasına alırsın. Dosyayı yeni bilgisayardaki TabTab'a yüklersin. Yalnız sen yaparsın. Ajanlar bu sayfayı göremez.

:::flow
:upload: Dosyaya al
:copy: Dosyayı kopyala
:download: Yeni bilgisayara kur
:arrow-right-left: İçe aktar
:::

> 💡 Dosya parolayla şifrelenir. Parolayı kaybedersen dosya açılmaz. Parola yöneticine kaydet.

> ⚠️ Parolayı dosyayla **aynı yoldan** gönderme.

## :upload: 1. Eski bilgisayarda dosyaya al {#disa}

1. **Ayarlar > Taşıma > Dışa aktar**'ı aç. Tek proje için proje sayfasındaki **Projeyi dışa aktar** düğmesi de olur.
2. Projeleri seç ya da **Tüm örnek**'i işaretle.
3. Bir **paket parolası** yaz. En az 8 karakter olmalı.
4. **Dışa aktar**'a bas.
5. İşlem bitince **İndir**'e bas.

> ⚠️ İndirme bağlantısı tek kullanımlıktır ve 1 saat sonra düşer.

## :copy: 2. Dosyayı kopyala {#kopya}

`.tabtab` dosyasını yeni bilgisayara götür. AirDrop, USB bellek ya da ağ paylaşımı olur.

## :download: 3. Yeni bilgisayara TabTab'ı kur {#kurulum}

[Kurulum](/yardim/kurulum) adımlarını yap. Süper admin hesabını oluştur.

## :arrow-right-left: 4. İçe aktar {#ice}

1. **Ayarlar > Taşıma > İçe aktar**'ı aç.
2. `.tabtab` dosyasını seç. Parolayı yaz.
3. **Yükle ve çözümle**'ye bas. Bu aşamada hiçbir şey değişmez. Sana bir rapor gösterilir.
4. Her proje için **Olduğu gibi ekle / birleştir** seç. Aynı kodlu proje zaten varsa **Yeni proje olarak** seç.
5. İstersen önce **Kuru çalıştır**'a bas. Hiçbir şey kaydedilmez.
6. **İçe aktar**'a bas.

> 💡 İmzalı spec'ler imzalarıyla birlikte gelir. "İçe aktarıldı" diye işaretlenir.

**Spec imza kaynağı** ([nedir?](/yardim/kullanim#imza-kaynagi)):

- Yeni eklenen proje her zaman **TabTab** olur. Paketteki ayar uygulanmaz. Git kaynağını yeniden seçmek istersen projeden seçersin.
- Var olan projeyle birleştirmede bu bilgisayardaki ayar geçerlidir.
- Başlamış işler durumlarıyla gelir. İçe aktarma imza kartı açmaz; "İmza bekliyor" spec'i spec ekranından imzalarsın.
- Birleştirmede proje TabTab kaynaklıysa, imzasız spec'e bağlı başlamış iş o projenin aktarımını durdurur (`spec_unsigned`).

**Yedekten geri yüklemede** bir proje yalnız hem yedekte hem şu anki veritabanında git ise git kalır. Öteki her durumda TabTab'a döner. Kaç projenin değiştiği geri yükleme özetinde yazar.

## :circle-check: Neler gelir? {#icerik}

- :check: Projeler, işler, sorular, kararlar, spec'ler ve imzalar
- :check: Belgeler, diyagramlar, dosyalar ve plan
- :lock: Gelmez: parolalar, oturumlar, ajan token'ları, e-posta ve Penpot anahtarları

## :wrench: Sorun giderme {#hata}

| Mesaj | Ne yap |
|---|---|
| "Parola yanlış" | Parolayı doğru yaz. |
| "Paket daha yeni bir TabTab sürümünden" | Önce bu TabTab'ı güncelle ([Kurulum](/yardim/kurulum#guncelleme)). |
| "Girdi özeti tutmuyor" | Dosya bozulmuş. Yeniden dışa aktar. |
| "Proje kodu kullanımda" | Başka bir kod seç ya da var olanla birleştir. |
| "Yükleme çok büyük" | Aşağıdaki teknik ayrıntıdaki komut satırı yolunu kullan. |

:::details Teknik ayrıntı
### Pakette ne var {#paket}

Paket bir zip dosyasıdır: `manifest.json`, `records/*.jsonl`, `files/<sha256>`, `audit/events.jsonl`. Boyut sınırı 4 GB'dır. Yükleme sınırı `TABTAB_IMPORT_MAX_BYTES` (varsayılan 2 GB).

| Pakete girer | Pakete asla girmez |
|---|---|
| Proje, faz, iş paketi, amaç, ister, risk, teslim, rapor | Parola özeti, oturumlar, passkey'ler |
| Durum, etiket, cycle, modül, işler ve etkinlik geçmişi | Ajan kimlikleri ve token'ları, iş kilitleri |
| Sorular, kararlar | Webhook gizlileri, SMTP / ntfy / Penpot / GitHub belirteçleri, git ayarları |
| Spec'ler, imzalar, karara bağlanmış onaylar | Bildirimler ve tercihler |
| Belgeler, diyagramlar | Bekleyen onaylar, arama dizini |
| Dosyalar ve logolar | Genel ve DM sohbet kanalları |

### İçe aktarma seçenekleri {#secenekler}

- **Olduğu gibi ekle / birleştir:** kimlikler ve anahtarlar (`SRI-51`) korunur. Aynı projeden geliyorsa yerelde daha yeni düzenleme ezilmez. Başka bir kurulumdan gelen paketle var olan projeyi birleştirmek için ayrıca onay kutusu işaretlenir.
- **Yeni proje olarak:** kimlikler yeniden üretilir, anahtarlar yeni kodla yazılır (`SRI-51` → `NEW-51`).
- **Atla:** bu projeyi alma.

Her proje kendi işleminde uygulanır. Biri başarısız olursa yalnız o proje geri alınır.

### İmzalar ve denetim {#imza}

İmzanın gövde özeti (`bodyHash`) korunur ve her spec sürümünün gövdesinden yeniden hesaplanır. Tutmayan paket reddedilir. Denetim zinciri taşınmaz. Hedefte her içe aktarma `importBundle`, dışa aktarma `exportBundle` satırı yazar.

### Komut satırı {#cli}

Büyük paketler için sunucu konteynerinin içinde:

```
docker compose exec tabtab node apps/server/dist/cli.js export --project SRI --out /data/transfer/sri.tabtab --passphrase-file /run/parola
docker compose exec tabtab node apps/server/dist/cli.js import /data/transfer/sri.tabtab --passphrase-file /run/parola --dry-run
docker compose exec tabtab node apps/server/dist/cli.js import /data/transfer/sri.tabtab --passphrase-file /run/parola --map "SRI=new:SRY"
```

`--all` tüm örneği, `--no-encrypt` şifresizi seçer. Parolayı komut satırına yazma, dosyadan ver.

### Güvenlik {#guvenlik}

Parola `scrypt` (N=2^15) ile 256 bit anahtara çevrilir. Dosya 64 KiB parçalar halinde **AES-256-GCM** ile şifrelenir. Her parça doğrulanır. İçe aktarılan dosyaların türü içerikten doğrulanır (PNG, JPEG, GIF, WebP, PDF, güvenli SVG). Yüklenen paket `TABTAB_TRANSFER_DIR` altında en geç 1 saat durur.
:::
