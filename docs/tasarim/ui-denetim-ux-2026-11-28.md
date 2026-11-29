# TabTab UI/UX Denetimi (2026-11-28)

Ekranlar: `docs/tasarim/ui-denetim-ekran/` (adlandırma: `<sayfa>-<d|m>-<light|dark>.png`; d=1440px, m=375px).

## Kapsam ve sınırlar
- `localhost:7300` giriş (süper admin parolası) istiyor; repoda gerçek kuruluma ait test hesabı yok. Girişsiz yalnız `/giris` ve `/yardim` görüldü (`giris7300-*`, `yardim-*`).
- Girişli sayfalar için repodaki `demo/demo-credentials.txt` ile **izole demo kurulumu :7301** (boş-yakın "Kuzey Yıldızı" örnek verisi) gezildi. Aynı kod tabanı; veri az olduğundan yoğun/uzun liste davranışı ve gerçek veri doluluğu doğrulanamadı. Gerçek :7300 verisine dokunulmadı; form gönderilmedi, veri değişmedi.
- Mobil dark yalnız seçili sayfalarda (pano, işler, projeler, sorular, ayarlar, kit, giriş) çekildi. `ayarlar-m-light.png` "Yükleniyor/Oturum denetleniyor" ekranında yakalandı (zamanlama), ayarlar mobil içeriği ayrıca doğrulanmalı.
- Detay (isler/:id, spec/:id vb.) ve oluşturma/düzenleme diyaloglarına, yalnız-okuma kuralı gereği (form açma/gönderme riski) girilmedi. Seçili bileşenler `/_kit` sayfasından (`kit-d-light.png`) değerlendirildi.

## Genel izlenim
İyi: tutarlı token tabanlı tema (Inter, mavi birincil, 6px radius), dark mode genel olarak sağlam (isler-d-dark), rozet/durum renkleri anlamlı, sol menü gruplaması net, boş durumlar açıklayıcı ("Cycle yok", "Diyagram yok"), mobilde yatay taşma yok (tüm sayfalarda scrollWidth=375).

