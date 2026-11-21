# Başka bilgisayara taşıma (dışa ve içe aktarma)

Bu kılavuz, bir projenin (ya da bütün TabTab kurulumunun) verisini tek bir `.tabtab` dosyasına alıp **başka bir bilgisayardaki TabTab'a** taşımanın adım adım yoludur. Arayüzden yapılır: **Ayarlar > Taşıma**. Yalnız CEO görür; ajanlar bu özelliğe erişemez.

## Pakette ne var, ne yok {#icerik}

| Pakete girer | Pakete asla girmez |
|---|---|
| Proje, fazlar, iş paketleri, amaç, ister, risk, teslim, rapor | Parola özeti, oturumlar, passkey'ler (yalnız imzaların doğrulama için açık anahtarı gider) |
| Durum, etiket, cycle, modül; işler (anahtar, sıralama, ilişki, alt iş, etkinlik geçmişi) | Ajan kimlikleri ve token'ları, çalışan iş kilitleri |
| Sorular (seçenek, cevap, netleştirme, tur), kararlar | Webhook gizlileri, SMTP / ntfy / Penpot / GitHub belirteçleri, git bağlantı ayarları |
| Spec'ler (sürümler, kapılar, bulgular), imzalar, **karara bağlanmış** onaylar | Bildirimler ve bildirim tercihleri, oturum/çalışma önbellekleri |
| Beklentiler, planlama kayıtları, plan kalemleri | Bekleyen (karar verilmemiş) onaylar, haftalık özet raporları |
| Belgeler (sürümler, bağlantılar, yorumlar), diyagramlar (sürümler, iğneler, işaretler) | Arama dizini (içe aktarmada otomatik yeniden kurulur) |
| Sözlük, sohbet kanalları ve mesajları (kayıt sohbetleri dahil), kayıtlı görünümler (yalnız tüm örnek) | Genel/DM sohbet kanalları |
| Dosyalar ve logolar (aynı içerik tek kez, `sha256` ile) | |
| Proje için **denetim kaydı alt kümesi** (yalnız okunur köken bilgisi) | |

Paket bir zip dosyasıdır: `manifest.json` (sürüm, şema düzeyi, kaynak kurulum kimliği, kayıt sayıları, her girdinin `sha256`'sı), `records/*.jsonl`, `files/<sha256>`, `audit/events.jsonl`. Boyut sınırı 4 GB'dır.

## Adım 1: eski bilgisayarda dışa aktarın {#disa}

1. **Ayarlar > Taşıma > Dışa aktar**'ı açın. (Tek proje için proje sayfasında **Projeyi dışa aktar** düğmesi de vardır.)
2. Projeleri seçin ya da **Tüm örnek**'i işaretleyin.
3. **Paket parolası** belirleyin (en az 8 karakter). Paket varsayılan olarak şifrelenir; parola yoksa paket açılamaz, bu yüzden parola yöneticinize kaydedin. Şifresiz dışa aktarma bilerek seçilir ve önerilmez.
4. **Dışa aktar**'a basın. İlerleme çubuğu dolar, bitince **İndir** düğmesi çıkar. İndirme bağlantısı **tek kullanımlıktır ve 1 saat** sonra düşer; sunucudaki geçici dosya indirmeyle birlikte silinir.

Dosya adı `tabtab-<KOD>-<tarih>.tabtab` biçimindedir.

## Adım 2: dosyayı kopyalayın {#kopya}

`.tabtab` dosyasını yeni bilgisayara taşıyın (AirDrop, USB bellek, ağ paylaşımı). Şifreliyse dosya tek başına işe yaramaz; parolayı dosyayla **aynı kanaldan göndermeyin**.

## Adım 3: yeni bilgisayara TabTab'ı kurun {#kurulum}

[Kurulum kılavuzundaki](/yardim/kurulum) adımlarla TabTab'ı kurun ve süper admini oluşturun. Yeni kurulum boş olabilir; zaten projeleri de olabilir.

## Adım 4: içe aktarın {#ice}

1. **Ayarlar > Taşıma > İçe aktar**'ı açın, `.tabtab` dosyasını seçin. Şifreliyse parola alanı açılır.
2. **Yükle ve çözümle**'ye basın. Bu aşamada **hiçbir kayıt değişmez**; paket doğrulanır (her girdinin `sha256`'sı, şema sürümü) ve bir rapor çıkar: proje başına kayıt sayıları ve çakışmalar.
3. Her proje için bir eylem seçin:
   - **Olduğu gibi ekle / birleştir:** kimlikler ve anahtarlar (`SRI-51`) aynen korunur. Bu kurulumda o proje yoksa olduğu gibi eklenir (taşımanın olağan yolu). Aynı kimlikli proje varsa **birleştirilir**: yerelde daha yeni düzenleme ezilmez, yalnız eksik kayıtlar eklenir. İki tarafta da değişmiş bir belge/diyagram/spec sürümü olursa yerel korunur ve raporda çakışma olarak yazılır. Paket **başka bir kurulumdan** geliyorsa var olan projeyle birleştirmek için ayrıca onay kutusunu işaretlemeniz gerekir.
   - **Yeni proje olarak:** bütün kimlikler yeniden üretilir ve anahtarlar yeni kodla yazılır (`SRI-51` → `NEW-51`). Aynı proje kodu zaten varsa bu seçenek önerilir. Metin içinde (gövdelerde) geçen eski anahtarlar değişmez.
   - **Atla:** bu projeyi almayın.
