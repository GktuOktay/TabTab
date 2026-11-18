# Plane ve BookStack'ten geçiş

Bu kılavuz, Plane'deki işleri ve BookStack'teki notları TabTab'a taşımanın adım adım yoludur. Komutlar **Mac'te, CEO kullanıcısıyla** çalıştırılır; arayüzden başlatılan bir aktarım yoktur. Her adımın başında ne yaptığı ve sonunda ne görmeniz gerektiği yazılıdır. Yanlış giderse en başta aldığınız yedeğe dönersiniz.

Önce kısaca ne taşınır, ne taşınmaz:

| Kaynak | Taşınır | Taşınmaz |
|---|---|---|
| Plane | Proje, durum, etiket, iş (numarası korunur: `SRI-51` yine `SRI-51`), alt iş, ilişki, yorum, cycle, modül | Pages, intake, görünümler, epikler, sürümler, bağlantılar, faaliyet akışı. Ekler yalnız **ad ve boyut** olarak bir notta kalır; dosya içeriği gelmez |
| BookStack | Raf (proje), kitap ve sayfa (belge), Sorular ve Beklenenler dizinleri, spec, karar, ister, rapor, yorum, sayfa revizyonları (belge sürümü olur), görseller ve ekler (dosya deposuna), etiketler | Raf kapağı (logo), dot diyagramlarının PNG'ye çevrilmesi. **Geçmiş imzalar taşınmaz** |

İmzalar hakkında bir kural: BookStack'te `İMZALIYORUM` yazan bir yorum, TabTab'ta yalnız düz yorumdur; hiçbir koşulda imza üretmez. İmzalı sayfa "imza taşınmadı, yeniden imzalanmalı" notuyla gelir ve spec'i yeniden siz imzalarsınız.

## Hazırlık {#hazirlik}