## Sayfa bazında bulgular
| Sayfa | Dosya | Bulgu |
|---|---|---|
| Giriş | giris7300-* | Kart sade ve okunaklı; mobilde kart dikey ortalı, güzel. Eksik: parola göster/gizle yok, hata durumu görülmedi (gönderilmedi). "Parolamı unuttum / Kurulum" bağlantıları küçük (dokunma hedefi <40px). Dark'ta birincil buton açık mavi + koyu yazı, kontrast iyi ama kartın "Giriş" başlığı gri-mavi, light'a göre soluk. |
| Pano | pano-d-light, pano-m-light | KPI kartları ile "Bu hafta" kartı arasında boşluk yok (kartlar bitişik); Tab turu kartı içerik genişliğinde (980px) sağa kadar uzamıyor, diğer bloklarla hizasız. Sayı kartlarının üst renk şeridi renk-tek-başına anlam taşıyor. Mobilde 2 sütun KPI iyi. Satır içi linkler ("1 soru, 1 imza", "Tümü") altı çizili mavi; buton/link karışık. |
| İşler (kanban/liste) | isler-d-light/dark/m | Kart içi rozet satırı yoğun: "Tarih", "?" avatar, "Etiket" boş yer tutucular her kartta tekrar ediyor, bilgi taşımıyor. "?" yuvarlak avatar atanmamışı belirtiyor ama anlaşılmıyor. Görünüm geçişi ikon-only (tooltip'siz belirsiz). Üst bar: Analitik butonu altı çizili metin + zeminli; "CSV indir", "Görünüm" gri zeminli; "Grupla" ise etiketli native-görünümlü select (diğerlerinde etiket yok): tutarsız. Kolon sağda kesiliyor (yatay kaydırma ipucu yok). |
| Cycle / Modül / Plan | cycle-d-light, moduller-*, plan-* | Boş durumlar iyi ama ekranın %80'i boş; boş durumda eylem butonu yok ("Cycle oluştur"). |
| Ajanlar | ajanlar-d-light/m | Ajan kartı sütun genişliği ~270px, içerik çok sıkışık: uzun link metinleri her kelimede kırılıyor (altı çizili 4-5 satır), etiket-değer ızgarası dar. "Kilidi bırak" ve "Duraklat" tehlikeli/yarı-tehlikeli eylem ama ikisi de nötr gri; farklı stil (biri düz metin ortalı, biri tam genişlik ikonlu). "Ajan karnesi" bir bağlantı ama gri buton + altı çizili. |
| Ajan karnesi | karne-d-light | İstatistik değerleri "-" ile boş; iki sıfır/boş hali ayırt edilmiyor. |
| Sorular / Kararlar / Spec / İsterler / Teslimler / Riskler | sorular-*, kararlar-*, specler-*, isterler-*, teslimler-*, riskler-* | Liste şablonu tutarlı (iyi). Sorun: araç çubuğu iki satıra bölünüyor ve "Kayıtlı görünümler (0) / Görünümü kaydet / CSV indir" sağda boş bir satır kaplıyor; filtre chip'leri (Durum/Faz/Soran, pill) ile "Sırala"/"Görünüm" (dikdörtgen) farklı şekilde. Tablo ID sütunu monospace küçük (12px) ve mobilde "KYZ-S1" tire yerinden kırılıyor; mobilde "Güncellenme" sütunu kesiliyor ("21 dakik önc"), kart-listeye dönüşmüyor. Sayfa başı seçici (20/50/100) güzel ama yalnız mavi zeminle aktif. |
| Karar zaman çizelgesi | zaman-d-light | **Tarih alanları tarayıcı varsayılanı**: köşeli, kenarlıksız-benzeri, `gg.aa.yyyy`, takvim ikonu Chrome'a ait, yükseklik 26px (diğer inputlar 34px), etiketle aynı satırda küçük punto. Tarih biçimi karışık: "21 dakika önce" + "2026-11-28". |
| Arama | ara-d-light | Stil verilmiş ama **tarih inputları** hâlâ native picker ikonlu ve `gg.aa.yyyy` (36px, diğerleri 34px: 2px yükseklik farkı). Breadcrumb yok (diğer sayfalarda var). Select'ler `appearance:none` + özel ok (iyi). Vurgu (mark) sarı zemin iyi. |
| Belgeler / Mimari | belgeler-*, mimari-* | Boş "Bir belge seçin" panelleri iyi. Mimari yalnız-okur uyarısı uzun açıklama içinde gömülü. |
| Raporlar | raporlar-d-light | "Yalnız okunmamışlar" toggle'ı ile "Haftalık özet" sekmesi arasında boşluk yok (metin yapışık görünüyor). |
| Onaylar | onaylar-d-light | İyi bilgi hiyerarşisi. İki ayrı segmentli kontrol (Bekleyen/Karara bağlanan, Tümü/İmza/…) yan yana ve aynı görünümde: hangisi hangi grubu filtreler belirsiz. "İmzala" sarı, "Reddet" gri: Reddet'in tehlike rengi yok (kit'te kırmızı "Sil" var). "Spec'i oku" 12px link, küçük. |
| Bildirimler | bildirimler-d-light | 12 farklı buton varyantı (en çok). Satır içi "Tamam"/"Aç" aksiyonları küçük, h15 butonlar. |
| Projeler | projeler-d-light/m | Kart/liste seçimi iyi; "1 soru, 1 imza bekliyor, 1 engelli" satır içi linkler renk (mavi/kırmızı) + alt çizgi ile karışık. |
| Ayarlar (Genel) | ayarlar-d-light | Onay kutuları özel stil (mavi dolu, iyi). Bildirim tablosunda sütunlar ortalı, satır etiketleri sola: hizasız hissi. İçinde bir `select` **tarayıcı varsayılanı** (appearance:auto, 19px yükseklik, 13.3px font) diğer 34px stilli select'lerle yan yana: tutarsız (büyük olasılıkla "Sessiz saat aralığı"/saat dilimi). Sayfa uzun, sol dikey boşluk fazla; bölümler arası sabit içindekiler yok. |
| Ayarlar > Güvenlik | guvenlik-d-light | Parola alanları tam genişlik (≈1130px): okunmaz uzun, 360-480px ile sınırlanmalı. Alanlarda göster/gizle yok. Birincil buton mavi (diğer formlarda gri "Kaydet": eylem hiyerarşisi tutarsız). |
| Ayarlar > Ajanlar (iş alım ayarı) | ajanlar-d-light | Sayı input'u (`type=number`) native spinner ile; hemen yanında gri "Kaydet" butonu, input 34px ama etiket üstte, buton hizası input'a göre kayık. |
| Bileşen kitabı | kit-d-light | 20 farklı buton stili var; kitte tanımlı (varsayılan, birincil, imza, sil, zeminsiz, küçük, devre dışı) ama sayfalarda kullanılan yan varyantlar (h24/h27/h28/h32/h35/h36, radius 0/4/6/999) kitte yok. |
| 404 / Yardım | notfound-*, yardim-* | 404 iyi ama eylem tek ("Sizi bekleyenlere dön"). Yardım: mobilde 12 küçük hedef. |

