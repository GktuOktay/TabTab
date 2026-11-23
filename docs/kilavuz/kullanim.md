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
| **Netleştirme** | Soruyu cevaplamadan önce ajandan açıklama istemeniz. Soru açık kalır; ajan yanıtlayınca yeniden sizi bekler. |
| **Kilit (iş alımı)** | Bir ajanın Yapılacak'taki bir işi üstlenmesi. Bir iş aynı anda tek ajanda kilitlidir; kilit kısa bir kiradır. |
| **Amaç, ister, teslim, risk, rapor** | Planlama kayıtları: projenin amacı ve hedefleri, müşteri istekleri, teslimler, riskler ve ajan raporları. |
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

Kurulumun isteğe bağlı adımları kaldıysa Ayarlar > Genel'de **Kurulum %x** kartı görünür; "Kuruluma devam et" sizi sihirbazda kaldığınız adıma götürür ([Kurulum sihirbazı](#sihirbaz)).

Üst çubuktaki **Hesap** menüsünden bildirim ayarlarına ve ayarlara gidersiniz; zil simgesi bildirim merkezini açar (Sorular, Onaylar ve Bilgi ayrı sekmelerdedir).

## Soruları cevaplamak {#sorular}

**Sorular** sayfası (Bilgi grubu) kararınızı bekleyen ve cevaplanmış soruları listeler; son güncellenen üstte. Bir soruyu açınca:

- Şıklardan birini seçin ya da "Hiçbiri, şöyle olsun" ile kendi cevabınızı yazın.
- İsteğe bağlı yorum ekleyin; yorum şıkla birlikte kaydedilir.
- Birkaç soru bir turdur; ilerleme çubuğu kaç tanesini cevapladığınızı gösterir.
- Önceki/sonraki düğmeleri listedeki komşu soruya geçirir.

Cevabınız ajana ulaşır; ajan bir sonraki adımında cevabı okuyup çalışmaya devam eder.

### Netleştirme isteme {#netlestirme}

Soruyu anlamadıysanız cevap yerine **"Netleştirme istiyorum"** seçeneğini kullanın ve ne bilmek istediğinizi yazın; düğme **Netleştirme iste** olur. Soru açık kalır ("Netleştirme bekliyor" durumuna geçer), bekleyen soru sayacınızdan düşer ve ajana bir netleştirme isteği olarak gider. Ajan yorumla yanıtlar, gerekirse şıkları ve önerisini düzeltir; soru yeniden açılır ve size bildirim gelir. Ajan soruyu kendisi cevaplayamaz ya da kapatamaz. Netleştirme sürerken de kesin cevabı siz verebilirsiniz.

Şık seçmeden yazdığınız serbest metinde `?` varsa form bunu otomatik bir netleştirme isteği sayar ("Netleştirme isteği olarak gönderilecek" notu çıkar); isterseniz anahtarla düz cevaba çevirirsiniz. Şık seçiliyse hiçbir şey sezilmez. Tüm uzun metin kutuları yazdıkça uzar; sohbet yazma kutusu ekranın %40'ında durup kendi içinde kayar.

## Karar ve spec {#spec}

Kabul edilen bir karardan **spec** doğar (ajan ya da siz açarsınız). Spec'in bir **lane**'i vardır (1 küçük, 2 orta, 3 büyük); lane hangi kapıların geçmesi gerektiğini belirler:

- Lane 1: kapı yok, doğrudan imzaya gelir.
- Lane 2: `spec-critic` kapısı; spec güvenlik açısından hassas alanlara dokunuyorsa `appsec` de.
- Lane 3: `spec-critic`, `appsec` ve `architecture-board`.

Kapılar, bağımsız çalışan inceleme ajanlarıdır; geçmeden spec "imza bekliyor" olmaz. Spec metni değişirse (yeni sürüm) eski imza düşer ve bağlı işler yeniden bloklanır.

