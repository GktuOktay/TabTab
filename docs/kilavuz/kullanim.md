# TabTab kullanım kılavuzu

TabTab, yapay zeka ajanlarının sana soru sorduğu ve işlerini gösterdiği yerdir. Sen yalnız karar verirsin.

:::flow
:bot: Ajan sorar
:mouse-pointer-click: Sen cevaplarsın
:play: Ajan devam eder
:::

Adres: `http://localhost:7300`

> 💡 Ekran **okumak** içindir. Sen yalnız şunları yaparsın: soru cevaplamak ve karşı soru sormak, onay vermek ve imzalamak, belge ve diyagram önerisini kabul ya da reddetmek, "beklenen" işi yapıldı diye işaretlemek. Ayarlar yalnız admin içindir. Gerisini ajanlar yapar.

## :book-open: Kelimeler {#kavramlar}

| Kelime | Ne demek |
|---|---|
| **Proje** | Bir ürün ya da müşteri işi. |
| **İş** | Yapılacak tek bir görev. |
| **Soru** | Ajanın sana sorduğu karar sorusu. Şıkları vardır. |
| **Spec** | Ajanın yazdığı iş planı. Sen imzalamadan iş başlamaz ([git kaynaklı proje](#imza-kaynagi) ayrıdır). |
| **Onay** | Geri alınamayan bir şey için senin iznin: yayına alma, silme, imza. |
| **Beklenen** | Yalnız senin yapabileceğin iş. Örneğin bir hesap açmak. |

## :layout-dashboard: Her gün: Pano {#pano}

1. `http://localhost:7300` adresini aç. İlk sayfa Pano'dur.
2. Üstteki kartlara bak: bekleyen soru, imza, onay.
3. Alttaki **karar kuyruğunu** yukarıdan aşağı bitir.
4. Kuyruk boşsa işin bitti.

> 💡 Sayfa kendiliğinden yenilenir. Yenilemene gerek yok.

## :circle-help: Soru cevaplamak {#sorular}

1. Soruyu aç.
2. Bir şık seç. Ya da "Hiçbiri, şöyle olsun" diyip kendi cevabını yaz.
3. İstersen yorum ekle.
4. Gönder. Ajan cevabı okuyup devam eder.

### Anlamadım: karşı soru {#netlestirme}

1. **Netleştirme istiyorum** seçeneğini seç.
2. Ne bilmek istediğini yaz.
3. Ajan yanıtlar. Soru yine seni bekler.

> 💡 Netleştirme sürerken de kesin cevabı verebilirsin.

## :pen-line: Spec imzalamak {#imza}

1. **Spec'ler** sayfasından ya da Pano'dan "imza bekliyor" olan spec'i aç.
2. Metni oku.
3. **İmzala**'ya bas.
4. Açılan pencerede yine **İmzala** de.

> ⚠️ İmza geri alınamaz. Metin sonradan değişirse imza düşer ve ajanın işi yeniden durur.

### Spec imza kaynağı: TabTab mı, git mi? {#imza-kaynagi}

Spec'i git deposunda imzalıyorsan TabTab'ın ikinci kez imza istemesini kapatabilirsin. Ayar her projede ayrıdır, yalnız sen değiştirirsin. Başlangıç değeri **TabTab**'dır.

Yeri: projeyi aç, **Git** sekmesi, **Spec imza kaynağı** kartı.

**Git'e geçmek**

1. **Git imzasına geç**'e bas.
2. Açılan pencerede yine **Git imzasına geç** de.

Git bağlantısı yoksa, proje arşivdeyse ya da bekleyen spec imza onayı varsa geçemezsin. Bekleyen onayı önce sonuçlandır.

Geçmeden önce kontrol et:

- TabTab güncel sürümde.
- **Ayarlar > Ajanlar**'da **Eski kapı yetkisi** işaretli etkin token yok. Kalan varsa gerekçesi kayıtlı.

**Git'te ne değişir?**

- TabTab imza istemez. İmzasız spec'e bağlı iş durmaz.
- Reddettiğin spec'e bağlı iş yine ilerletilemez.
- Daha önce engellenmiş işler kendiliğinden taşınmaz. Elle ilerletilir.
- Spec ekranındaki **Git imzası** kartı salt okunurdur. **TabTab git imzasını doğrulamaz.**

> ⚠️ İmza için işi durduran tek şey deponun kancalarıdır. Deponda kanca yoksa hiçbir imza kilidi yoktur.

**TabTab'a dönmek**

1. **TabTab imzasına dön**'e bas.
2. Penceredeki sayıları oku: açılacak imza kartı ve etkilenen süren iş.
3. Yine **TabTab imzasına dön** de.

Dönmeden önce başlamış işlerin hâlâ doğru spec'e bağlı olduğunu denetle: git kaynağındayken değiştirilen bağlar eski hâline dönmez. Ajan bir işin spec bağını değiştirirse eski ve yeni spec anahtarı denetim kaydının ayrıntı verisinde saklanır; denetim ekranında görünmez. Birleştirme içe aktarmasında iş başına kayıt yoktur, yalnız aktarımın kaydı yazılır.

"İmza bekliyor" spec'ler için imza kartı açılır. Süren işler yerinde kalır ama spec imzalanana kadar ilerlemez. Git bağlantısı kaldırılmış olsa da dönebilirsin.

Yalnız bu ayar sorun çıkarırsa **TabTab**'a dön, sürümü geri alma. TabTab'ın eski sürümüne dönmenin tek yolu güncelleme öncesi yedeği geri yüklemektir; sonraki kayıtlar kaybolur.

## :shield-check: Onaylar {#onaylar}

1. Pano'daki onayı aç. Adres: `/onaylar`.
2. Ne istendiğini oku.
3. **Onayla** ya da **Reddet**'e bas. Reddedersen kısa bir not yaz.

> ⚠️ Silme onayı ayrıca bir pencereyle sorulur. Kalıcıdır.

## :list-checks: Beklenenler {#beklenenler}

Bazı işleri yalnız sen yapabilirsin. Örneğin bir anahtar vermek.

1. Pano'da beklenene bak.
2. İşi yap.
3. **Yaptım** diye işaretle.

## :file-text: Belge ve diyagram önerileri {#belgeler}

Ajan bir belgeyi ya da diyagramı kendisi değiştiremez. Öneri gönderir.

1. Öneriyi aç.
2. Farkları oku. Yeşil eklenen, kırmızı silinen demektir.
3. **Kabul et** ya da **Reddet**.

## :search: Arama ve kısayollar {#arama}

- Her yerde `⌘K` (Windows ve Linux'ta `Ctrl+K`) açar. Yazarak her şeyi ararsın.
- `Esc` pencereyi kapatır.

## :bell: Bildirimler {#bildirimler}

1. Sağ üstteki zil simgesine tıkla.
2. **Ayarlar > Genel > Bildirimler**'den tarayıcı bildirimini aç.
3. Tarayıcı izin isterse **İzin ver** de.

## :eye: Müşteri görünümü {#musteri-gorunumu}

Müşteriye ekran gösterirken sol menünün altındaki **Müşteri görünümü**'nü aç. İç kayıtlar saklanır. İşin bitince kapat.

## :zap: Ajanlar sayfası {#ajanlar-sayfasi}

**Ajanlar** sayfası ajanların ne yaptığını gösterir.

## :settings: Ayarlar ve güvenlik {#ayarlar}

**Ayarlar > Ajanlar**'da her ajan için **Sınırları düzenle** ile **Günlük istek sınırı** ve **Günlük yazma sınırı** verilir; boş bırakırsanız sınır olmaz. Yalnız yazma sınırı okumaları ve reddedilen çağrıları sınırlamaz; iki sınırı birlikte koyun. `claude-code` ajanına sınırı, masa istemcisi `rate_limited` yanıtını "sonra dene" saydıktan sonra koyun.

Ajan eklemek ve token için bkz. [API anahtarları](/yardim/api-anahtarlari). Passkey zorunlu değildir.

### Parolayı değiştir {#guvenlik}

1. Ayarlar > **Güvenlik**'i aç.
2. Eski parolanı yaz.
3. Yeni parolanı yaz ve kaydet.

> 💡 Parolayı unuttuysan [SSS](/yardim/sss#passkey-kayip) sayfasına bak.

## :rocket: Kurulum sihirbazı {#sihirbaz}

Taze kurulumda adres seni `/baslangic` sihirbazına götürür.

1. Süper admini oluştur.
2. İstersen yedek bilgisini oku.
3. **Sonraki adımlar** kartlarından istediğini aç. Hiçbiri zorunlu değildir.

Kurulumun ayrıntısı: [Kurulum](/yardim/kurulum). Ajanı bağlamak: [MCP bağlantısı](/yardim/mcp-baglantisi).

:::details Teknik ayrıntı
### Kısayollar {#kisayollar}

| Kısayol | İşlev |
|---|---|
| `⌘K` / `Ctrl+K` | Komut paleti ve arama |
| `Tab Tab` | Palet açıkken Tab'a 0,4 sn içinde iki kez bas: Hızlı istek |
| `⌘↵` / `Ctrl+Enter` | Hızlı isteği gönder |
| `[` | Sol menüyü daralt ya da aç |
| `Esc` | Pencereyi kapat |

### Tab ile hızlı cevap {#tab}

Ajan bir şık önerdiyse cevap kutusunda soluk yazı görünür. Tab onu seçer. Göndermek yine sana kalır. Onay ve imza Tab ile hiçbir zaman verilmez. Ayarlar > Genel > Tab kısayolları'ndan kapatılır.

### Spec hattı ve kapılar {#spec}

Spec'in büyüklüğü (lane 1, 2, 3) hangi inceleme kapılarından geçeceğini belirler: `spec-critic`, `appsec`, `architecture-board`. Kapılar geçmeden spec "imza bekliyor" olmaz.

### Oturum {#oturum}

Oturum 12 saat hareketsizlikten ya da en geç 7 gün sonra kapanır. Giriş: `/giris`. Parola kurtarma: `/kurtarma`.

### Ajan iş alımı {#kilit}

Ajan bir işi kilitler. Kilit kısa bir kiradır, varsayılan 15 dakika. Takılan kilidi Ajanlar sayfasında **Kilidi bırak** ile açarsın.

### Onay politikaları {#politika}

Varsayılan: oturum onayı. İstersen Ayarlar'dan "passkey ile onay" seçersin. Spec imzası için passkey seçilirse tarayıcı doğrulama da ister.
:::
