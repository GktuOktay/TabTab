# Penpot ile birlikte kullanım

Penpot, açık kaynak bir tasarım aracıdır. TabTab bir tasarım aracı değildir; tasarım Penpot'ta kalır, TabTab o tasarımlara bağlantı verir. Bu sayfa Penpot'u kendi makinenizde nasıl çalıştıracağınızı ve TabTab'ın Penpot'la nasıl bağlandığını anlatır.

## Kendi Penpot'unuzu çalıştırmak {#kurulum}

Resmî kurulum kılavuzu: [help.penpot.app/technical-guide/getting-started](https://help.penpot.app/technical-guide/getting-started/). Genel bir sunucu kuruyorsanız onu izleyin.

Bu makinede TabTab'la yan yana, tek komutla çalıştırmak için `selfhost-stack` deposu hazır bir Docker Compose kurulumu içerir (BookStack, Penpot ve Plane; yalnız `127.0.0.1` üzerinde, parolalar makinede rastgele üretilir). Penpot parçası `stacks/penpot/compose.yaml` dosyasındadır:

```sh
git clone https://github.com/GktuOktay/selfhost-stack
cd selfhost-stack
./stack init            # local/.env üretir, secret'ları rastgele doldurur
./stack up penpot       # Penpot'u çeker, başlatır, sağlık denetimini bekler
./stack status penpot
```

Varsayılan adres `http://127.0.0.1:8702` (`local/.env` içindeki `PENPOT_PORT`). Gereksinimler: macOS, Docker ve Docker Compose v2.24.4 ya da üstü. Penpot boşta yaklaşık 2,9 GiB bellek kullanır.

Kurulum şu servislerden oluşur: `penpot-frontend` (yalnız `127.0.0.1` üzerinde yayınlanır), `penpot-backend`, `penpot-exporter`, PostgreSQL ve Valkey (ikisi de dış porta açılmaz). Telemetri kapalıdır; kayıt kapalıdır (`disable-registration`).

**İlk profil.** Kayıt kapalı olduğu için ilk kullanıcıyı komutla açarsınız:

1. `local/.env` içine `PENPOT_EXTRA_FLAGS=enable-prepl-server` yazın ve `./stack up penpot` çalıştırın.
2. `docker exec -ti selfhost-penpot-penpot-backend-1 python3 manage.py create-profile` ile profili oluşturun.
3. `PENPOT_EXTRA_FLAGS` değerini boşaltın ve `./stack up penpot` komutunu tekrar çalıştırın.

`enable-prepl-server` kimliksiz bir REPL açar; açık bırakmayın.

**Yedek ve durdurma.** `./stack backup penpot` veritabanı dökümünü ve dosya hacimlerini `local/backups/penpot/<UTC>/` altına yazar; `./stack down penpot` konteynerleri durdurur, veri hacimlerini silmez. `local/` dizini parola içerir: iCloud ve benzeri senkron araçlarının dışında tutun.

Not: Penpot, TabTab yığınının (Colima + Caddy + `tabtab.home.arpa`) parçası değildir; ayrı bir Docker ortamında çalışır ve ayrı bir adres kullanır.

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
- `local/.env` dosyası parola ve secret içerir; git'e, bulut senkronuna ve sohbete girmemelidir.
