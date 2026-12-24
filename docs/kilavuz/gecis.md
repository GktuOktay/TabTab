# Plane ve BookStack'ten geçiş

Plane'deki işleri ve BookStack'teki notları TabTab'a taşırsın. Önce deneme yaparsın, sonra gerçekten taşırsın. Yanlış giderse yedeğe dönersin.

:::flow
:archive: Yedek al
:search: Deneme yap
:arrow-right-left: Aktar
:circle-check: Doğrula
:::

> ⚠️ Aktarım sırasında Plane'e ve BookStack'e yeni bir şey yazma. Eski sistemleri salt okunur bırak.

> 💡 İmzalar taşınmaz. İmzalı spec'leri TabTab'ta yeniden imzalarsın. BookStack'teki `İMZALIYORUM` yorumu yalnız düz yorum olarak gelir.

Komutların hepsi bilgisayarında, terminalde çalışır. Çıktıdaki `uyarı:` satırları hata değildir. Atlanan şeyleri söyler.

## :list-checks: Hazırlık {#hazirlik}

1. Plane için bir **API anahtarı** al: Plane'de Profil > API token. Çalışma alanının kısa adını (`<slug>`) adres çubuğundan not et.
2. BookStack için bir **API belirteci** al: Profil > API Tokens. İki değer verir: Token ID ve Token Secret.
3. Terminalde TabTab klasörüne git. Kökteki kurulumda (`docker compose`) `compose.yaml` dosyasının olduğu klasördür. `./stack` ile kurduysan `deploy` klasörüdür (sertleştirilmiş macOS kurulumunda `~/tabtab-deploy`).
4. BookStack'ten çekeceksen belirteçleri ortama koy. Başına boşluk koy ki komut geçmişine yazılmasın:

```sh
 export BOOKSTACK_TOKEN_ID='…'
 export BOOKSTACK_TOKEN_SECRET='…'
```

> ⚠️ Döküm dosyasını koymak için `docker compose cp` kullanma. Dosya bilgisayarındaki kullanıcının sahipliğinde kalır ve uygulama 600 izinli dosyayı okuyamaz.

## :archive: 1. Yedek al {#yedek}

**Kökteki kurulum (`docker compose`):**

```sh
docker compose exec tabtab node apps/server/dist/cli.js backup
```

**`./stack` ile kurduysan:**

```sh
./stack tabtab backup
```

Çıktıdaki dosya adını (`.full.age`) not et. Gizli yedek anahtarının elinde olduğunu kontrol et (parola yöneticinde ya da `~/tabtab-backup.key` dosyasında). Yedek yüklenen dosyaları da içerir. 1.1.0 ve öncesinde alınan yedeklerde dosyalar yoktur, o yüzden yeni bir yedek al. Yedek aynı diskte durur: istersen kopyasını başka yere al.

