# TabTab: müşteri isterleri (v0.11, taslak)

- Tarih: 2026-11-17
- Müşteri: CEO (tek karar verici)
- Durum: taslak, CEO okuması bekliyor
- Kaynak: BookStack kullanım düzeni (`proje-masasi/altlik/ALTLIK.md`, `bookstack/custom-head.html`, `bin/bs_*.py`, `bin/masa-proje.py`), `.claude/rules/questions-bookstack.md`, spec-0003, spec-0004, oturum hafızası.
- Amaç: BookStack'in yerine geçecek, CEO ile ajanlar (Claude) arasındaki doküman, soru ve imza masasını kendi uygulamamız olarak yazmak.

## 1. Kullanım tarzı analizi (BookStack nasıl kullanılıyordu)

BookStack bir wiki olarak değil, **CEO ile ajan ekibi arasındaki onay ve iletişim masası** olarak kullanılıyor. Gözlenen düzen:

| # | Gözlem | Kanıt |
|---|---|---|
| G-1 | Raf = proje, kitap = doküman türü; her projede aynı kitap adları (Çalışma Düzeni, Analiz, İsterler, İş Planı, Spec'ler, Tasarım, Sorular, Kararlar, Mimari Kararlar (ADR), Raporlar …). | ALTLIK §3.1 |
| G-2 | Asıl metin repodaki markdown; BookStack kopya. Tek yönlü `sync` (repo → BookStack). CEO elle düzeltirse metin önce repoya alınmak zorunda, yoksa ezilir. | ALTLIK §3.5 |
| G-3 | Sayfa meta verisi markdown başındaki yorum satırında: `<!-- masa: durum=…; faz=…; tur=… -->`. `durum` sabit listeden. | ALTLIK §3.2 |
| G-4 | CEO'ya her karar sorusu **kendi sayfası** (`S-n · başlık`) + `Sorular` dizin tablosunda bir satır. Cevap = sayfaya yorum. Cevaplanan satır `Cevaplananlar`a taşınır, karar Kararlar kitabına işlenir. | questions-bookstack.md |
| G-5 | CEO'nun yapması gereken işler (karar değil) ayrı liste: `Beklenenler`, `B-n`, "yaptım" yorumu kapatır. | questions-bookstack.md |
| G-6 | Bildirim için BookStack'e enjekte edilmiş özel JS (zil, rozet, yorum paneli, sayfalama, en yeni üstte sıralama). Zil, markdown tablo satırlarını ayrıştırıyor; HTML yazılan sayfada hiçbir şey görünmüyor. | custom-head.html (682 satır), hafıza `bookstack-index-markdown` |
| G-7 | "Okundu" mantığı: CEO'nun son yorumundan önce eklenmiş açık sorular düşer. Satır zamanı Kaynak sütunundaki metinden (`· 2026-11-08 22:10`) okunuyor. | custom-head.html `stamp`, `lastCeoComment` |
| G-8 | Spec imzası = CEO'nun `İMZALIYORUM` yorumu. Kimlik, kullanıcı id'sinden; ajanın yazabildiği dosyada sabit. Gerçek imza kökü ayrı (ed25519). | ALTLIK §3.4, bs_kimlik.py |
| G-9 | Ajan ayrı kullanıcıyla yazar; admin CEO'nun. Ajanın Docker ile DB'ye ve head JS'e erişmesi güvenlik açığı (sahte CEO yorumu, XSS). | spec-0004 §1 |
| G-10 | Sayfa silinmez; `durum=eskidi` ve "(eski)". Sürüm artınca yeniden imza. | ALTLIK §3.4–3.5 |
| G-11 | Görev durumu Plane'de, tasarım Penpot'ta; BookStack'ten bağlantı verilir, kopyalanmaz. | ALTLIK §1, §7 |
| G-12 | Proje açılışı betikle (`masa-proje.py init`), tekrar çalışınca kopya üretmez. Eski projeler farklı betiklerle (`bs_sync_ia.py`, `twa_sync.py`), kimlik eşlemeleri dağınık. | ALTLIK §8 |
| G-13 | Kapaklar, diyagramlar (```dot``` → PNG) betikle üretilip yükleniyor. | bs_covers.py, ALTLIK §3.5 |
| G-14 | CEO Türkçe okur; terimler İngilizce. Kısa okuma: tablo, en yeni üstte, sayfalama. | terse-mode.md, PMPager |

**Sonuç:** BookStack'in özelliklerinin çoğu kullanılmıyor; kullanılan kısım (soru/cevap, imza, bildirim, durum) ise BookStack'in üstüne yamayla eklenmiş. Ağrı noktaları:

1. Soru, cevap, imza ve durum **yapısal veri** olması gerekirken markdown metninden ayrıştırılıyor (G-6, G-7). Biçim kayınca bildirim sessizce bozuluyor.
2. Güven sınırı zayıf: imza bir yorum metni, kimlik ajanın yazabildiği dosyada, head JS ajanın değiştirebildiği yerde (G-8, G-9).
3. İki yönlü düzenleme yok; CEO düzeltmesi kaybolabiliyor (G-2).
4. Proje başına betik ve id dosyası çoğalıyor (G-12).

## 2. Ürün tanımı

**Masa**: CEO ile ajanlar arasındaki **sohbet** merkezli self-host uygulama (ana amaç). Sohbetin içinden ya da yanından sorular, beklenen işler, onay ve imzalar, dokümanlar ve planlar yönetilir. Ajanlar MCP ile bağlanır (API de olur). Her proje iki gözle görülebilir: **müşteri görünümü** ve **teknik görünüm**.

Kullanıcılar ve bakış açıları:
- **CEO**: tek insan kullanıcı, tüm yetki, imza sahibi.
- **Ajan** (Claude ve alt birimler): sohbet eder, yazar, soru açar, rapor koyar; imzalayamaz, karar kapatamaz, silemez.
- **Müşteri bakışı** (ayrı kullanıcı değil, CEO'nun açtığı görünüm): projeyi müşterinin göreceği gibi gösterir; teknik ayrıntı, iç tartışma ve kapı görüşleri görünmez.

## 2.1 Yapı ve adlar

**Ad:** TabTab. Visual Studio'da `prop` + Tab Tab ile kodun açılması gibi: CEO kısaca ister, ajanlar işi açar. Tema yok; her şey düz, ne olduğunu söyleyen adlarla.

### Hiyerarşi

```
Projeler › Proje › Bölüm › Detay sayfası
```

| Seviye | Ne | Örnek |
|---|---|---|
| **Projeler** | Kök; tüm projeler ve projeler arası görünümler | Tüm projelerde açık sorular |
| **Proje** | Tek proje; girişte proje özeti açılır | SR.IMS |
| **Bölüm** | Projede sabit kayıt türü listesi; her projede aynı bölümler | Sorular |
| **Detay sayfası** | Tek kayıt | S-14 · Docker allowlist |

**Faz bir seviye değil, kayıt alanıdır.** Her kaydın faz alanı vardır; bölüm listelerinde süzgeç, Plan bölümünde zaman çizelgesi olarak görünür. Derinlik hep dört seviyede kalır.

### Bölümler (her projede aynı)

| Bölüm | Kayıt türü | Detay sayfasında | İster bölümü |
|---|---|---|---|
| **Özet** (proje girişi) | — | Sizi bekleyenler, faz durumu, son hareketler | §3.18 |
| **Amaç** | belge | Amaç, hedefler, ilkeler, başarı ölçütleri | F-122 |
| **Müşteri İsterleri** | ister | Durum, bağlı hedef, hangi teslimde | §3.14 |
| **Sorular** | soru | Şıklar, öneri, cevap + yorum, doğurduğu karar | §3.2, §3.19 |
| **Kararlar** | karar / ADR | Seçenekler, ölçütler, gerekçe, sonuç | §3.9 |
| **Spec'ler** | spec | Sürüm, kapı bulguları, İmzala | §3.4, §3.19 |
| **Mimari** | belge + diyagram | Metin, diyagram, canvas | §3.10 |
| **Plan** | faz / görev | Pano, liste, gantt, müşteri planı / teknik plan | §3.8, §3.13, §3.17 |
| **Ajanlar** | ajan işi | Kim ne yapıyor, iş alımı, aşama panosu, zamanlanmış işler | §3.20 |
| **Sohbet** | mesaj | Ajanlarla konuşma | §3.7, §3.11 |
| **Raporlar** | belge | Metin, ekler | — |
| **Teslimler** | teslim | Repo, PR, CI sonucu, sürüm notu | §3.22 |
| **Riskler** | risk | Olasılık, etki, önlem | F-114 |
| **Belgeler** | belge | Diğer her şey (analiz, wiki); alt klasör olabilir | §3.1, §3.12 |

Projeler seviyesinde aynı bölümlerin tüm projeleri kapsayan hâli vardır (ör. tüm projelerde açık Sorular, ortak Kararlar). Ayrıca projeden bağımsız: **Onaylar**, **Bildirimler** (Sorular'la birlikte üç ayrı kutu, §3.23) ve **Ayarlar** (onay politikaları, lane kuralları, gizli değerler).

**Müşteri görünümü** bir bölüm değil, her ekranda açılıp kapanan moddur (F-41).

### Detay sayfaları: uzun anlatım + türe özel eylem alanı

Her detay sayfası iki parçadan oluşur:

1. **Anlatım gövdesi (her türde):** uzun, zengin içerik. Başlıklar, tablolar, diyagram, canvas gömme, kod, görsel, ekler. Soru da spec de gerektiği kadar uzun anlatılabilir; ajan sorunun bağlamını, seçeneklerin artı/eksisini, akış diyagramını burada yazar.
2. **Eylem alanı (türe özel):** sayfanın sağında sabit duran (mobilde altta) panel; sayfa ne kadar uzun olursa olsun ekranda kalır.

| Tür | Eylem alanında | Sayfa içinde ek olarak |
|---|---|---|
| **Soru** | Şıklar (önerilen işaretli, artı/eksi kısa notuyla), "Hiçbiri, şöyle olsun", yorum kutusu, **Cevapla** düğmesi. Soru turunda: soru listesi, ilerleme (3/7), önceki/sonraki | Her şıkkın yanında ayrıntı bağlantısı; diyagram üstündeki iğneli sorular yerinde cevaplanır |
| **Spec** | Sürüm, kapı durumu (spec-critic, appsec, board), açık bulgu sayısı, **İmzala** (passkey), **Değişiklik iste** (gerekçe zorunlu), **Reddet** | Paragrafa yorum ve öneri; imzadan sonra değişen paragraf işaretli; sürüm farkı |
| **Onay isteği** (push, deploy, silme…) | Ne yapılacak, etkisi, geri alınabilir mi; **Onayla** / **Reddet** + not | Kanıt (test çıktısı, fark) |
| **Karar / ADR** | Durum (önerildi / kabul / yerini aldı), **Kabul et**, **Yerini al** | Seçenekler ve ölçüt tablosu |
| **Rapor** | **Okudum**, yorum, "bundan soru/iş aç" | — |
| **Beklenen iş** | **Yaptım** + not | Nasıl yapılacağı adım adım |
| **Görev** | Durum, atanan ajan, faz, **Duraklat / Devam** | Alt işler, bağlı spec maddesi, teslim kanıtı |
| **Müşteri isteri** | Durum, bağlı hedef, teslim | Kabul ölçütleri |

Ortak:
- Her kayıtta ortak taban: numara, başlık, durum, faz, yorumlar, sürüm geçmişi, bağlantılar (neden zinciri), müşteri/iç işareti.
- Sayfa iskeleti: üstte başlık ve durum, ortada anlatım gövdesi, sağda eylem alanı, altında bağlantılar (nereden geldi, neyi doğurdu), en altta yorumlar.
- Eylem tamamlanınca sayfa kilitlenir (cevaplandı, imzalandı); kim, ne zaman, hangi sürüme işlem yaptığı görünür. Değişiklik yeni sürüm açar.
- Eylem alanı yalnız CEO'ya görünür; ajan sayfayı yazar, eylemi yapamaz.
- Liste, süzgeç, sayfalama her bölümde aynı bileşen (§3.0).

Neden zinciri: Amaç → Müşteri İsterleri → Sorular → Kararlar → Spec'ler (imza) → Plan (görev) → Ajanlar (iş) → Teslimler.

## 3. İşlevsel isterler

### 3.0 Ortak liste ve görünüm standardı (her modülde)

Bunları her yerde ayrıca söylemeye gerek yok; tüm listeler ve tablolar için varsayılandır.

| # | İster | Ö. |
|---|---|---|
| F-0a | Sayfalama (boyutu seçilebilir, hatırlanır) ya da sonsuz kaydırma; sohbet sonsuz kaydırma. | Z |
| F-0b | Süzgeçler: proje, durum, tür, öncelik, etiket, yazar/ajan, tarih aralığı; birden çok süzgeç birlikte. | Z |
| F-0c | Sıralama: varsayılan en yeni üstte (sohbette en yeni altta); her sütuna göre. | Z |
| F-0d | Liste içi arama. | Z |
| F-0e | Kayıtlı görünümler: süzgeç + sıralama + sütunlar adlandırılıp saklanır, sabitlenir. | Ö |
| F-0f | Toplu işlem: çoklu seçimle durum değiştirme, etiketleme, atama, eskitme. | Ö |
| F-0g | Gruplama (duruma, projeye, ajana göre) ve satır sayıları. | Ö |
| F-0h | Boş, yükleniyor ve hata durumları her ekranda tasarlanmış; boş durumda ne yapılacağı söylenir. | Z |
| F-0i | Süzgeç ve sayfa durumu adreste (URL) tutulur; bağlantı paylaşılınca aynı görünüm açılır. | Ö |
| F-0j | Klavye kısayolları ve dışa aktarma (CSV/markdown) listelerde ortak. | Ö |

Öncelik: **Z** zorunlu (ilk sürüm), **Ö** önemli, **İ** iyi olur.

### 3.1 Proje ve doküman

| # | İster | Ö. |
|---|---|---|
| F-1 | Proje = üst birim. Her projede aynı standart bölümler (G-1 listesi); proje açılışında otomatik gelir. | Z |
| F-2 | Doküman: başlık, markdown gövde, tür, durum, faz, kaynak (repo yolu), etiketler. Durum sabit listeden seçilir. | Z |
| F-3 | Repo markdown'ı ile senkron: başlık satırındaki `<!-- masa: … -->` meta okunur. Aynı içerik tekrar yüklenince kopya oluşmaz (anahtar = proje + repo yolu). | Z |
| F-4 | CEO uygulamada düzeltme yaparsa ajan bunu görür; senkron CEO düzeltmesini sessizce ezmez (çakışma uyarısı ya da repoya geri yazma). | Z |
| F-5 | Her doküman değişikliği sürümlenir; iki sürüm arası fark gösterilir. | Z |
| F-6 | Silme yok; "eskidi" durumu ve arşiv görünümü. Kalıcı silme yalnız CEO, onay adımıyla. | Z |
| F-7 | Markdown içinde mermaid ve dot diyagramları sunucuda ya da tarayıcıda çizilir. | Ö |
| F-8 | Görev yönetimi Masa'nın içinde (§3.17); Plane'den tek seferlik içe aktarım, sonra Plane kapanır. Penpot entegre kalır: dokümana/diyagrama/göreve Penpot dosyası ve ekranı bağlanır, önizleme Masa'da görünür, asıl kayıt Penpot'ta. | Z |
| F-9 | Tüm projelerde tam metin arama. | Ö |
| F-10 | Eski BookStack içeriğinin (raflar, sayfalar, yorumlar, etiketler) tek seferlik aktarımı. | Z |

### 3.2 Sorular (karar bekleyenler)

| # | İster | Ö. |
|---|---|---|
| F-11 | Soru birinci sınıf kayıt: numara (`S-n`, proje içinde benzersiz, otomatik), başlık, soru metni, öneri, seçenekler, kaynak doküman, açılış zamanı, durum (Açık / Cevaplandı / Karar / Geri çekildi). | Z |
| F-12 | CEO cevabı: seçenek tıklama ya da serbest metin. Cevap soruyu kapatır; cevap zamanı ve kimliği kaydedilir. | Z |
| F-13 | Cevaplanan soru tek tıkla karara dönüşür; karar Karar Kaydı'nda (salt eklemeli) görünür ve soruya bağlıdır. | Z |
| F-14 | Ajan cevabı API'den okur (yeni cevaplar, son okumadan beri). | Z |
| F-15 | Tüm projelerin açık soruları tek listede, en yeni üstte, proje süzgeciyle. | Z |

### 3.3 Beklenenler (CEO'nun yapacağı işler)

| # | İster | Ö. |
|---|---|---|
| F-16 | Ayrı kayıt türü: `B-n`, ne yapılacak, nasıl, kaynak, zaman, durum (Açık / Yapıldı). Sorulardan görsel olarak ayrı. | Z |
| F-17 | CEO "yaptım" der (düğme + isteğe bağlı not); ajan API'den görür. | Z |

### 3.4 Onay ve imza

| # | İster | Ö. |
|---|---|---|
| F-18 | Spec ve onay isteyen dokümanlar için "İmzala" eylemi. İmza belirli bir **sürüme** bağlıdır; doküman değişince imza geçersiz, yeniden imza istenir. | Z |
| F-19 | İmza metin yorumu değildir; yalnız CEO oturumuyla, ikinci doğrulama adımıyla (WebAuthn / passkey) atılır. Ajan API ile imza atamaz. | Z |
| F-20 | İmza kaydı doğrulanabilir: doküman sürüm özeti (hash) + zaman + imza. Harness gate'i bunu doğrulayabilir (bkz. ADR-0009). | Z |
| F-21 | Onay türleri: imza (spec), izin (push, silme, yayın, para), reddetme gerekçeli. Her biri tek bir eyleme bağlı, başka eyleme genellenmez. | Z |

### 3.5 Bildirim ve görünüm

| # | İster | Ö. |
|---|---|---|
| F-22 | Üst çubukta iki ayrı rozet: açık sorular ve açık beklenenler sayısı. Veriyi yapısal kayıttan alır, metin ayrıştırmaz. | Z |
| F-23 | Ana sayfa: "bende bekleyenler" (sorular + beklenenler + imzalar), sonra proje kartları ve son ajan raporları. | Z |
| F-24 | Tüm listeler en yeni üstte, sayfalı, sayfa boyutu hatırlanır. | Z |
| F-25 | Yorum: doküman üzerinde iş parçacıklı yorum; CEO ve ajan ayırt edilir (ad + rozet). | Z |
| F-26 | Dış bildirim (telefon push / e-posta) açık soru ve imza bekleyenler için. | Ö |
| F-27 | Mobil uyumlu; telefondan soru cevaplama ve imza. | Ö |
| F-28 | Açık / koyu tema. | İ |

### 3.6 Ajan erişimi

| # | İster | Ö. |
|---|---|---|
| F-29 | REST API ve MCP sunucusu: proje, doküman, soru, beklenen, rapor CRUD (silme hariç); yorum yazma; cevap ve imza okuma. | Z |
| F-30 | Ajan token'ı kapsamlı (proje ve eylem bazında); CEO yönetir, iptal eder. Ajan token'ı imza, karar kapatma, silme, kullanıcı yönetimi yapamaz. | Z |
| F-31 | Proje açılışı tek API çağrısı/komutla, idempotent (`masa-proje.py init` yerine). | Z |
| F-32 | Denetim kaydı: kim, ne zaman, hangi kaydı değiştirdi; ajan değiştiremez. | Z |

### 3.7 Sohbet (ana amaç)

| # | İster | Ö. |
|---|---|---|
| F-33 | CEO ile ajanlar arasında proje bazlı sohbet kanalları; ayrıca genel kanal. Mesajlar kalıcı, aranabilir, en yeni altta (sohbet düzeni). | Z |
| F-34 | Ajan MCP üzerinden mesaj okur ve yazar; CEO'nun yeni mesajını bekleyebilir (yeni mesaj olayı / uzun bekleme). | Z |
| F-35 | Mesajdan tek tıkla soru (`S-n`), beklenen (`B-n`) ya da onay isteği üretilir; soru/onay kartı sohbet içinde görünür ve oradan cevaplanır. | Z |
| F-36 | Mesajda doküman, Plane görevi, Penpot ekranı, karar ve ADR'ye bağlantı; bağlantı önizlemesi. | Z |
| F-37 | Hangi ajanın (birimin) yazdığı görünür (ad + rol); birden çok ajan aynı kanalda konuşabilir. | Z |
| F-38 | Mesaja dosya/görsel ekleme. | Ö |
| F-39 | Okunmamış mesaj sayısı rozeti (sorular ve beklenenlerden ayrı). | Z |

### 3.8 Müşteri görünümü ve teknik görünüm

| # | İster | Ö. |
|---|---|---|
| F-40 | Her projede iki ayrı plan: **müşteri planı** (ne teslim edilecek, ne zaman, hangi aşamada, müşteri dilinde) ve **teknik plan** (faz, spec, görev, bağımlılık). İkisi ayrı dokümanlardır, birbirine bağlıdır. | Z |
| F-41 | "Müşteri gözüyle bak" düğmesi: yalnız müşteriye açık işaretli dokümanlar, müşteri planı, teslim edilenler, açık müşteri soruları görünür. Teknik dokümanlar, iç sohbet, kapı görüşleri gizlenir. | Z |
| F-42 | Her doküman için görünürlük alanı: `müşteri` / `iç`. Varsayılan `iç`. | Z |
| F-43 | Müşteri görünümü dışa aktarılabilir (PDF / statik sayfa), müşteriye gönderilmek üzere. | Ö |

### 3.9 Mimari kararlar (ADR)

| # | İster | Ö. |
|---|---|---|
| F-44 | ADR birinci sınıf kayıt: bağlam, seçenekler, **karar ölçütleri (neye göre)**, seçilen seçenek, gerekçe, sonuçlar, durum (önerildi / kabul / yerini aldı). | Z |
| F-45 | ADR'ler spec, teknik plan ve ilgili sohbete bağlanır; "bu karar neden alındı" sorusu tek tıkla cevaplanır. | Z |
| F-46 | Yerini alan ADR eskisine bağlanır; eski ADR silinmez. | Z |

### 3.10 Diyagram: wiki + canvas, iki yönlü (CEO önceliği)

Diyagram iki yerde yaşar: dokümanın **içinde** (wiki bloğu) ve **sonsuz tuvalde** (canvas). İkisi aynı diyagram nesnesidir; birinde değişen ötekinde görünür.

| # | İster | Ö. |
|---|---|---|
| F-47 | Diyagram-kod blokları: mermaid (akış, sequence, state, ER, gantt, mindmap, C4), dot/Graphviz, PlantUML. Doküman ve sohbette canlı çizilir. | Z |
| F-48 | Sonsuz canvas: serbest çizim, şekil, bağlayıcı ok, yapışkan not, metin, gruplama, çerçeve (frame), yakınlaştırma, mini harita. | Z |
| F-49 | Kod ↔ görsel: mermaid bloğu canvas'ta açılıp elle düzenlenebilir; ajan tarafı yapısal JSON (düğüm/kenar) ile okur ve yazar, piksel değil. | Z |
| F-50 | Doküman içine canvas'tan bir frame gömülür (canlı, tıklayınca canvas'ta açılır). | Z |
| F-51 | Ajan akışı anlatırken diyagram çizer: sohbette "anlatım modu", adım adım ilerleyen diyagram (her adımda bir düğüm/kenar vurgulanır, yanında açıklama). | Z |
| F-52 | **Diyagram üzerinde soru:** ajan bir düğüme/kenara/bölgeye soru iğneler ("bu dal hata durumunda nereye gider?"); CEO aynı yerde cevaplar, seçenekli soruysa seçenek tıklar. Soru `S-n` olarak Sorular listesine de düşer. | Z |
| F-53 | **CEO'dan ajana:** CEO düğümü işaretler, çizer ya da üstüne not yazar ("burayı değiştir", "burada ödeme adımı eksik"); ajan bunu yapısal değişiklik isteği olarak MCP'den alır. | Z |
| F-54 | Ajan değişiklik önerisini canvas'ta **öneri katmanı** olarak gösterir (eklenen yeşil, silinen kırmızı); CEO kabul / ret / düzelt. | Z |
| F-55 | Diyagram sürümleri ve iki sürüm arasında görsel fark. | Ö |
| F-56 | Diyagram şablonları: kullanıcı akışı, sistem bağlamı (C4), sequence, veri modeli (ER), durum makinesi, karar ağacı, zaman çizelgesi, müşteri yolculuğu. | Ö |
| F-57 | Diyagram düğümü Plane görevine, Penpot ekranına, spec maddesine, ADR'ye bağlanır; düğümde durum rozeti (ör. görev bitti = yeşil). | Ö |
| F-58 | Dışa aktarma: SVG, PNG, PDF; müşteri görünümünde yalnız `müşteri` işaretli diyagramlar. | Ö |
| F-59 | draw.io / Excalidraw dosyası içe aktarma. | İ |

### 3.11 İki yönlü etkileşim (genel)

| # | İster | Ö. |
|---|---|---|
| F-60 | Ajan her nesneye (doküman paragrafı, tablo satırı, diyagram düğümü, Penpot ekranı bağlantısı) bağlamlı soru iğneleyebilir; CEO da her nesne üzerinden ajana mesaj başlatabilir. | Z |
| F-61 | Zengin soru türleri: tek/çok seçim, evet/hayır, sıralama, sayı/tarih, serbest metin, "diyagramda göster" (CEO tıklayarak yer işaretler), "iki seçenekten birini seç" (yan yana iki diyagram/mockup). | Z |
| F-62 | Soru turu: ajan ilişkili soruları tek pakette sorar, CEO sırayla cevaplar; yarım kalan tur kaldığı yerden devam eder. | Ö |
| F-63 | Ajan cevabı aldığında dokümana/diyagrama işlediği değişikliği gösterir ("cevabınla şunu değiştirdim" + fark). | Z |
| F-64 | Ajan durumu canlı: hangi ajan ne üzerinde çalışıyor, beklediği şey (CEO cevabı / imza), son etkinlik. | Ö |
| F-65 | Sesli not (CEO) → metne çevrilip sohbete düşer. | İ |

### 3.12 Doküman deneyimi (wiki)

| # | İster | Ö. |
|---|---|---|
| F-66 | Blok tabanlı editör + saf markdown modu (ikisi arasında kayıpsız geçiş). | Z |
| F-67 | Bloklar: başlık, liste, görev listesi, tablo, kod, alıntı, uyarı kutusu, açılır bölüm, diyagram, canvas gömme, görsel, dosya, matematik (KaTeX), Plane/Penpot gömme. | Z |
| F-68 | Sayfa içi bağlantı `[[...]]`, geri bağlantılar (bu sayfaya kim bağlanıyor), içindekiler. | Z |
| F-69 | Doküman şablonları: spec, ADR, müşteri planı, teknik plan, durum raporu, toplantı/sohbet özeti, sürüm notu. | Z |
| F-70 | Paragraf düzeyinde yorum ve öneri modu (track changes). | Ö |
| F-71 | Sohbetten doküman: seçilen mesajlar tek tıkla özet dokümana ya da karara dönüşür. | Ö |

### 3.13 Planlama ve takip görünümleri

| # | İster | Ö. |
|---|---|---|
| F-72 | Proje panosu: aşama, ilerleme, açık soru/imza sayısı, son teslim. Müşteri ve teknik sürümü ayrı. | Z |
| F-73 | Zaman çizelgesi (roadmap): müşteri planındaki teslimler ve teknik fazlar; Plane modül/cycle verisinden beslenir. | Ö |
| F-74 | Karar zaman çizelgesi: hangi karar ne zaman, hangi soruya cevaben, hangi ADR'yi doğurdu. | Ö |
| F-75 | Haftalık özet: ajanların ürettiği "bu hafta ne oldu" raporu, müşteri ve iç sürüm. | Ö |
| F-76 | Teslim kanıtı: test/build çıktısı, ekran görüntüsü, PR bağlantısı teslim kaydına iliştirilir. | Ö |

### 3.14 Müşteri deneyimi (müşteri gözüyle)

| # | İster | Ö. |
|---|---|---|
| F-77 | Müşteri dilinde proje özeti: amaç, kapsam, kapsam dışı, teslimler, takvim, riskler (sade dil, teknik terim yok). | Z |
| F-78 | Müşteri isterleri listesi: her ister için durum (önerildi / onaylandı / yapılıyor / teslim edildi) ve hangi teslimde. | Z |
| F-79 | Değişiklik talebi kaydı: kapsamdaki her değişiklik, gerekçe, takvim/maliyet etkisi, onay. | Ö |
| F-80 | Kabul listesi: müşteri bakışıyla kabul ölçütleri ve her birinin kanıtı. | Ö |
| F-81 | Ekran turu: Penpot ekranları müşteri akışı sırasıyla gösterilir (tıklanabilir prototip bağlantısı). | Ö |
| F-82 | Sözlük: projedeki terimlerin müşteri dilinde açıklaması. | İ |

### 3.15 Arama, bilgi ve ajan belleği

| # | İster | Ö. |
|---|---|---|
| F-83 | Tek arama kutusu: doküman, sohbet, soru, karar, ADR, diyagram metni. Süzgeçler: proje, tür, tarih, yazar. | Z |
| F-84 | Ajan bağlamı MCP üzerinden: "bu projede verilmiş kararlar", "açık sorular", "son sohbet özeti" tek çağrıyla alınır (ajan her seferinde her şeyi okumak zorunda kalmaz). | Z |
| F-85 | Anlamsal arama (yerel embedding, veri dışarı çıkmaz). | İ |

### 3.16 Kullanım kolaylığı

| # | İster | Ö. |
|---|---|---|
| F-86 | Komut paleti (⌘K): her şeye klavyeyle git, yeni soru/doküman/diyagram aç. | Z |
| F-87 | Gelen kutusu: bende bekleyen her şey tek listede (soru, imza, beklenen, bahsedilme); "sonra hatırlat". | Z |
| F-88 | Masaüstü bildirimi (yerel ağ içinde, tarayıcı bildirimi). | Ö |
| F-89 | Odak modu: yalnız bir projenin sohbeti + açık soruları. | İ |

### 3.17 Görev yönetimi (Plane yerine, yerleşik)

| # | İster | Ö. |
|---|---|---|
| F-90 | İş kaydı: başlık, durum, öncelik, etiket, alt iş, bağımlılık, atanan ajan/birim, bağlı spec maddesi, diyagram düğümü, karar, teslim kanıtı. | Z |
| F-91 | Sabit Türkçe durum düzeni (`Bekleyen`, `Spec/imza bekliyor`, `Yapılacak`, `Devam ediyor`, `İncelemede`, `Tamam`, `İptal`). Spec imzalanınca bağlı işler otomatik `Yapılacak`a geçer. | Z |
| F-92 | Görünümler: pano (kanban), liste, takvim, gantt. Faz (modül) ve haftalık dilim (cycle). | Z |
| F-93 | Plane'den içe aktarım: projeler, işler, durumlar, etiketler, yorumlar, modül/cycle. | Z |

### 3.18 Tek resim (ana ekran) — CEO'nun asıl isteği

CEO her şeyi tek ekranda görür; gerektiğinde ayrıntıya iner. Her şey "neyi neden yaptık" sorusuna bağlıdır.

| # | İster | Ö. |
|---|---|---|
| F-94 | **Sürekli özet panosu** (sabah özeti değil, canlı): üstte "beni bekleyenler" (onay, soru, beklenen işler ayrı sayılarla), altında tüm projelerin durumu, ajan etkinliği, riskler. | Z |
| F-95 | Tüm projelerin planı tek bakışta: proje → faz → iş paketi → görev; her seviyeden tıklayıp ayrıntıya inilir (yakınlaştırma mantığı). | Z |
| F-96 | **Neden zinciri:** her iş paketi ve görevden geriye "hangi isterden → hangi sorudan/karardan → hangi ADR'den → hangi spec maddesinden" geldiği tek tıkla görünür; ileriye "hangi görevler, hangi teslim" görünür. | Z |
| F-97 | Proje planı görünümü: müşteri planı ve teknik plan yan yana ya da sekmeli; ilerleme ve gecikme işaretli. | Z |
| F-98 | Spec'ler bu ekrandan okunur ve imzalanır (F-18, F-19). | Z |

### 3.19 Soru → spec akışı

| # | İster | Ö. |
|---|---|---|
| F-99 | Spec soru-cevapla oluşur: ajan sohbette ya da soru turunda sorar, CEO cevaplar, ajan cevapları spec taslağına işler ve hangi cevabın hangi maddeyi doğurduğunu bağlar. | Z |
| F-100 | Öneri içeren soruda CEO şık seçer **ve** ek yorum yazabilir; ikisi birlikte kaydedilir. "Hiçbiri, şöyle olsun" seçeneği her zaman vardır. Önerilen şık işaretli gelir. | Z |
| F-101 | Spec durumu görünür: taslak → kapı incelemeleri → imza bekliyor → imzalandı; açık kapı bulguları spec üzerinde listelenir. | Z |

### 3.20 Ajan masası ve iş akışı

| # | İster | Ö. |
|---|---|---|
| F-102 | Ajan masası: her birim (business-analyst, architect, engineer, qa, appsec …) ne üzerinde çalışıyor, hangi lane'de, neyi bekliyor, takıldı mı, harcaması. | Z |
| F-103 | **Otomatik iş alımı:** iş `Yapılacak`a geçince uygun birim MCP ile işi kendisi alır (rol ve lane kuralına göre); CEO yalnız isterse elle atar. Bir işi aynı anda iki ajan alamaz (kilit). | Z |
| F-104 | **İş paketi aşama görünümü:** her iş paketi ajans boru hattında nerede (ister → spec → kapılar → imza → geliştirme → QA → appsec → denetim → teslim); aşama sütunlu pano. Atlanan zorunlu kapı kırmızı. | Z |
| F-105 | Lane kuralları Masa'da tanımlıdır (`routing.md` karşılığı); hangi lane hangi kapıları gerektirir, ajanlar oradan okur. | Z |
| F-106 | Ajan karnesi: birim başına bulgu, geri dönen iş, süre, harcama. | Ö |
| F-107 | Duraklat / devam: CEO bir ajanı ya da iş paketini dondurur. | Z |
| F-108 | Zamanlanmış ajan işleri (ör. haftalık rapor). | Ö |
| F-109 | Hızlı yakalama: tek satır fikir → ajan analiz sayfası ve `Bekleyen` görev açar. | Ö |
| F-110 | Proje şablonu: yeni projede bölümler, durumlar, etiketler, lane kuralları, ilk işler hazır gelir. | Z |

### 3.21 Karar ve güvenlik

| # | İster | Ö. |
|---|---|---|
| F-111 | Onay politikaları Masa'da (CEO yönetir): push/merge to main, deploy, silme, yayın, dış mesaj, para için imza/onay kuralı. Ajan politikayı değiştiremez. | Z |
| F-112 | Değiştirilemez denetim günlüğü (hash zinciri). | Z |
| F-113 | Gizli değer kasası: ajan token'ı görmeden kullanır (`.tokens` yerine). | Ö |
| F-114 | Risk kaydı: olasılık, etki, sahip; müşteri görünümünde sade hali. | Ö |

### 3.22 Git bağlantısı (yönetilen projeler için)

**Ayrım:** Masa'nın kendi kaynak kodu (bu ürün) ile Masa içinde yönetilen projelerin repoları farklı şeylerdir. Masa'nın kendi geliştirmesi de istenirse Masa'da bir proje olarak izlenebilir, ama özellikle o diye işaretlenir; Masa'nın güncelleme kanalı (N-1b) proje repolarıyla karışmaz.

| # | İster | Ö. |
|---|---|---|
| F-115 | Her yönetilen proje kendi repo(ları)nı bağlar; commit/PR `[KOD-12]` ile göreve otomatik bağlanır, CI sonucu görevde görünür. | Z |
| F-116 | Repo `docs/` ↔ Masa iki yönlü: CEO'nun Masa'daki düzeltmesi repoya PR olarak döner. | Ö |
| F-117 | Sürüm notu: kapanan işlerden müşteri ve teknik sürüm notu üretilir. | Ö |

### 3.23 Bildirimler (üç ayrı kanal)

| # | İster | Ö. |
|---|---|---|
| F-118 | Üç ayrı kutu ve rozet: **Onaylar** (imza, izin), **Sorular** (karar), **Bildirimler** (bilgi: iş bitti, kapı geçti, ajan takıldı, CI düştü). Karışmazlar; her birinin kendi sayısı ve listesi var. | Z |
| F-119 | Masaüstü/tarayıcı bildirimi ve ses; kanal başına aç/kapa, sessiz saatler. | Z |
| F-120 | Bildirimden doğrudan eylem: onayla, şık seç + yorum, aç. | Z |
| F-121 | Önem düzeyi: acil (ajan bekliyor, iş durdu) öne çıkar. | Ö |

### 3.24 Amaç (proje amacı)

| # | İster | Ö. |
|---|---|---|
| F-122 | Her projede amaç, hedefler, ilkeler ve başarı ölçütleri tek sayfada. Her ister bir hedefe bağlanır; hiçbir hedefe bağlanmayan ister işaretlenir. Neden zincirinin kökü budur. | Z |

## 4. İşlevsel olmayan isterler

| # | İster | Ö. |
|---|---|---|
| N-1 | Self-host, Docker Compose ile `./stack` altında çalışır; yalnız yerel makine/ağ. Ev dışından erişim gerekmez, dışa açılmaz. | Z |
| N-1b | **Tek merkezden dağıtım:** uygulama tek bir merkezi kaynaktan (imzalı sürüm / image kaydı) yayınlanır; nereye kurulursa kurulsun güncellemeleri oradan alır. Güncelleme veri taşımasını (migration) kendisi yapar, öncesinde yedek alır, başarısızsa geri döner. | Z |
| N-1c | **Veri yerel:** her kurulumun verisi yalnız kendi makinesinde kalır; merkeze veri gitmez (telemetri yok ya da açıkça kapalı). Güncelleme kanalı yalnız kod indirir. | Z |
| N-1d | Güncellemelerin bütünlüğü doğrulanır (imza/özet); doğrulanamayan güncelleme kurulmaz. | Z |
| N-2 | **Güven sınırı:** ajanın veritabanına, uygulama koduna ve sunulan JS'e doğrudan erişimi yok; yalnız API. CEO kimliği ve imza doğrulama anahtarı ajanın yazamadığı yerde (spec-0004 kararına bağlı). | Z |
| N-3 | Sunulan sayfaya çalışma zamanında JS enjeksiyonu yok (BookStack custom head düzeni kalkar). Katı CSP. | Z |
| N-4 | Markdown güvenli çizilir (XSS süzgeci); yüklenen dosyalar türü doğrulanarak saklanır. | Z |
| N-5 | Günlük yedek, geri yükleme komutu ve denenmiş geri yükleme. | Z |
| N-6 | Arayüz Türkçe; teknik terimler İngilizce kalabilir. | Z |
| N-7 | Ana sayfa ve rozetler 1 sn altında yüklenir (tek kullanıcı, birkaç bin doküman). | Ö |
| N-8 | Yığın tercihi .NET + React (varsayılan, zorunlu değil); karar `software-architect` ve `architecture-board`'un. | Ö |
| N-9 | Erişilebilirlik: klavye ile kullanım, yeterli kontrast. | Ö |

## 5. Kapsam dışı

- Çok kullanıcılı ekip / izin hiyerarşisi (CEO + ajanlar dışında).
- Tasarım aracı (Penpot'ta kalır).
- Birden çok insanın gerçek zamanlı ortak düzenlemesi (CEO + ajanların eşzamanlı canvas çalışması kapsamda).

## 6. Kabul ölçütleri (müşteri bakışıyla)

1. Ajan API ile bir soru açtığında CEO'nun rozeti 1 dakika içinde artar; CEO telefondan cevaplar; ajan cevabı API'den okur.
2. Ajan bir spec'i imzalı gösteremez; API ile denediğinde reddedilir ve denetim kaydına düşer.
3. İmzalı spec'te tek karakter değişince imza "geçersiz" görünür.
4. Repo markdown'ı ikinci kez senkronlandığında kopya oluşmaz; CEO'nun uygulamadaki düzeltmesi uyarısız ezilmez.
5. Mevcut BookStack rafları (SR.IMS, InstaAnalytic, TwitterAnalytic, selfhost-stack ve diğerleri) yorumlarıyla aktarılır; açık sorular açık, cevaplananlar cevaplı gelir.
6. Ajanın Docker veya dosya erişimiyle CEO adına yorum, cevap ya da imza üretmesi mümkün değildir (appsec doğrular).

## 7. CEO cevapları (2026-11-17) ve açık sorular

Cevaplananlar:
- Ana amaç CEO–ajan sohbeti; MCP olacak (§3.7).
- Projeyi müşteri gözünden görme; teknik plan ve müşteri planı ayrı (§3.8).
- Mimari kararlar neyi neye göre yaptığımızı yazmalı (§3.9).
- Ev dışı erişim gerekmez; tek merkezden dağıtım, her kurulum güncellemeleri alır, veri yerel (N-1…N-1d).
- Plane ve Penpot ile entegre çalışır (F-8).

Açık:
1. Uygulamanın adı ne olsun? (yapı ve bölüm adları düz, §2.1)
2. BookStack ne zaman kapanacak? Öneri: aktarım doğrulanana kadar salt okunur açık kalsın.
3. Merkezi dağıtım kaynağı nerede olsun (GitHub Releases + GHCR, kendi registry)? Öneri: GHCR, imzalı image.

## 8. Sonraki adım

Kişisel ürün; pazar ve hazır çözüm taraması yapılmaz (CEO kararı 2026-11-17). Lane 3 (yeni sistem, güven sınırı, veri aktarımı): `software-architect` → `business-analyst` spec → kapılar → CEO imzası.
