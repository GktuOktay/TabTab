# Penpot ile birlikte kullanım

Penpot, açık kaynak bir tasarım aracıdır. TabTab bir tasarım aracı değildir; tasarım Penpot'ta kalır, TabTab o tasarımlara bağlantı verir. Bu sayfa Penpot'u kendi makinenizde nasıl çalıştıracağınızı ve TabTab'ın Penpot'la bugünkü ve planlanan ilişkisini anlatır.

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

## TabTab Penpot'a bugün nasıl bağlanır {#bugun}

Bu sürümde Penpot'a **özel bir entegrasyon yoktur**: Penpot'tan veri çekme, önizleme ya da ekran gömme çalışmaz. Bağlantı, sıradan bir web bağlantısıdır:

- Penpot'ta bir dosya ya da ekranı açın, adres çubuğundaki bağlantıyı kopyalayın.
- TabTab'ta ilgili **belgeye**, **işin açıklamasına**, **sohbet mesajına** ya da **diyagramın notuna** yapıştırın (belge ve açıklamalarda `[Giriş ekranı](http://127.0.0.1:8702/...)` biçimi). Yalnız `http`, `https`, `mailto` ve göreli bağlantılar çalışır; başka şemalar sanitize edilir.
- Bağlantıya tıklayınca Penpot yeni sekmede açılır. TabTab'ın güvenlik başlıkları (CSP `frame-ancestors 'none'`, `default-src 'self'`) dış sayfaların TabTab içine gömülmesine izin vermez; bu bilinçlidir.
- Sohbette bir kayda `SR-12` ya da `spec-0004` gibi anahtarla bağ kurulur; Penpot için böyle bir anahtar yoktur, tam bağlantı yapıştırılır.

TabTab'ın veri modelinde kayıtlar arası bağlar (`record_link`: ör. bir spec'in bir işi "uyguladığı" bağ) vardır; ancak bu bağların Penpot dosyası türü yoktur. Yani Penpot bağlantısı, TabTab için yalnız metin içindeki bir adrestir: bir kaydın Penpot'tan değiştiğini fark etmez, Penpot'un silinen bir dosyasını bildirmez.

Ajanlar için: bir ajan Penpot bağlantısını yalnız metin olarak okur ve yazar (`untrusted` alanı). Ajana Penpot erişimi vermek TabTab token'ından ayrı bir konudur; Penpot hesabınızın erişim belirteçlerini ajanla paylaşmayın.

## Planlanan entegrasyon {#plan}

Ürün isterlerinde (`docs/musteri-isterleri.md`) Penpot'la ilişki şöyle tarif edilir; **bunlar henüz uygulanmamıştır**:

- **F-8:** Dokümana, diyagrama ve göreve Penpot dosyası ve ekranı bağlanır; önizleme TabTab'da görünür, asıl kayıt Penpot'ta kalır.
- **F-36:** Sohbet mesajında Penpot ekranına bağlantı ve bağlantı önizlemesi.
- **F-57:** Diyagram düğümü bir Penpot ekranına bağlanır.
- **F-60:** Ajan, Penpot ekranı bağlantısı gibi nesnelere bağlamlı soru iğneleyebilir.
- **F-81:** Müşteriye ekran turu: Penpot ekranları müşteri akışı sırasıyla, tıklanabilir prototip bağlantısıyla gösterilir.

Kesin tasarım (önizlemenin nasıl alınacağı dahil) uygulanmadan önce bir spec'te ve mimari kararda yazılır; TabTab'ın CSP'si gevşetilmez. Bu sayfa o zaman güncellenecektir.

## Güvenlik notları {#guvenlik}

- Penpot'u yalnız `127.0.0.1` üzerinde yayınlayın; internete açmayın.
- Penpot yönetici/erişim belirteçleri CEO düzeyinde yetkilidir; ajan kullanıcısının okuyabileceği yerlere koymayın (TabTab ajan sınırı bunları kapsamaz).
- `local/.env` dosyası parola ve secret içerir; git'e, bulut senkronuna ve sohbete girmemelidir.
