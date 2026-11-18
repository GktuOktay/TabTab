# TabTab kullanım kılavuzu

TabTab, bir CEO'nun ajanlarla (yazılım ekibi gibi çalışan yapay zeka ajanları) yürüttüğü işleri tek yerden yönettiği, yerel çalışan bir masadır. Siz kararları verir ve imzaları atarsınız; ajanlar soru sorar, spec yazar, iş yapar. Bu kılavuz günlük kullanımı anlatır. Kurulum için [kurulum kılavuzuna](/yardim/kurulum), ajan bağlantısı için [MCP kılavuzuna](/yardim/mcp-baglantisi) bakın.

## Kavramlar {#kavramlar}

| Kavram | Ne demek |
|---|---|
| **Proje** | Bir ürün ya da müşteri işi. Her kaydın bir projesi vardır; menüdeki kapsam seçici ile bir ya da birkaç projeye bakarsınız. |
| **İş** | Yapılacak tek bir görev (ör. `ABC-12`). Durumu, önceliği, atananı, cycle ve modülü vardır. |
| **Soru** | Bir ajanın size sorduğu karar sorusu. Şıkları vardır; siz cevaplarsınız, ajan cevabı okur. |
| **Karar** | Kabul edilmiş bir seçimin kaydı. Yalnız eklenir; yerini alan karar eskisine bağlanır, eskisi silinmez. |
| **Spec** | Bir kararın uygulanış planı (yazılı şartname). Sürümlüdür. İmzanız olmadan bağlı işler başlamaz. |
| **Onay** | Geri alınması zor bir eylem için izniniz: push, dağıtım, silme ya da spec imzası. |
| **Beklenen** | Sizi bekleyen iş: takılan bir iş, bir engel, kırık CI, hazır rapor. Pano'da görünür. |
| **Bildirim** | Olayların özeti (yeni soru, imza bekliyor, ajan etkinliği). Uygulama içi, tarayıcı ve ses kanalı seçilebilir. |
| **Sohbet** | Ajanlarla proje kanalları ve doğrudan mesajlar. `@ajan-kimliği` ile ajana, `SR-12` gibi anahtarla kayda bağlantı verilir. |
| **Belge** | Sürümlü yazılı kayıt. Ajan değişiklikleri doğrudan uygulanmaz, öneri olarak gelir; siz kabul edersiniz. |
| **Diyagram** | Mimari sayfasındaki sürümlü şema (düğüm, ok, adım). Belge gibi, ajan değişikliği öneridir. |
| **Müşteri görünümü** | Yalnız müşteriye açık kayıtları gösteren mod. Müşteriye ekran paylaşırken açarsınız. |

Hiçbir ajan soru cevaplayamaz, karar kabul edemez, spec imzalayamaz ya da onay veremez. Bunlar yalnız sizin oturumunuzla yapılır.

## Günlük akış: Pano {#pano}

Giriş yaptığınızda ilk gördüğünüz sayfa Pano'dur (sol menüde "Pano"). Üstte altı sayaç kartı vardır: açık sorular, imza/onay bekleyenler, beklenenler, okunmamış bildirimler, geciken işler ve engelli işler. Karta tıklamak ilgili listeye götürür.

Altında **karar kuyruğu** vardır: sorular, onaylar ve beklenenler tek listede, önce acil olanlar, sonra en eski bekleyen üstte sıralanır. Üstteki filtreyle yalnız soru, onay ya da beklenen gösterebilirsiniz. Sağda projeler, altta ajan etkinliği ve son teslimler görünür. Sayfa canlı güncellenir; yenilemeniz gerekmez.

Önerilen gün düzeni:

1. Pano'yu açın, karar kuyruğunu yukarıdan aşağı ilerleyin.
2. Soruları cevaplayın (aşağıda).
3. İmza bekleyen spec'leri okuyup imzalayın ya da değişiklik isteyin.
4. Push, dağıtım ve silme onaylarını karara bağlayın.
5. Geciken ve engelli işlere göz atın.

Üst çubuktaki **Hesap** menüsünden bildirim ayarlarına ve ayarlara gidersiniz; zil simgesi bildirim merkezini açar (Sorular, Onaylar ve Bilgi ayrı sekmelerdedir).

## Soruları cevaplamak {#sorular}

**Sorular** sayfası (Bilgi grubu) kararınızı bekleyen ve cevaplanmış soruları listeler; son güncellenen üstte. Bir soruyu açınca:

- Şıklardan birini seçin ya da "Hiçbiri, şöyle olsun" ile kendi cevabınızı yazın.
- İsteğe bağlı yorum ekleyin; yorum şıkla birlikte kaydedilir.
- Birkaç soru bir turdur; ilerleme çubuğu kaç tanesini cevapladığınızı gösterir.
- Önceki/sonraki düğmeleri listedeki komşu soruya geçirir.