Geri dönmek istersen [Yedekten geri yükleme](/yardim/kurulum#geri-yukleme) bölümüne bak. İki kurulumun komutu da orada.

## :workflow: 2. Plane'i taşı {#plane}

1. Plane anahtarını `plane.token` adlı bir dosyaya yaz. Dosyada yalnız anahtar olsun. Dosyayı git'e ekleme, aktarım bitince sil.
2. Dosyayı TabTab'a ver ve **denemeyi** çalıştır. Deneme hiçbir şeyi kaydetmez:

**Kökteki kurulum (`docker compose`):**

```sh
docker compose exec -T tabtab sh -c 'umask 077 && mkdir -p /data/import && cat > /data/import/plane.token' < ./plane.token
docker compose exec tabtab node apps/server/dist/cli.js import-plane --fetch --url http://host.docker.internal:8080 --workspace <slug> --token-file /data/import/plane.token --out /data/import/plane.json --dry-run
```

**`./stack` ile kurduysan:**

```sh
./stack tabtab import-put plane.token
./stack tabtab import-plane --fetch --url http://host.docker.internal:8080 --workspace <slug> --token-file /data/import/plane.token --out /data/import/plane.json --dry-run
```

3. Çıktıyı oku. Her Plane projesi doğru TabTab koduna gidiyor mu? Sayılar mantıklı mı?
4. Gerçek aktarımı çalıştır (aynı komut, `--dry-run` olmadan):

**Kökteki kurulum (`docker compose`):**

```sh
docker compose exec tabtab node apps/server/dist/cli.js import-plane /data/import/plane.json --map "SRI=SRI" --member "Ayşe Yılmaz=ceo"
```

**`./stack` ile kurduysan:**

```sh
./stack tabtab import-plane /data/import/plane.json --map "SRI=SRI" --member "Ayşe Yılmaz=ceo"
```

5. Aynı komutu **ikinci kez** çalıştır. `created` sayıları sıfır olmalı. Bu, aktarımın tekrarlanabilir olduğunu gösterir.

> 💡 Önce `--dry-run` ile dene. Kökteki kurulum: `docker compose exec tabtab node apps/server/dist/cli.js import-plane /data/import/plane.json --map "SRI=SRI" --member "Ayşe Yılmaz=ceo" --dry-run`. `./stack` ile kurduysan: `./stack tabtab import-plane /data/import/plane.json --map "SRI=SRI" --member "Ayşe Yılmaz=ceo" --dry-run`

## :book-open: 3. BookStack'i taşı {#bookstack}

1. Belgeleri indir. İlk satır döküm klasörünü açar:

**Kökteki kurulum (`docker compose`):**

```sh
docker compose exec tabtab mkdir -p -m 700 /data/import
docker compose exec -e BOOKSTACK_TOKEN_ID -e BOOKSTACK_TOKEN_SECRET tabtab node apps/server/dist/cli.js import-bookstack --fetch --url http://host.docker.internal:6875 --out /data/import/bs.json
```

**`./stack` ile kurduysan:**

```sh
docker exec tabtab-tabtab-1 mkdir -p -m 700 /data/import
./stack tabtab import-bookstack --fetch --url http://host.docker.internal:6875 --out /data/import/bs.json
```

2. **Denemeyi** çalıştır. Her BookStack rafı bir TabTab projesine gider. `--ceo` BookStack'teki adındır:

**Kökteki kurulum (`docker compose`):**

```sh
docker compose exec tabtab node apps/server/dist/cli.js import-bookstack /data/import/bs.json --map "Atlas Stok=SRI" --map "Güney Analiz=IA" --ceo "Ad Soyad" --dry-run
```

**`./stack` ile kurduysan:**

```sh
./stack tabtab import-bookstack /data/import/bs.json --map "Atlas Stok=SRI" --map "Güney Analiz=IA" --ceo "Ad Soyad" --dry-run
```

3. Çıktıyı oku. Uyarı varsa `--map` ekleyip yeniden dene.
4. Gerçek aktarımı iki kez çalıştır. İkincide `created` sıfır olmalı:

**Kökteki kurulum (`docker compose`):**

```sh
docker compose exec tabtab node apps/server/dist/cli.js import-bookstack /data/import/bs.json --map "Atlas Stok=SRI" --map "Güney Analiz=IA" --ceo "Ad Soyad"
```

**`./stack` ile kurduysan:**

```sh
./stack tabtab import-bookstack /data/import/bs.json --map "Atlas Stok=SRI" --map "Güney Analiz=IA" --ceo "Ad Soyad"
```

## :circle-check: 4. Doğrula {#dogrulama}

Aktarımdan hemen sonra, kimse yeni kayıt girmeden:

**Kökteki kurulum (`docker compose`):**

```sh
docker compose exec tabtab node apps/server/dist/cli.js import-verify --source plane /data/import/plane.json
docker compose exec tabtab node apps/server/dist/cli.js import-verify --source bookstack /data/import/bs.json
```

**`./stack` ile kurduysan:**

```sh
./stack tabtab import-verify --source plane /data/import/plane.json
./stack tabtab import-verify --source bookstack /data/import/bs.json
```

Sonda **DOĞRULAMA BAŞARILI** yazmalı. Sonra bir iki belgeyi aç. Görseller geldi mi?

> 💡 Aktarılan spec'ler **taslak** gelir. İmza gerekenleri yeniden imzalarsın.

## :clock: 5. Bir hafta birlikte yaşa {#paralel}

Eski sistemler salt okunur kalsın. Bu sürede eskisine bir şey girildiyse dökümü yeniden alıp aktarımı tekrar çalıştırabilirsin. Senin TabTab'taki düzeltmelerin ezilmez.

## :trash-2: 6. Kapat ve temizle {#kapatma}

Hafta sorunsuz geçtiyse:

1. Son bir yedek ve son bir `import-verify` çalıştır.
2. Döküm dosyalarını sil (içlerinde her şey vardır):

**Kökteki kurulum (`docker compose`):**

```sh
docker compose exec tabtab rm -rf /data/import
```

**`./stack` ile kurduysan:**

```sh
docker exec tabtab-tabtab-1 rm -rf /data/import
```

3. Bilgisayardaki `plane.token` dosyasını sil. Plane ve BookStack API anahtarlarını iptal et.
4. Plane ve BookStack'i kapat ya da salt okunur arşiv bırak.

## :wrench: Sorun giderme {#sorun}

| Ne oluyor | Ne yap |
|---|---|
| `--fetch` bağlanamıyor | Adres konteynerden erişilemiyor. `host.docker.internal` yerine bilgisayarının yerel IP adresini dene. |
| `kullanım: …` ve çıkış 2 | Bayrak ya da dosya eksik. Komutun tamamını yukarıdan kopyala. |
| `uyarı: proje … atlandı` | Plane proje kısaltması 2-5 büyük harf değil. `--map "ESKI=YENI"` ver. |
| Dosya konteynerde yok | `docker compose exec -T tabtab sh -c 'umask 077 && mkdir -p /data/import && cat > /data/import/<dosya>' < ./<dosya>` çalıştırdın mı? `./stack` ile kurduysan: `./stack tabtab import-put <dosya>`. |
| `import-verify` FARK diyor | Bir kayıt eksik ya da sonradan değişmiş. Aktarımı yeniden çalıştır. |

Genel sorular için [SSS](/yardim/sss#gecis).

:::details Teknik ayrıntı
### Ne taşınır, ne taşınmaz {#icerik}

| Kaynak | Taşınır | Taşınmaz |
|---|---|---|
| Plane | Proje, durum, etiket, iş (numara korunur: `SRI-51`), alt iş, ilişki, yorum, cycle, modül | Pages, intake, görünümler, epikler, sürümler, bağlantılar, faaliyet akışı. Ekler yalnız ad ve boyut notu olarak gelir |
| BookStack | Raf (proje), kitap ve sayfa (belge), Sorular ve Beklenenler, spec, karar, ister, rapor, yorum, sayfa revizyonları, görseller ve ekler, etiketler | Raf kapağı (logo), dot diyagramlarının PNG'ye çevrilmesi. Geçmiş imzalar |

### Eşleme kuralları {#esleme}

- Proje kodu 2-5 büyük harf olmalı. Doğru kodu `--map "SRI=KOD"` ile verirsin.
- TabTab'ta işte tek atanan olur. Çok atananlı işte ilk kişi atanan olur, diğerleri nota yazılır. Üyeyi eşlemek için `--member "Ad Soyad=ceo"`. Eşlenmeyenler `--default-assignee` ile verilene (varsayılan `ceo`) düşer.
- BookStack: "Spec'ler" kitabı spec, "Kararlar" ya da "ADR" karar, "İsterler" ister, "Raporlar" rapor olur. Diğer kitaplar belge olur. `S-n` sayfaları soru, `B-n` sayfaları beklenen olur.
- Sayfanın ilk satırlarındaki `<!-- masa: durum;faz;tür -->` notu kitap kuralını geçer.
- Başlıkta `spec-0004 ·` ya da `ADR-4 ·` öneki varsa numara korunur.
- BookStack REST arayüzü sayfa revizyonlarını vermez. Geçmiş önemliyse revizyonları veritabanından dökümün `revisions` alanına ekletmen gerekir.
- BookStack'te sonradan değişen belge TabTab'taki sürümü ezmez. Belgede bir **çakışma önerisi** açılır.

### Döküm biçimi {#dokum}

`--fetch` çalışmıyorsa dökümü başka yolla al. Biçim `spec-0006` içinde tanımlıdır. Dosyayı şu komutla konteynere koy. `<dosya>` yerine dosyanın adını yaz (`bs.json` ya da `plane.json`).

**Kökteki kurulum (`docker compose`):**

```sh
docker compose exec -T tabtab sh -c 'umask 077 && mkdir -p /data/import && cat > /data/import/<dosya>' < ./<dosya>
```

**`./stack` ile kurduysan:**

```sh
./stack tabtab import-put <dosya>
```

### Doğrulama ayrıntısı {#dogrulama-ayrinti}

`import-verify` yalnız okur. Plane için iş anahtarı, cycle ve modül üyelikleri, ilişkiler ve durum dağılımı; BookStack için her sayfanın karşılığı ve açık soru ile beklenen sayıları karşılaştırılır. Aktarım Ayarlar > Denetim'de `importPlane` ve `importBookStack` olarak görünür.
:::
