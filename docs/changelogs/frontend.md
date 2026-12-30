# Değişiklik günlüğü: frontend

- token pencereleri ve mock kuralları ortak şablon sabitlerini kullanır
- kurulum sihirbazında Claude Code izin listesi kapı kapsamlarını göstermez
- Proje Git sekmesine spec imza kaynağı ayarı ve spec ekranına salt okunur git imzası kartı eklendi; git kaynaklı projelerin spec'leri imza bekleyen sayaçlarında yer almaz
- proje Git sekmesinin salt okuma notu depo bilgisini anlatır
- web ajan verisine günlük sınır ve kullanım alanları ile ajan güncelleme çağrısı eklendi; ajan kartı günlük kotayı gösterir ve sınırı düzenletir; `/ayarlar/ajanlar` Ajanlar sekmesini açar
- soru ayrıntısı ve soru turu ekranlarında kural işaretleri ve geri dönüş maliyeti gösterilir; ajan kartında "Soru kuralları" seçimi vardır
- şık seçmeyen önerilen değer "Öneri yok" işareti alır; ajan kartı soru kuralı kipini kayıttan sonra sunucudan yeniler
- iş sayfasına bağımlılık uyarı bandı, ilişki ekleme ve kaldırma ile salt okunur görev bilgisi, iş listesine "Bağımlılık bekleyen" süzgeci eklendi
- örnek veri kipinde reddedilen ilişki ekleme yalnız satır içi hata gösterir
- Denetim sekmesi, kuyruktan gelen satırda "Kuyruktan" etiketini ve ajanın beyan ettiği zamanı gösterir
- spec metni alanının erişilebilir adı var; proje rozetinin yazı rengi spec ekranında korunur; token iptal düğmesinin adı görünen yazıyla uyumlu; erişilebilirlik taraması token penceresi, ajan adımı ve eski kapı işaretini de kapsar
- bildirimlerdeki sistem adresi yedek durumu ekranını açar
