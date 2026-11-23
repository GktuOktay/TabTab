# Penpot ile birlikte kullanım

**Penpot**, tasarım yapmak için kullanılan ücretsiz bir araçtır ([penpot.app](https://penpot.app)). TabTab'ın parçası değildir. Tasarım Penpot'ta kalır. TabTab işlere, belgelere ve sorulara tasarımın bağlantısını ve küçük resmini getirir.

:::flow
:pen-tool: Tasarım Penpot'ta
:copy: Bağlantıyı kopyala
:file-text: TabTab'a yapıştır
:eye: Önizleme görünür
:::

> 💡 Penpot isteğe bağlıdır. TabTab onsuz da çalışır.

## :download: Penpot'u edin {#kurulum}

- **En kolayı:** [design.penpot.app](https://design.penpot.app) adresinde ücretsiz hesap aç. Kurulum gerekmez.
- **Kendi bilgisayarında:** [Penpot'un resmî kılavuzunu](https://help.penpot.app/technical-guide/getting-started/) izle. Penpot'u internete açma.

## :plug: TabTab'a tanıt {#bugun}

1. Kurulum sihirbazında `http://localhost:7300/baslangic/penpot` adresini aç.
2. Penpot'un adresini yaz.
3. Kaydet.

## :copy: Tasarımı bağla {#baglama}

1. Penpot'ta dosyayı ya da panoyu aç.
2. Adres çubuğundaki bağlantıyı kopyala.
3. TabTab'ta bir **iş**, **belge** ya da **soru** aç.
4. Alttaki **Penpot tasarımları** bölümüne bağlantıyı yapıştır.

Kart; adı ve küçük resmi gösterir. **Tasarımda göster** Penpot'u yeni sekmede açar.

> 💡 Spec'i imzalamadan önce ilgili panoların bağlantısını ekle. Neye imza attığın kayıtta kalır.

> ⚠️ Önizleme gelmediyse bağlantı yine de eklenir. Kartta "Önizleme alınamadı" yazar.

## :bot: Ajanlar ne görür? {#ajanlar}

Ajanlar bağlantıları okuyabilir ve ekleyebilir. Tasarımı **değiştiremez**. Tasarım kararı sende kalır.

:::details Teknik ayrıntı
### Adres ve belirteç {#adres}

Penpot adresi iki yerden okunur (ilki geçerlidir): `TABTAB_PENPOT_URL` ortam değişkeni, sonra sihirbazdaki adres.

Penpot yalnız kimlikli isteklere dosya adı ve önizleme veriyorsa bir erişim belirteci üret. Sunucuya `TABTAB_PENPOT_TOKEN_FILE` (dosya yolu, önerilen) ya da `TABTAB_PENPOT_TOKEN` ver. Belirteç veritabanına yazılmaz. Hiçbir API yanıtında, denetim kaydında ya da arayüzde görünmez. Ajanlara verilmez.

TabTab tek `compose.yaml` ile konteynerde çalışıyorsa `127.0.0.1` konteynerin kendisidir. Kendi makinendeki Penpot'a bağlantı eklenir ama önizleme alınamaz. Önizleme için hem tarayıcının hem konteynerin ulaşabildiği bir adres ver. Bulut sürümde bu sorun yoktur.

### Güvenlik kuralları {#guvenlik}

- Bağlantı, yapılandırılmış Penpot ile aynı adreste (protokol, ana makine, port) olmalıdır. Başka ana makine, kullanıcı bilgisi içeren ya da yönlendiren adresler reddedilir (SSRF koruması).
- Önizleme TabTab sunucusunda alınır: 5 sn zaman aşımı, boyut sınırı, yönlendirme izlenmez, 15 dakika önbellek. Yalnız png, jpeg ve webp kabul edilir. SVG kabul edilmez.
- Müşteri görünümünde Penpot bağlantıları görünmez.
- Penpot'u yalnız `127.0.0.1` üzerinde yayınla. Erişim belirtecini içeren dosyayı git'e, bulut senkronuna ve sohbete koyma.

### Ajan araçları {#arac}

MCP'de `list_penpot_links` bağlantıları okur. `attach_penpot_link` (`write:docs` kapsamı ve proje yetkisi gerekir) bağlantı ekler. Ajan bağlantı kaldıramaz. Penpot adı ve açıklamaları `untrusted` altında gelir.

### Diyagram {#diyagram}

Diyagramda bir düğüm seçince çıkan **Düğümün Penpot ekranı** bölümüne de bağlantı eklenir (düğüm kaydedilmiş olmalı).

### Henüz yapılmayanlar {#eksik}

Penpot'ta dosya değişince TabTab'ın haber alması, silinen dosyanın bildirilmesi ve ekran turu için ayrı bir sıralama ekranı. Bunlar için bağlantı yeterlidir.
:::