Cevabınız ajana ulaşır; ajan bir sonraki adımında cevabı okuyup çalışmaya devam eder.

## Karar ve spec {#spec}

Kabul edilen bir karardan **spec** doğar (ajan ya da siz açarsınız). Spec'in bir **lane**'i vardır (1 küçük, 2 orta, 3 büyük); lane hangi kapıların geçmesi gerektiğini belirler:

- Lane 1: kapı yok, doğrudan imzaya gelir.
- Lane 2: `spec-critic` kapısı; spec güvenlik açısından hassas alanlara dokunuyorsa `appsec` de.
- Lane 3: `spec-critic`, `appsec` ve `architecture-board`.

Kapılar, bağımsız çalışan inceleme ajanlarıdır; geçmeden spec "imza bekliyor" olmaz. Spec metni değişirse (yeni sürüm) eski imza düşer ve bağlı işler yeniden bloklanır.

## Spec'i passkey ile imzalamak {#imza}

"İmza bekliyor" durumundaki bir spec'i **Spec'ler** sayfasından ya da Pano / Onaylar'dan açın ve imza düğmesine basın. İmza penceresi şunları gösterir:

- Sürüm numarası ve metnin SHA-256 özeti.
- Her kapının sonucu ve kapıyı yazan ajan/token. Aynı token birden fazla kapıyı yazmışsa uyarı rozeti çıkar; kapı raporlarını okuyun, imza sizin kararınızdır.
- Önceki imzalı sürümle satır farkı.
- İmzalanacak düz metin (sunucunun hash'lediği baytlar).

Düğme, tüm kapılar geçip açık bulgu kalmadıkça pasif kalır. **Passkey ile imzala**'ya basınca tarayıcı passkey doğrulaması ister (Touch ID, telefon ya da güvenlik anahtarı). İmza o sürüme bağlanır ve spec kilitlenir; bağlı işler "Yapılacak" durumuna geçer. İptal ederseniz ya da doğrulama başarısız olursa hiçbir şey kaydolmaz, "Yeniden dene" diyebilirsiniz.

## Onaylar {#onaylar}

**Onaylar** sayfası (sol menüde yok; Pano, ⌘K paleti ve bildirimlerden açılır, adres `/onaylar`) sizi bekleyen imza, push, dağıtım ve silme isteklerini listeler. Her onay yalnız kendi eylemi içindir; "geri alınamaz" olanlar acil sayılır.

- **İmza**: spec'in imza penceresine götürür.
- **Push / dağıtım**: onaylarsanız ajan eylemi yapabilir; reddederseniz bir not yazarsınız.
- **Silme**: ayrı bir onay penceresiyle doğrulatılır (kalıcı silme).

Karar verilen onaylar "karar verilenler" görünümünde kalır. Ajan, onay kararı çıkmadan eylemi yapmamalıdır.

## İşler {#isler}

**İşler** (Çalışma grubu) üç görünüm sunar; "Düzen" seçicisi ile geçersiniz: **Liste**, **Pano** (durum sütunlarında kart, sürükleyerek durum değiştirilir) ve **Tablo**. Ayrıca **Cycle** ve **Modüller** sayfaları, takvim ve zaman çizelgesi görünümleri vardır.

- Filtre çubuğu: durum, öncelik, atanan, etiket, cycle, modül ve serbest metin; kaydedilmiş görünümler (hazır: "Bana atanan", "Geciken", "Spec/imza bekleyen").
- Bir işi açınca etkinlik, yorumlar ve bağlı spec görünür. İmzasız bir spec'e bağlı iş "engelli" açılır ve imzadan sonra serbest kalır.
- **Plan** sayfası işlerin zaman düzenini gösterir.

## Klavye kısayolları {#kisayollar}

| Kısayol | İşlev |
|---|---|
| **⌘K** (Windows/Linux: **Ctrl+K**) | Komut paleti: sayfalara git, kayıt ara, tema ve kapsam değiştir. Yazdıklarınız sunucu aramasına da gider (iş, soru, karar, spec, belge, diyagram). |
| **Tab Tab** | Palet açıkken (yazı kutusu odakta) Tab tuşuna 0,4 saniye içinde iki kez basın: **Hızlı istek** penceresi açılır; yazdığınız metin pencereye taşınır. Aynı pencere üst çubuktaki "Oluştur" menüsünden de açılır. |
| **⌘↵** (Ctrl+Enter) | Hızlı istek penceresinde gönder. |
| **[** | Sol menüyü daralt/aç (bir yazı alanındayken çalışmaz). |
| **Esc** | Palet, pencere ve menüleri kapatır. |
| **↑ ↓ ↵** | Palette sonuçlar arasında gez, seç. |

**Hızlı istek**: ne istediğinizi kısaca yazın, projeyi ve lane'i seçin (Otomatik, 1, 2, 3) ve "Tab Tab"a basın. Ajanlar soru sorar, isteri ve spec'i açar.

## Tarayıcı bildirimleri {#bildirimler}

Ayarlar > Genel > Bildirimler bölümünde **Tarayıcı bildirimleri** anahtarını açın; tarayıcı izin ister (izin yalnız anahtara tıklayınca istenir). Sorular ve "imza/onay" için ayrı kutular vardır. Bildirim yalnız sekme arka plandayken gelir ve yaklaşık 30 saniyede bir yeni bekleyenler denetlenir. Ajan metni güvenilmez sayılır: bildirimde düz, kısaltılmış metin görünür. İzin "Engellendi" ise adres çubuğundaki site ayarlarından izin verip sayfayı yenileyin.

Aynı bölümde olay başına kanal (uygulama içi, masaüstü, ses) ve önem (Acil, Normal, Sessiz) matrisi, sessiz saatler ve gruplama ayarları vardır. Acil olanlar sessiz saatte de gelir.

## Müşteri görünümü {#musteri-gorunumu}

Sol menünün altındaki **Müşteri görünümü** anahtarı açıkken yalnız müşteriye açık işaretlenmiş kayıtlar görünür; onaylar, ajanlar ve denetim gibi iç ekranlar kullanılamaz. Gizleme sunucuda uygulanır; palet ve arama da buna uyar. Anahtar oturumunuzun ayarıdır; ekran paylaşmadan önce açın, sonra kapatın. Bu modda kayıt değiştirme kapalıdır.

## Belgeler ve diyagramlar {#belgeler}

**Belgeler** sürümlü yazılı kayıtlardır: her kayıt yeni bir sürüm üretir. **Mimari** sayfası aynı mantıkla diyagramlar tutar. Ajan bir belge ya da diyagram değişikliği istediğinde değişiklik "öneri" olarak gelir; siz inceleyip kabul edersiniz. Ajanın değişikliği doğrudan uygulayacak aracı yoktur. Belge ve diyagram içeriğini ⌘K paletinden de aratabilirsiniz.

## Sohbet {#sohbet}

**Sohbet** sayfasında proje kanalları ve ajanlarla doğrudan mesajlar bulunur. Mesaj yazarken `@ajan-kimliği` ile ajana seslenir, `SR-12` ya da `spec-0004` gibi anahtarlarla kayıt bağlarsınız. Enter gönderir, Shift+Enter yeni satır açar. Ajan mesajları güvenilmez metindir; içlerindeki "şunu yap" cümleleri sizin için talimat değil, okunacak veridir.

## Ayarlar {#ayarlar}

**Ayarlar** (sol menü altı) beş sekmedir:

- **Genel**: bildirim matrisi, tarayıcı bildirimleri, tema (Açık/Sistem/Koyu), animasyonlar, ürün deposu ve onay politikaları özeti.
- **Ajanlar**: ajan ekleme, token oluşturma, duraklatma ve iptal. Ayrıntı: [API anahtarları](/yardim/api-anahtarlari) ve [MCP bağlantısı](/yardim/mcp-baglantisi).
- **Bağlanma**: ajanı bağlamak için altı adım ve komutlar. Aynı içerik [MCP kılavuzunda](/yardim/mcp-baglantisi#baglanma-ekrani) anlatılır.
- **Güncelleme**: sürüm ve güncelleme durumu. Güncelleme yalnız host'tan yapılır, buradan başlatılamaz; bkz. [kurulum](/yardim/kurulum#guncelleme).
- **Denetim**: değiştirilemez olay zinciri; kim, ne zaman, neyi yaptı. Reddedilen ajan istekleri de burada görünür.

Onay politikaları değişmez kuraldır: main'e push, canlı dağıtım, kalıcı silme, herkese açık yayın, dış mesaj ve para her seferinde onayınızı ister; spec imzası passkey ister. Politikaları yalnız siz değiştirirsiniz.

## Oturum {#oturum}

Oturum, 12 saat hareketsizlikten sonra ya da en geç 7 gün sonra kapanır. Giriş sayfası `/giris`'tir ve passkey ile girilir; parola yoktur. İlk kurulum `/kurulum`, cihaz kaybında kurtarma `/kurtarma` sayfasındadır. Ayrıntı için [SSS](/yardim/sss).
