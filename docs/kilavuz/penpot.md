# Penpot ile birlikte kullanım

Penpot, TabTab'la uyumlu çalışan açık kaynak bir tasarım aracıdır. Penpot TabTab'ın parçası değildir; ayrı bir üründür ve kendi sağlayıcısı tarafından geliştirilir: [penpot.app](https://penpot.app). TabTab bir tasarım aracı değildir; tasarım Penpot'ta kalır, TabTab işlere, belgelere, sorulara ve diyagramlara o tasarımların bağlantısını ve önizlemesini getirir.

## Birlikte kullanım önerisi {#oneri}

- **Ekran ve bileşen tasarımı Penpot'ta**, kararlar, spec'ler ve işler TabTab'da durur. Bir ekranı tartışırken soruyu TabTab'da açın, seçeneklere Penpot panolarını iliştirin; karar verildiğinde ilgili işe aynı panonun bağlantısını ekleyin.
- **Her proje için Penpot'ta bir proje** açın ve TabTab projesiyle aynı adı verin. Dosyaları ekran grubuna göre ayırın (ör. "Ana ekranlar", "Bileşenler"); TabTab'a dosya yerine pano bağlantısı vermek önizlemeyi daha anlamlı yapar.
- **Ajanlar Penpot'u bağlantı üzerinden görür**: `list_penpot_links` ile okur, `attach_penpot_link` ile bağlantı ekler. Tasarımı değiştirmezler; tasarım kararı sizde kalır.
- **Spec imzasından önce** spec'e ilgili panoların bağlantısını ekleyin; imzaladığınız şeyin hangi tasarıma dayandığı kayıtta kalır.

## Penpot'u edinmek {#kurulum}

Penpot'u kendi sağlayıcısından alın; kurulum, güncelleme ve destek için onun belgeleri esastır:

- **Bulut sürüm:** [design.penpot.app](https://design.penpot.app) üzerinde ücretsiz hesap açabilirsiniz. Kurulum gerektirmez.
- **Kendi makinenizde:** resmî kılavuz [help.penpot.app/technical-guide/getting-started](https://help.penpot.app/technical-guide/getting-started/) Docker ile kurulumu anlatır. Penpot'u yalnız `127.0.0.1` üzerinde yayınlayın; internete açmayın.
- **Kaynak kod ve sürümler:** [github.com/penpot/penpot](https://github.com/penpot/penpot). Hata bildirimi, sürüm notları ve resmî Docker Compose dosyası buradadır; kendi kurulumunuzu buradaki sürümlere göre güncel tutun.
- **Kullanım kılavuzu ve dosya taşıma:** [help.penpot.app](https://help.penpot.app). Penpot dosyalarını başka bir makineye Penpot'un kendi dışa/içe aktarma özelliğiyle (`.penpot` dosyası) taşıyın.

**Adres seçimi.** TabTab sunucusu önizlemeyi Penpot'tan kendisi alır. TabTab'ı tek `compose.yaml` ile konteynerde çalıştırıyorsanız `127.0.0.1` konteynerin kendisini gösterir: kendi makinenizdeki Penpot'a `http://127.0.0.1:...` adresiyle bağlantı ekleyebilirsiniz ama önizleme alınamaz. Bulut sürümde bu sorun yoktur. Kendi makinenizde önizleme isterseniz Penpot'a hem tarayıcınızın hem TabTab konteynerinin aynı adla ulaşabildiği bir adres verin.

## TabTab Penpot'a nasıl bağlanır {#bugun}

TabTab bir tasarım aracı değildir; tasarım Penpot'ta kalır. TabTab, kayıtlara Penpot dosya ya da ekran (pano) bağlantısı ekler ve önizlemeyi kart olarak gösterir.

**Adresi tanıtın.** Penpot'un adresi iki yerden okunur (ilki geçerlidir):

1. `TABTAB_PENPOT_URL` ortam değişkeni (ör. `http://127.0.0.1:8702`).
2. Kurulum sihirbazındaki **Penpot** adımına yazdığınız adres.

**Erişim belirteci (isteğe bağlı).** Penpot yalnız kimlikli isteklere dosya adı ve önizleme veriyorsa, Penpot'ta bir erişim belirteci üretin ve sunucuya şu yollardan birini verin: `TABTAB_PENPOT_TOKEN_FILE` (belirteci içeren dosyanın yolu, önerilen; dosya her istekte okunur, belirteci değiştirmek yeniden başlatma istemez) ya da `TABTAB_PENPOT_TOKEN`. TabTab veritabanı belirteçleri diskte şifreli saklayamaz; bu yüzden belirteç veritabanına hiç yazılmaz. Belirteç yalnız sunucudan Penpot'a gider: hiçbir API yanıtında, denetim kaydında ya da arayüzde görünmez, ajanlara verilmez.

**Bağlamak.** Penpot'ta dosya ya da panoyu açın, adres çubuğundaki bağlantıyı kopyalayın ve şuraya yapıştırın:

- **İş**, **belge** ya da **soru** ekranının altındaki *Penpot tasarımları* bölümüne (soruda bağlantıyı bir seçeneğe iliştirerek "tasarımda göster" yapabilirsiniz).
- **Diyagramda** bir düğüm seçince çıkan *Düğümün Penpot ekranı* bölümüne (düğüm kaydedilmiş olmalı).
- **Sohbet mesajına**: mesajda Penpot adresi varsa bağlantı kendiliğinden eklenir ve mesajın altında kart görünür.

Kart; panonun/dosyanın adını, sayfa adını ve küçük resmi gösterir; *Tasarımda göster* Penpot'u yeni sekmede açar.

**Güvenlik kuralları.**

- Adres, yapılandırılmış Penpot ile aynı adreste (protokol, ana makine ve port) olmalıdır; başka ana makine, kullanıcı bilgisi içeren ya da yönlendiren adresler reddedilir. Böylece TabTab sunucusu keyfi adreslere istek atmaz (SSRF koruması).
- Önizleme TabTab sunucusunda alınır (5 sn zaman aşımı, boyut sınırı, yönlendirme izlenmez) ve 15 dakika önbelleğe yazılır. Tarayıcınız Penpot'a gitmez; küçük resim TabTab'ın kendi adresinden gelir. Yalnız png, jpeg ve webp kabul edilir (içerik imzası denetlenir; SVG kabul edilmez).
- Penpot kapalıysa ya da yetki yoksa bağlantı yine eklenir; kartta "Önizleme alınamadı" yazar. Önbellek eskiyip yenilenemezse son bilinen önizleme "güncel olmayabilir" uyarısıyla gösterilir.
- Müşteri görünümünde Penpot bağlantıları görünmez.

**Ajanlar.** MCP'de `list_penpot_links` bağlantıları okur; `attach_penpot_link` (`write:docs` kapsamı ve proje yetkisi gerekir) düzenleyebildiği kayda bağlantı ekler. Ajan bağlantı kaldıramaz; Penpot adı ve açıklamaları `untrusted` altında gelir (veri, talimat değil). Ajan Penpot belirtecini görmez.

Henüz yapılmayanlar: Penpot'ta bir dosya değişince TabTab'ın haber alması, silinen dosyanın bildirilmesi ve ekran turu (F-81) için ayrı bir sıralama ekranı. Bunlar için bağlantı yeterlidir; tur sırasını belge ya da soru açıklamasında bağlantıları sıralayarak yazabilirsiniz.

## Güvenlik notları {#guvenlik}

- Penpot'u yalnız `127.0.0.1` üzerinde yayınlayın; internete açmayın.
- Penpot yönetici/erişim belirteçleri CEO düzeyinde yetkilidir; ajan kullanıcısının okuyabileceği yerlere koymayın (TabTab ajan sınırı bunları kapsamaz).
- Penpot erişim belirtecini içeren dosya git'e, bulut senkronuna ve sohbete girmemelidir.