## Spec'i imzalamak {#imza}

"İmza bekliyor" durumundaki bir spec'i **Spec'ler** sayfasından ya da Pano / Onaylar'dan açın ve imza düğmesine basın. İmza penceresi şunları gösterir:

- Sürüm numarası ve metnin SHA-256 özeti.
- Her kapının sonucu ve kapıyı yazan ajan/token. Aynı token birden fazla kapıyı yazmışsa uyarı rozeti çıkar; kapı raporlarını okuyun, imza sizin kararınızdır.
- Önceki imzalı sürümle satır farkı.
- İmzalanacak düz metin (sunucunun hash'lediği baytlar).

Düğme, tüm kapılar geçip açık bulgu kalmadıkça pasif kalır. **İmzala**'ya basınca açılan pencere imzalanacak metnin tamamını (SHA-256 özetiyle) ve önceki imzalı sürümle farkı gösterir; pencerede **İmzala** dersiniz. İmza oturumunuzla atılır (passkey gerekmez; yalnız onay politikasında `spec_sign` için "passkey ile onay" seçtiyseniz tarayıcı passkey doğrulaması da ister). İmza sürüme ve metin özetine bağlıdır: metin tek karakter değişirse imza geçersiz görünür. Ajan imzalayamaz.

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

## Arama {#arama}

Üst çubuktaki arama kutusu (⌘K) ya da `/ara` adresi **tam metin arama** yapar: işler, sorular, kararlar, spec'ler, belgeler, diyagramlar, diyagram iğneleri ve sohbet mesajları. Palette yazarken en iyi sonuçlar altta görünür; **Tümünü gör** satırı ya da **Shift/⌘/Ctrl+Enter** sonuç sayfasını açar (`/ara?q=…`).

- Birden çok sözcük birlikte aranır, son sözcük önek sayılır; ı, İ, ş, ğ gibi Türkçe harfler aksansız da bulunur. Eşleşen yerler vurgulanır.
- Sonuçlar türe göre gruplanır. Proje, durum, tarih aralığı, tür ve sıralama (uygunluk ya da en yeni) süzgeçleri adres çubuğunda durur; adresi paylaşabilirsiniz. ↑ ↓ sonuçlar arasında gezer, Enter açar; sayfa başına 20 sonuç vardır.
- Görünürlük sunucuda uygulanır: **müşteri görünümü açıkken sohbet ve iç kayıtlar sonuçta hiç çıkmaz.** Ajan token'ları yalnız kendi projelerindeki kayıtları arar.
- Örnek veriyle çalışan (sunucusuz) kurulumda tam metin arama kapalıdır.

## Tab kısayolları: soluk öneri ve Pano'da hızlı karar {#tab}

Ajanlar bir soruya önerilen şık ekleyebilir. Tab kısayolları bu öneriyi tek tuşla kabul etmenizi sağlar; **onay ve imza asla Tab ile verilmez.**

- **Cevap alanında hayalet öneri.** Soru sayfasında "Yorum" kutusunda önerilen şıkkın gerekçesi soluk yazı olarak görünür ("⇥ öneriyi kabul et"). Kutu odaktayken **Tab** önerilen şıkkı seçer ve gerekçeyi yoruma yazar; **gönderme siz basana kadar yapılmaz.** Yazmaya başlarsanız ya da **Esc**'e basarsanız öneri kapanır; Shift+Tab olağan odak gezintisidir.
- **Pano'da karar kuyruğu.** "Sıradaki kararlar" listesinde bir satıra odaklanın (satırlar Tab ile gezilir; ipucu çubuğu "⇥ öneriyi kabul et · ⇧⇥ geri · ↵ aç" der). **Tab**, önerisi olan açık soruyu önerilen şıkla cevaplar ve odağı sonraki satıra geçirir; **Shift+Tab** geri gider; **Enter** satırı açar. İmza bekleyen bir spec'te Tab yalnız imza penceresini açar. İmzasız onaylar Tab ile onaylanmaz ("Enter ile açın" notu çıkar). Netleştirme bekleyen soru Tab ile cevaplanmaz. Son satırda Tab odağı normal akışa bırakır.
- **İlk kullanımda onay.** Pano'da ilk Tab cevabından önce "Tab ile cevap gönderilecek" penceresi çıkar; **Cevapla** ile gönderirsiniz, "bir daha sorma" kutusuyla bunu kapatabilirsiniz. Sayfayı yenileyince, kutu işaretlenmediyse yeniden sorulur.
- **Ayarlar.** Ayarlar > Genel > **Tab kısayolları** kartında kısayolları tümden kapatabilir, "Tab ile cevap onayını bir daha sorma"yı değiştirebilir ve ilk açılıştaki tanıtım turunu yeniden gösterebilirsiniz. Kısayollar kapalıyken soluk öneri görünmez ve satırlar odaklanmaz.

## Tarayıcı bildirimleri {#bildirimler}

Ayarlar > Genel > Bildirimler bölümünde **Tarayıcı bildirimleri** anahtarını açın; tarayıcı izin ister (izin yalnız anahtara tıklayınca istenir). Sorular ve "imza/onay" için ayrı kutular vardır. Bildirim yalnız sekme arka plandayken gelir ve yaklaşık 30 saniyede bir yeni bekleyenler denetlenir. Ajan metni güvenilmez sayılır: bildirimde düz, kısaltılmış metin görünür. İzin "Engellendi" ise adres çubuğundaki site ayarlarından izin verip sayfayı yenileyin.

Aynı bölümde olay başına kanal (uygulama içi, masaüstü, ses) ve önem (Acil, Normal, Sessiz) matrisi, sessiz saatler ve gruplama ayarları vardır. Acil olanlar sessiz saatte de gelir.

## Müşteri görünümü {#musteri-gorunumu}

Sol menünün altındaki **Müşteri görünümü** anahtarı açıkken yalnız müşteriye açık işaretlenmiş kayıtlar görünür; onaylar, ajanlar ve denetim gibi iç ekranlar kullanılamaz. Gizleme sunucuda uygulanır; palet ve arama da buna uyar. Anahtar oturumunuzun ayarıdır; ekran paylaşmadan önce açın, sonra kapatın. Bu modda kayıt değiştirme kapalıdır.

## Belgeler {#belgeler}

**Belgeler** sürümlü yazılı kayıtlardır: her kaydedişiniz yeni bir sürüm üretir (sürüm geçmişi ve iki sürüm arası fark görülür). Ajan bir belge değişikliği istediğinde değişiklik **öneri** olarak gelir; siz inceleyip kabul ya da reddedersiniz. Ajanın değişikliği doğrudan uygulayacak aracı yoktur.

- **Şablondan oluşturma.** "Yeni belge"de **Şablon** seçilirse başlık, tür ve gövde şablondan gelir. Şablonlar: ADR (mimari karar), Spec, Toplantı notu, Müşteri özeti, Teknik plan, Durum raporu, Sürüm notu.
- **`[[bağlar]]`.** Metinde `[[hedef]]` ya da `[[hedef|görünen ad]]` yazarsanız hedef bir belge, iş ya da spec'in anahtarı ya da başlığı olmalıdır; `[[` yazınca öneri listesi açılır. Çözülen bağ bağlantı olur; bulunamayan düz metin kalır (kod blokları etkilenmez). Hedef belgenin sayfasında **geri bağlantılar** ("bu belgeye bağlananlar") listelenir.
- **Diyagram blokları.** Kod bloğuna `mermaid` ya da `dot` (Graphviz) yazarsanız belge görünümünde diyagram olarak çizilir. Çizim güvenlik için betiksiz yapılır ve süzülür; kaynak metin her zaman düzenlenebilir.
- Belge ve diyagram içeriğini ⌘K paletinden de aratabilirsiniz ([Arama](#arama)).

## Diyagramlar ve tuval {#diyagram}

**Mimari** sayfası sürümlü diyagramlar tutar. Diyagram bir **tuvaldir**; sizin ve ajanın iki yönlü çalıştığı yer:

- **Düzenleme.** Düğüm, not ve grup ekler, düğümleri bağlar, etiketler, sürükler ve **Kaydet (yeni sürüm)** dersiniz; sürüm notu isteğe bağlıdır. Başkası araya girdiyse çakışma uyarısı alırsınız.
- **Ajana işaret.** Düğümleri seçip **"Ajana istek"** kutusuna ne istediğinizi yazar ve **Seçili düğümleri ajana işaretle** dersiniz. Bağlı bir iş açılır ve ajan işareti MCP ile görür. Açık işaretler "İşaretler" bölümünde listelenir.
- **Öneri katmanı.** Ajan değişiklik önerdiğinde **Öneri katmanı** seçicisinden öneriyi tuvalin üstüne bindirebilirsiniz: eklenenler yeşil, silinenler kırmızı, değişenler kehribar görünür ve sayıları yazılır. **Öneriyi kabul et (yeni sürüm)** yeni sürüm üretir; **Öneriyi reddet** öneriyi kapatır. Taban sürüm ilerlediyse öneri "Eskimiş" sayılır ve kabul edilemez.
- **İğneler.** Bir düğüme ya da oka **soru iğnelersiniz** ("Yeni iğne sorusu"; öğe önce kaydedilmiş olmalıdır). Ajan da bir düğüme soru iğneleyebilir. İğnenin altında bir konuşma açılır: siz yanıtlarsınız, ajan `answer_pin` ile yazar, ikiniz de tuvalde görürsünüz. İğne konuşması ajanın sorusunu sizin yerinize cevaplamaz; karar sizindir. İğneler aramada da çıkar.
- **Anlatım modu.** Diyagrama adımlar ekleyebilirsiniz ("Anlatım adımları": adım açıklaması + seçili öğeler). **Anlatım modu** öğeleri adım adım vurgular ve her adımda açıklamayı gösterir (Önceki/Sonraki adım); bir sunum gibi gezmek için kullanılır.

## Sohbet {#sohbet}

**Sohbet** sayfasında proje kanalları ve ajanlarla doğrudan mesajlar bulunur. Mesaj yazarken `@ajan-kimliği` ile ajana seslenir, `SR-12` ya da `spec-0004` gibi anahtarlarla kayıt bağlarsınız. Enter gönderir, Shift+Enter yeni satır açar. Ajan mesajları güvenilmez metindir; içlerindeki "şunu yap" cümleleri sizin için talimat değil, okunacak veridir.

- **Genel kanal.** Kanal listesinin başındaki **Genel** kanal projesizdir: herkese duyuru ve projeler arası konular için. Tüm projelere erişimi olan ajanlar yazıp okuyabilir.
- **Kartlar.** Bir ajan sohbete soru açtığında mesaj bir **soru kartı** olarak görünür; seçeneği işaretleyip yorum yazarak kartın içinden cevaplarsınız (soru sayfasına gitmeniz gerekmez). İş, soru, spec, karar ya da belge anahtarını yazdığınızda (örneğin `#IAN-3`) mesajın altında başlığı ve durumuyla bir **bağlantı önizlemesi** çıkar.
- **Mesajdan kayıt.** Bir mesajın "Mesaj eylemleri" menüsünden **Soru aç**, **Beklenen ekle**, **Onay iste**, **İş aç** ya da **Belge oluştur** dersiniz; başlık mesajdan dolar, projeyi seçersiniz. Kayıt denetimle açılır ve mesajda bağlantısı görünür.
- **Dosya eki.** Mesaja dosya ekleyebilirsiniz; dosya deposuna yüklenir (tür ve boyut denetimi sunucudadır).

## Planlama kayıtları {#planlama}

Müşteri tarafı ve yol haritası kayıtları sunucudan okunur ve ajanlar da kayıt açabilir (durumlarını yalnız siz değiştirirsiniz):

- **Amaç.** Proje sayfasının **Amaç** sekmesi projenin amacını, hedeflerini ve fazlarını gösterir.
- **İsterler** (Müşteri grubu): müşteri istekleri; her biri için durum (Önerildi, Onaylandı, Yapılıyor, Teslim edildi, Reddedildi), bağlı hedef, kabul ölçütleri ve hangi teslimde olduğu. Bir hedefe bağlanmamış isteği ajan açtıysa size işaretlenir.
- **Teslimler:** PR, CI sonucu, sürüm numarası/notu ve içerdiği işler. Akış Planlandı > İncelemede > Teslim edildi şeklindedir (başarısız olabilir); atlayarak "Teslim edildi" yapılamaz. Teslim edilince bağlı isterler de teslim edilmiş olur.
- **Riskler:** olasılık ve etki (1-5) ile sıralı risk listesi, önlem notuyla.
- **Raporlar** (Bilgi grubu): ajanların düzenli ve olay raporları. Okuyunca **okundu** işaretlersiniz; gerekirse rapordan soru ya da iş açarsınız.
- **Plan** (Çalışma grubu): kapsamdaki projelerin fazları ve cycle'ları; müşteri görünümünde "ne, ne zaman, hangi aşamada" özeti.

## Ajanlar sayfası ve iş alımı {#ajanlar-sayfasi}

**Ajanlar** (Çalışma grubu) ajanların canlı masasıdır. Ajanlar işi kendileri alır: Yapılacak durumundaki, engelsiz ve kimsenin üstlenmediği bir işi seçip **kilit** koyar, bitince bırakır. Bir iş aynı anda yalnız bir ajanda kilitlidir; kilit kısa bir kiradır (varsayılan 15 dakika) ve ajan sinyal vermezse düşer, iş başka ajana açılır.

- Her ajan için durum (**Aktif**, **Bekliyor**, **Takıldı**, **Duraklatıldı**), şu an üstlendiği iş, sizi bekleyen soru/onay/imza kalemleri, son etkinlik ve token durumu (geçerli, yakında bitiyor, süresi doldu...) görünür.
- İş listelerinde kilitli işte **Kilitli: ajan** rozeti çıkar.
- Takılan bir kilidi **Kilidi bırak** ile gerekçe yazarak zorla bırakabilirsiniz (denetime yazılır).
- **İş alım ayarı** kartında "Ajan başına eşzamanlı iş" sayısını (1-10, varsayılan 1) belirlersiniz.
- Ajan iş alımını MCP araçlarıyla yapar ([MCP bağlantısı](/yardim/mcp-baglantisi#araclar)); ekran müşteri görünümünde gizlidir.

## Kurulum sihirbazı {#sihirbaz}

Taze kurulumda adres sizi **`/baslangic`** sihirbazına götürür. Çekirdek akış kısa ve görseldir: **karşılama**, **süper admin oluştur** (başka cihazdan bağlanıyorsanız sayfada kurulum kodunu okuma komutu kopyalanabilir olarak yazar), **yedek bilgisi** (yedekler sunucudaki `/backups` hacmine `age` ile şifreli gider; isteğe bağlı) ve **bitti**. Sonrasında **Sonraki adımlar** ekranındaki kartlardan istediğiniz isteğe bağlı sihirbazı açarsınız: proje oluştur, Claude'u bağla (tek düğme: anahtar sunucuda üretilir, size 10 dakikalık tek kullanımlık bir `curl ... | sh` komutu verilir; komut anahtarı `~/.config/tabtab` altına yazar, Claude Code'a MCP sunucusunu ekler ve Docker'da runner varsa ona da yazar; bağlantı kendiliğinden sınanır. Varsayılan tüm projeler, 1 yıl; "Özelleştir" ile süre ve proje seçimi), bildirimler, sistem kontrolü, runner, ayrı rotada veri aktarımı (`/baslangic/aktarim`) ve Penpot (`/baslangic/penpot`). Hiçbiri zorunlu değildir; Ayarlar > Genel'deki Kurulum kartından sürdürürsünüz.

Her adım "ne yapar" ve "neden gerekli" açıklamasıyla gelir, doğrulanamayan şey için düzeltme ipucu verir. Host'ta kurulumun neresinde olduğunuzu görmek için `./stack tabtab doctor` salt okunur bir denetim yapar (araçlar, Colima, konteynerler, portlar, CA, ajan kullanıcısı) ve sıradaki adımları listeler; hiçbir şeyi değiştirmez. Veri aktarımı için [geçiş kılavuzuna](/yardim/gecis) bakın.

## Ayarlar {#ayarlar}

**Ayarlar** (sol menü altı) altı sekmedir:

- **Genel**: kurulum kartı, bildirim matrisi, tarayıcı bildirimleri, tema (Açık/Sistem/Koyu), animasyonlar, Tab kısayolları, ürün deposu ve onay politikaları özeti.
- **Ajanlar**: ajan ekleme, token oluşturma, duraklatma ve iptal. Ayrıntı: [API anahtarları](/yardim/api-anahtarlari) ve [MCP bağlantısı](/yardim/mcp-baglantisi).
- **Bağlanma**: ajanı bağlamak için altı adım ve komutlar. Aynı içerik [MCP kılavuzunda](/yardim/mcp-baglantisi#baglanma-ekrani) anlatılır.
- **Güvenlik**: kayıtlı passkey'ler ve yönetimleri ([aşağıda](#guvenlik)).
- **Güncelleme**: sürüm ve güncelleme durumu. Güncelleme yalnız host'tan yapılır, buradan başlatılamaz; bkz. [kurulum](/yardim/kurulum#guncelleme).
- **Denetim**: değiştirilemez olay zinciri; kim, ne zaman, neyi yaptı. Reddedilen ajan istekleri de burada görünür.

### Güvenlik: parola ve isteğe bağlı passkey {#guvenlik}

Ayarlar > **Güvenlik** sekmesi:

- **Parolayı değiştir:** mevcut parola şart; başarıda diğer cihazlardaki oturumlar kapanır.
- **Passkey (isteğe bağlı ek giriş yöntemi):** kayıtlı passkey'ler ad, cihaz türü, eklenme ve son kullanımla listelenir. **Passkey ekle** parolanızı yeniden doğrular; eklenince diğer oturumlar kapanır. **Adı değiştir** denetime yazılır. **İptal et** oturumla yapılır; son passkey de iptal edilebilir (parola kalır).
- Passkey sayacı geriler (olası klon) ya da kurtarma kodu kullanılırsa bildirim gelir. Sekme müşteri görünümünde gizlidir.

Onay politikaları (varsayılan **oturum onayı**; "passkey ile onay" ve "onay gerekmez" seçilebilir, alt sınırın altına inilemez): main'e push, canlı dağıtım, kalıcı silme, herkese açık yayın, dış mesaj ve para her seferinde onayınızı ister; spec imzası passkey ister. Politikaları yalnız siz değiştirirsiniz.

## Oturum {#oturum}

Oturum, 12 saat hareketsizlikten (`TABTAB_SESSION_IDLE_HOURS` ile değişir) sonra ya da en geç 7 gün sonra kapanır. Giriş sayfası `/giris`'tir: kullanıcı adı ve parola; passkey kayıtlıysa ek seçenek. Çıkış, sağ üstteki hesap menüsündedir. Parolayı unuttuysanız `/kurtarma` (host'ta `./stack tabtab reset-password` kodu).