1. **Sürenin tamamı için eski sistemi salt okunur bırakın.** Aktarım sırasında Plane'e ve BookStack'e yeni içerik girilmesin.
2. **Kayıtlarınızı çıkarın:** Plane için bir API anahtarı (Plane'de Profil > API token) ve çalışma alanının kısa adı (adres çubuğundaki `<slug>`); BookStack için bir API belirteci (Profil > API Tokens: Token ID ve Token Secret). İkisi de yalnız okuma için yeterlidir.
3. **Adresler:** komutlar TabTab konteynerinin içinde çalışır; BookStack ve Plane adresleri o konteynerden erişilebilir olmalıdır. Aynı Mac'te çalışıyorlarsa Colima içinden genellikle `http://host.docker.internal:<port>` ile ulaşılır. Erişilemiyorsa [Sorun giderme](#sorun) bölümüne bakın.
4. **Komut kısayolları.** Aşağıdaki iki işlevi bir kez tanımlayın (yeni terminal açarsanız tekrar). Birincisi sunucunun komut satırını çalıştırır, ikincisi Mac'teki bir dosyayı konteynerin `/data/import/` dizinine koyar:

```sh
cd ~/tabtab-deploy
export DOCKER_HOST="unix://$HOME/.colima/default/docker.sock"
tt()     { docker compose --project-name tabtab --env-file release.env -f compose.yaml exec -T -e BOOKSTACK_TOKEN_ID -e BOOKSTACK_TOKEN_SECRET tabtab node apps/server/dist/cli.js "$@"; }
tt_put() { docker compose --project-name tabtab --env-file release.env -f compose.yaml exec -T tabtab sh -c 'mkdir -p /data/import && cat > "/data/import/$0" && chmod 600 "/data/import/$0"' "$(basename "$1")" < "$1"; }
```

Bundan sonra `tt import-plane ...` yazdığınızda komut TabTab sunucusunda çalışır. Çıktıdaki `uyarı:` satırları hata değildir; atlanan ya da dikkatinizi isteyen şeyleri söyler.

## 1. Yedek alın {#yedek}

Her şeyden önce, geri dönebilmek için şifreli yedek:

```sh
./stack tabtab backup
```

Çıktıdaki dosya adını (`daily-YYYYMMDD.db.age` gibi) bir yere not edin. Gizli yedek anahtarınızın (`~/tabtab-backup.key`) yerinde olduğunu da kontrol edin; yedek onsuz açılamaz. Geri dönmek gerekirse: `./stack tabtab restore <dosya> --identity ~/tabtab-backup.key`.

## 2. Plane'i taşıyın {#plane}

**2.1 Dökümü alın.** Plane'in API anahtarını bir dosyaya koyun (örnek: `plane.token`; yalnız anahtarı içersin) ve konteynere verin. Dökümü ve deneme çalıştırmasını aynı komutla alabilirsiniz:

```sh
tt_put plane.token
tt import-plane --fetch --url http://host.docker.internal:8080 --workspace <slug> --token-file /data/import/plane.token --out /data/import/plane.json --dry-run
```

`--out` dökümü dosyaya da yazar (yalnız sahibine açık). Bu çalıştırma veritabanına **hiçbir şey yazmaz** (`--dry-run`).

**2.2 Deneme çalıştırmasını okuyun.** Çıktıda şunları görürsünüz: her Plane projesi için `proje "SRI" -> KOD`, iş/etiket/cycle/modül/ilişki/yorum sayıları ve ilk 100 değişiklik satırı (`yeni iş: SRI-51 …`). Kontrol edin:

- Her Plane projesi doğru TabTab proje koduna gidiyor mu? Proje kodu 2-5 büyük harf olmalıdır; olmayan proje atlanır ve uyarı verir. Doğru kodu `--map "SRI=KOD"` ile verirsiniz.
- Plane üyeleri kime eşleniyor? TabTab'ta bir işte tek atanan olur. Çok atananlı işte ilk kişi atanan olur, diğerleri işte bir notla yazılır ("Plane ek atananlar: …"). Üyeyi eşlemek için `--member "Ad Soyad=ceo"` (ya da bir ajan kimliği) kullanın; eşlenmeyenler `--default-assignee` ile verdiğiniz kişiye (varsayılan `ceo`) düşer.

**2.3 Düzeltilmiş komutla yeniden deneyin**, örneğin:

```sh
tt import-plane /data/import/plane.json --map "SRI=SRI" --member "Ayşe Yılmaz=ceo" --dry-run
```

Sayılar ve eşlemeler istediğiniz gibi olana kadar tekrarlayın.

**2.4 Gerçek aktarım.** Aynı komut, `--dry-run` olmadan:

```sh
tt import-plane /data/import/plane.json --map "SRI=SRI" --member "Ayşe Yılmaz=ceo"
```

**2.5 İkinci kez çalıştırın.** Hiçbir şey değişmemeli: `iş`, `cycle`, `modül` satırlarında `created` sıfır olmalıdır. Bu, aktarımın tekrarlanabilir olduğunun kanıtıdır. (Sonradan TabTab'ta elle düzelttiğiniz bir kaydı, Plane'deki eski haliyle ezmez; çakışma sayılır ve uyarı verir.)

## 3. BookStack'i taşıyın {#bookstack}

**3.1 Dökümü alın.** Belirteçleri komuta yazmadan, terminalin ortamına koyun (komut satırında görünmesin diye yazarken başına boşluk koyun):

```sh
 export BOOKSTACK_TOKEN_ID='…'
 export BOOKSTACK_TOKEN_SECRET='…'
tt import-bookstack --fetch --url http://host.docker.internal:6875 --out /data/import/bs.json
```

Sayfa etiketleri ve gövdedeki görseller indirilir; ekler ayrı uçtan alınır. BookStack'in REST arayüzü sayfa **revizyonlarını** vermez: sayfa geçmişi sizin için önemliyse revizyonları BookStack veritabanından dökümün `revisions` alanına ekletmeniz gerekir; yoksa her belge tek sürümle başlar.

**3.2 Deneme çalıştırması.** Her BookStack rafı bir TabTab projesine karşılık gelir; eşlemeyi `--map "Raf adı=KOD"` ile verirsiniz. `--ceo` BookStack'teki adınızdır (cevap ve "yaptım" yorumlarında sizi tanımak için):

```sh
tt import-bookstack /data/import/bs.json --map "SR.IMS=SRI" --map "InstaAnalytic=IA" --ceo "Ad Soyad" --dry-run
```

Çıktıda raf eşlemeleri, belge/soru/beklenen/ister/rapor/spec/karar sayıları, dosya, yorum, revizyon, etiketli sayfa, arşivlenen sayfa sayıları ve ilk 100 değişiklik satırı vardır. Bilmeniz gerekenler:

- **Kitap adına göre eşleme:** "Spec'ler" kitabı spec olur; "Kararlar" ya da "ADR" kitabı karar; "İsterler" ister; "Raporlar" rapor. Başka kitaplar belge olur. Sayfanın ilk satırlarında `<!-- masa: durum;faz;tür -->` gibi bir not varsa o kitap kuralını geçer (`durum=eskidi` belgeyi arşivler, `kabul` kararı kabul eder, `yapıldı` beklenen kapatır).
- **Sorular ve Beklenenler:** `S-n` sayfaları soru, `B-n` sayfaları beklenen olur; "Cevaplananlar" kitabındaki soru cevaplı gelir (cevap, sizin son yorumunuzdan). Dizin sayfaları atlanır.
- **Etiketler:** belge gövdesinin sonuna `Etiketler: #ad` satırı eklenir; arama bulur.
- **Görseller ve ekler:** dosya deposuna alınır ve belgede yeni adrese bağlanır. Çalıştırılabilir gibi izin verilmeyen dosyalar `uyarı:` ile atlanır.
- **Aynı spec/karar numarası:** başlıkta `spec-0004 ·` ya da `ADR-4 ·` öneki varsa numara korunur.

Uyarıları ve eşlemeleri okuyup gerekirse `--map` ekleyerek yeniden deneyin.

**3.3 Gerçek aktarım ve ikinci çalıştırma:**

```sh
tt import-bookstack /data/import/bs.json --map "SR.IMS=SRI" --map "InstaAnalytic=IA" --ceo "Ad Soyad"
tt import-bookstack /data/import/bs.json --map "SR.IMS=SRI" --map "InstaAnalytic=IA" --ceo "Ad Soyad"
```

İkinci komutta tüm `created` sayıları sıfır olmalıdır. Bir belge BookStack'te sonradan değiştiyse TabTab'taki sürümü ezilmez: belgede bir **çakışma önerisi** açılır, kabul edip etmemeye siz karar verirsiniz.

## 4. Doğrulayın {#dogrulama}

Aktarımdan hemen sonra, kimse yeni kayıt girmeden:

```sh
tt import-verify --source plane /data/import/plane.json
tt import-verify --source bookstack /data/import/bs.json
```

Her satır `OK` ya da `FARK` (beklenen, TabTab) yazar. Sonda **DOĞRULAMA BAŞARILI** görmeli ve çıkış kodu 0 olmalıdır (`echo $?`). Doğrulama yalnız okur; sayılar ve kimlikler karşılaştırılır (Plane için iş anahtarı `KOD-<sıra>`, cycle ve modül üyelikleri, ilişkiler, durum dağılımı; BookStack için her sayfanın karşılığı, açık soru ve beklenen sayıları). Bir kayıt eksikse kimliğiyle listelenir.

Sonra gözle de bakın: bir iki belgeyi açıp görsellerin geldiğine, bir işte yorumların ve ilişkilerin yerinde olduğuna, Ayarlar > Denetim'de aktarımın `importPlane` ve `importBookStack` olayları olarak kayıtlı olduğuna bakın. Aktarılan spec'ler **taslak** gelir; imza gereken olanları yeniden imzalayacaksınız.

## 5. Bir hafta birlikte yaşayın {#paralel}

Eski sistemler salt okunur kalsın, ekip TabTab'ı kullansın. Bu sürede eski sistemde yine de yeni bir şey girildiyse dökümü yeniden alıp aktarımı yeniden çalıştırabilirsiniz: yeni kayıtlar eklenir, sizin TabTab'taki düzeltmeleriniz ezilmez, çakışmalar uyarı olarak çıkar.

## 6. Kapatma ve temizlik {#kapatma}

Hafta sorunsuz geçtiyse:

1. Son bir yedek ve son bir `import-verify` çalıştırın (yukarıdaki komutlar).
2. Konteynerdeki döküm dosyalarını silin (içlerinde işlerin ve notların tamamı vardır):

```sh
docker compose --project-name tabtab --env-file release.env -f compose.yaml exec -T tabtab rm -rf /data/import
```

3. Mac'teki `plane.token` dosyasını silin; Plane ve BookStack'te kullandığınız API belirteçlerini iptal edin.
4. Plane ve BookStack'i kapatın ya da arşiv olarak salt okunur bırakın.

Geri dönmek isterseniz 1. adımdaki yedeği `./stack tabtab restore <dosya> --identity ~/tabtab-backup.key` ile yüklersiniz; yedek, aktarımdan önceki halidir.

## Sorun giderme {#sorun}

| Belirti | Ne yapılır |
|---|---|
| `--fetch` bağlanamıyor (`ECONNREFUSED`, zaman aşımı) | Adres konteynerden erişilemiyor. Aynı Mac'teyse `host.docker.internal` yerine Mac'in LAN adresini deneyin. Hiç olmazsa dökümü başka yolla alın: BookStack için veritabanı dışa aktarımı, Plane için API'den kendi betiğiniz; döküm biçimi depodaki `docs/specs/spec-0006-veri-aktarimi.md` içinde tanımlıdır. |
| `kullanım: …` ve çıkış 2 | Bayrak ya da dosya eksik. Komutun tamamını yukarıdan kopyalayın; `--map` ve `--member` değerleri `Ad=DEĞER` biçiminde olmalı. |
| `uyarı: proje … atlandı` | Plane proje kısaltması 2-5 büyük harf değil. `--map "ESKI=YENI"` verin. |
| Dosya konteynerde yok | `tt_put <dosya>` çalıştırdınız mı? Konteyner yeniden başlarsa `/data/import` kalır, ama `./stack tabtab restore` sonrası yeniden koymanız gerekebilir. |
| `import-verify` FARK diyor | Bir kayıt eksik ya da sonradan değişmiş olabilir. Eksikler kimlikle listelenir; aktarımı yeniden çalıştırın. TabTab'ta sonradan yaptığınız durum/cycle değişiklikleri de fark olarak görünür. |
| Yazma işlemleri 503 veriyor | Güncelleme ya da geri yükleme sürüyor; bitince yeniden deneyin. |

Yardıma ihtiyaç duyarsanız komut çıktısındaki `uyarı:` satırlarını olduğu gibi paylaşın; belirteç ve döküm içeriği bu satırlarda yer almaz. Genel sorular için [SSS](/yardim/sss#gecis).