## Ortak desen sorunları
1. **Native kontroller**: `input[type=date]` (zaman, arama, ajanlar) ve bir `select` (ayarlar) hâlâ tarayıcı varsayılanı. Aynı sayfa içinde stilli (34px, 6px radius?) ve stilsiz (24-26px, radius 0) alanlar karışık. Ölçülen: tarih 36px/26px, select 34px/19px, number spinner native.
2. **Yükseklik/ritim**: Butonlar h15, 20, 24, 27, 28, 30, 32, 35, 36 piksel arası; input h24/26/34/36. Tek bir boyut ölçeği (sm 28 / md 32-36) yok.
3. **Radius tutarsızlığı**: butonlar 0/4/6/999px, inputlar 0/4px (bazı input'lar radius 0 raporlanıyor, görsel olarak 6px çizgi var: computed ile gerçek kenarlık sarmalayıcıda). Pill filtreler ile dikdörtgen toolbar butonları karışık.
4. **Link vs. buton**: "Ajan karnesi", "Karar listesi", "Kuruluma devam et", "Analitik" gibi *gezinme* eylemleri gri zeminli buton ama **altı çizili**; satır içi linkler de altı çizili mavi. Buton+altçizgi birleşimi hem link hem buton okunuyor.
5. **Tehlike hiyerarşisi**: İmzala (sarı), Reddet/Kilidi bırak/Duraklat (nötr gri). Yıkıcı eylemlerde kırmızı/onay görsel dili uygulanmamış.
6. **Mobil**: Dokunma hedefleri <40px sayısı sayfa başına 30-60 (pano 53, ajanlar 61, işler 53, sorular 49; WCAG 2.5.8 min 24, iOS önerisi 44). Tablolar kart listeye dönüşmüyor, sütun kesiliyor; `tiny` (12px altı) metin işler/projeler/pano'da var. Sol menü mobilde varsayılan gizli; ikonlu üst çubukta etiketsiz 8 ikon.
7. **Tarih/zaman biçimi** karışık: göreli ("21 dakika önce"), ISO (2026-11-28), yerel (gg.aa.yyyy).
8. **Boş durumlar**: bilgilendirici ama çoğunda birincil eylem butonu yok; yükleme ve hata durumları için ayrı iskelet (skeleton) görülmedi (yalnız tam sayfa "Yükleniyor" kartı).
9. **Dark mode**: Genel iyi; kart içi etiket/ikon (kanban "?" avatar, durum halkaları) kontrastı düşük; giriş başlığı soluk. WCAG kontrast ölçümü yapılmadı (tahmini gözlem).
10. **Üst başlık**: Çoğu sayfa breadcrumb + H1 + açıklama; Arama sayfasında breadcrumb yok, Ayarlar'da var ama proje bağlamı yok. Açıklama metinleri uzun (Ayarlar 2 satır), H1 hiyerarşisi (H1 24px / bölüm başlığı 14px bold) arasında ara seviye eksik.

## Önceliklendirilmiş öneriler
| # | Öncelik | Öneri | Etki | Efor |
|---|---|---|---|---|
| 1 | P0 | Tüm `date`/`select`/`number`'ı ortak `DateField`/`Select`/`NumberField` bileşenine taşı (34px, 6px radius, özel ikon, `gg.aa.yyyy` yerine yerelleştirilmiş tek biçim). Zaman çizelgesi, Arama, Ayarlar select'i | Yüksek (en görünür "varsayılan tarayıcı" hissi) | S-M |
| 2 | P0 | Mobil: sorular/kararlar/spec/ister/risk tablolarını <640px'te kart listeye çevir; dokunma hedeflerini min 40-44px yap (toolbar, rozet-buton, satır içi eylem) | Yüksek | M |
| 3 | P1 | Buton boyut/radius ölçeğini 3 boyuta indir (sm 28, md 36, lg 40); h15-h27 varyantlarını ve radius 0/4'ü kaldır; kit'e yan varyantları ekle | Orta-yüksek | M |
| 4 | P1 | Link/buton ayrımı: gezinme butonlarından altı çizgiyi kaldır ("Ajan karnesi"/"Analitik"/"Kuruluma devam et"), satır içi linkleri tek stile bağla | Orta | S |
| 5 | P1 | Yıkıcı/ciddi eylemler için `danger` varyantı (Reddet, Kilidi bırak, Sil) ve imza için tek "kritik" dili | Orta | S |
| 6 | P1 | Ajanlar kartı: genişliği artır (min 360px / çok sütun), link metinleri `truncate` + tooltip, "Aldığı iş / CEO'yu bekliyor" bloklarını ayır | Orta | S |
| 7 | P1 | Parola/ayar formlarında alan genişliğini 480px ile sınırla, parola göster/gizle ekle, birincil/ikincil buton hiyerarşisini sabitle | Orta | S |
| 8 | P2 | Kanban kartlarında boş rozetleri (Tarih/Etiket/"?") gizle, atanmamış için "Atanmadı" ikonu; görünüm-geçişi ikonlarına tooltip/etiket | Orta | S |
| 9 | P2 | Liste araç çubuğunu tek satırda topla; kayıtlı görünüm/CSV'yi "⋯" menüye al; filtre chip ve sıralama aynı şekil | Orta | S-M |
| 10 | P2 | Boş durumlara birincil eylem; sayfa-yükleme için skeleton, hata durumu için ortak bileşen; tarih biçimini tek kurala bağla (göreli + title'da tam tarih) | Orta | M |
| 11 | P2 | Pano: KPI kartı ile Bu hafta kartı arası boşluk, Tab turu kartı tam genişlik; dark mode ikon/kanban "?" avatar kontrastı; Arama'ya breadcrumb | Düşük-orta | S |
| 12 | P2 | Dark ve ayarlar-mobil sayfalarını gerçek veriyle ve otomatik kontrast (axe) ile yeniden doğrula; detay/oluşturma diyaloglarını ayrı turda denetle | Doğrulama | S |
