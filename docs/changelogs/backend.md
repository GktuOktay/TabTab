# Değişiklik günlüğü: backend

- kapı kapsamı agency-gate kimliğiyle verilir; kapı ajanı yalnız iş ve soru açar, kendi açtıklarını düzeltir
- soru geri çekmede yetki ve durum kuralı sürüm karşılaştırmasından önce çalışır; eski kapı kapsamının süresi geçerli açılış zamanıyla hesaplanır
- Projeye spec imza kaynağı ayarı (tabtab | git) veritabanı ve iş kuralı düzeyinde eklendi; varsayılan tabtab
- İçe aktarma ve geri yükleme, projenin spec imza kaynağını yerel ve doğrulanmış duruma göre belirliyor
- Projelere spec imza kaynağı ayarı eklendi; kaynağı git olan projelerde TabTab imza kartı açılmaz ve bu spec'ler imza bekleyen sayılmaz
- Spec'in depodaki dosyasını ve git imza durumunu salt okunur dönen, yalnız CEO'ya açık bir uç eklendi
- depo spec başlıkları doğrusal sürede okunur
- spec bağı değişen işin denetim kaydı eski ve yeni spec anahtarını taşır
- birleştirmede eklenen başlamış işlerde imza kuralı `implements` bağlarıyla birlikte uygulanır
- reddedilmiş spec her iki imza kaynağında işi durdurur
- spec imza kaynağı alanı ve süzgeci müşteri görünümü dışındaki CEO oturumuna açıktır
- ajan günlük kotası için sayaç tablosu, sınır sütunları ve sözleşme alanları eklendi; davranış henüz değişmedi
- ajan başına günlük istek sayımı ve kota reddi eklendi; sohbet kanal listesi var olan kanal için yazma denemiyor
- günlük ajan sayaçları 90 gün sonra temizlenir; yedekten dönüşte günlük sınırın sıkısı ve bugünün sayacının büyüğü korunur
- ajan başına günlük yazma sayımı ve sınır dolunca 429 yanıtı eklendi
- ajan günlük sınırları CEO oturumundan düzenlenir; yüzde 80 ve dolunca bildirim üretilir; ajan görünümü son 7 günün kullanımını verir
- soru kuralı işlevi, `rollbackCost` ve `questionRules` sözleşme alanları, altı alt kod ve masa sözleşmesi 1.1 eklendi
- ajan başına soru kuralı kipi (`warn`/`reject`) ve sorularda geri dönüş maliyeti eklendi; migration 4000 sonrası eski sürüm aynı veriyle açılmaz