4. İsterseniz önce **Kuru çalıştır**: işlem uygulanıp geri alınır, sayılar gösterilir, hiçbir şey kaydedilmez.
5. **İçe aktar**'a basın. Her proje kendi işleminde uygulanır; biri başarısız olursa yalnız o proje geri alınır, ötekiler kalır. Sonuç tablosu eklenen, güncellenen ve yerel korunan kayıtları gösterir.

## İmzalar ve denetim kaydı {#imza}

- Spec imzaları **korunur**: gövde özeti (`bodyHash`) aynen taşınır ve içe aktarmada her spec sürümünün gövdesinden yeniden hesaplanır; tutmayan paket reddedilir. İçe aktarılan imza `imported` işaretiyle gelir ve özgün imzalama zamanını ve kaynak kurulumu taşır; arayüzde "içe aktarıldı" olarak görünür.
- İmzanın WebAuthn/oturum kanıtı özgün spec kimliğine bağlıdır; yeni projede kimlik yeniden üretilmişse doğrulama özgün kimlikle yapılır.
- Denetim zinciri (`audit_event`) taşınmaz, çünkü her kurulumun zinciri kendisine aittir. Paketteki `audit/events.jsonl` yalnız okunur köken bilgisidir. Hedefte her içe aktarma `importBundle` satırı yazar (kaynak paketin manifest özeti, kaynak kurulum kimliği, sayılar); dışa aktarma `exportBundle` satırı yazar.

## Hata mesajları {#hata}

| Mesaj | Anlamı ve çözüm |
|---|---|
| "Parola yanlış" | Paketin parolasını doğru yazın; paket kurcalanmışsa da aynı mesaj gelebilir. |
| "Paket daha yeni bir TabTab sürümünden" | Önce bu kurulumu güncelleyin ([Güncelleme](/yardim/kurulum)). Eski paketler (daha eski şema) otomatik yükseltilir. |
| "Girdi özeti tutmuyor" | Dosya indirme sırasında bozulmuş ya da değiştirilmiş: yeniden dışa aktarın. |
| "Proje kodu kullanımda" | Başka bir yeni kod seçin ya da var olanla birleştirin. |
| "Yükleme çok büyük" | Sınır `TABTAB_IMPORT_MAX_BYTES` (varsayılan 2 GB). Büyük paketler için aşağıdaki komut satırı yolunu kullanın. |

## Komut satırı {#cli}

Aynı işlemler sunucu konteynerinin içinde de yapılabilir (büyük paketler, betik, ağ olmadan):

```
docker compose exec tabtab node apps/server/dist/cli.js export --project SRI --out /data/transfer/sri.tabtab --passphrase-file /run/parola
docker compose exec tabtab node apps/server/dist/cli.js import /data/transfer/sri.tabtab --passphrase-file /run/parola --dry-run
docker compose exec tabtab node apps/server/dist/cli.js import /data/transfer/sri.tabtab --passphrase-file /run/parola --map "SRI=new:SRY"
```

`--all` tüm örneği, `--no-encrypt` şifresizi seçer. `import --dry-run` analizi ve işlemin sonucunu yazar, hiçbir şeyi kaydetmez. Parolayı komut satırına yazmayın, dosyadan verin.

## Güvenlik notları {#guvenlik}

- Paket **parola, oturum, passkey, ajan token'ı, webhook/SMTP/ntfy/Penpot/GitHub gizlilerini içermez**. Yine de proje verisinin tamamını taşır; şifreleyin ve işiniz bitince silin.
- Şifreleme: parola `scrypt` (N=2^15) ile 256 bit anahtara çevrilir, dosya 64 KiB parçalar halinde **AES-256-GCM** ile şifrelenir; her parça doğrulanır, kesilmiş ya da değiştirilmiş dosya reddedilir. (`age` kitaplığı eklenmedi; yedekler için kullanılan `age` ikilisinden bağımsız, Node'un yerleşik şifrelemesi kullanılır.)
- İçe aktarılan dosyalar yazılmadan önce türü içerikten doğrulanır (PNG, JPEG, GIF, WebP, PDF, güvenli SVG); izinsiz tür tüm projeyi reddettirir.
- Yüklenen paket sunucuda `TABTAB_TRANSFER_DIR` altında geçici durur ve en geç 1 saatte silinir.
