# ADR-0009: Aktarım onarımı ve dışarıdan gelen imza durumu

Durum: kabul · Bağlam: BookStack aktarımı (spec-0006), imza (ADR-0002, ADR-0008)

## Sorun

İlk BookStack aktarımı canlı veride dört hata bıraktı: (1) BookStack'te imzalı görünen spec'ler imzasız `draft` geldi, (2) inceleme/eleştiri/görüş sayfaları spec olarak geldi, (3) BookStack'te verilmiş tüm kararlar `proposed` kaldı, (4) çok sayıda karar yalnız "Karar Kaydı" başlığıyla geldi.

## Karar

**İmza (1).** İmza yalnız CEO oturumu/passkey eylemidir; aktarım ve onarım imza ÜRETMEZ. `spec.status` değişmez (`draft`), `signature` satırı yazılmaz. Yerine bilgi amaçlı, additive bir işaret: `spec.external_status` (`signed` = BookStack'te imzalandı, `signable` = imzalanabilirdi), `external_source` (`bookstack`), `external_at` (kaynak zamanı: CEO'nun `İMZALIYORUM` yorumu → sayfa güncelleme → son revizyon → yorum; bilinmiyorsa boş). API'de `Spec.externalSigned`, arayüzde listede ve ayrıntıda rozet. Bu alanı yalnız aktarıcı/onarım yazar (HTTP yazma yolu yok).

Sonuçlar: "İmza bekleyen" `status = awaiting_signature` süzer; işaret hiç okunmaz, dolayısıyla dış-imzalı spec orada çıkmaz. İmza kapıları (TR-6 `spec_unsigned`: işi başlatma) yalnız gerçek `signature` satırına bakar; dış işaret kapıyı AÇMAZ, iş gerçekten imzalanana kadar bekler. İstenirse spec normal akışla (revize → kapılar → imza) yeniden imzalanır.

İmza kaynağı `git` olan projelerde bu kapı kuralı ADR-0015 ile değişir.

**Tür (2).** Spec kitabındaki inceleme sayfaları (eleştiri, görüş, inceleme, tarama, scout, uygulama notu, sapma kaydı, AppSec delta) `report` olur; konu spec'e `record_link` (`reviews`, rapor → spec) ve gövde başında "İlgili spec" satırıyla bağlanır (konu: başlıktaki numara, yoksa gövdenin başındaki ilk `spec-NNNN`). BookStack yorumları rapor gövdesine işlenir (rapor kaydında yorum alanı yok). `spec_version` değişmez ve silinemez olduğundan eski spec silinmez: arşivlenir ve `record_redirect` ile yeni rapora yönlenir; `GET /specs/{eski}` 404 vermez, `movedTo` döner, arayüz "rapora taşındı" gösterir. `import_map` sayfayı artık rapora eşler (`import-verify` tutarlı).

**Karar (3, 4).** BookStack'te kayıtlı karar verilmiş karardır: `accepted`; `decision.decided_source/decided_at` kaynak ve kaynak zamanını tutar. Kaynak açıkça öneri/taslak diyorsa (`masa` durumu, "Durum:" satırı, "öneri aşamasında") `proposed` kalır; reddedildi/geçersiz → `proposed` kalır ve uyarı verilir (karşılığı olmayan durum). Genel başlık ("Karar Kaydı"…) gövdenin ilk anlamlı başlığından, yoksa ilk cümlesinden türetilir; özgün başlık `decision.original_title`'da kalır ve ayrıntıda gösterilir.

## Onarım (`repair-import`)

`./cli repair-import --source bookstack <dump.json> [--ceo "Ad"] [--dry-run]`. Yeniden aktarım değil, yerinde düzeltme; aktarıcıyla aynı sınıflandırma kuralları (`import/classify.ts`) kullanılır. Yalnız `system:import-bookstack` tarafından oluşturulmuş ve değişmemiş (satır sürümü 1, `updated_at = created_at`; taşıma için ayrıca imza/kapı/bulgu/onay/bağlı iş/insan yorumu yok) kayda dokunur; düzenlenmiş kayıt atlanır ve uyarıyla raporlanır. İdempotent (ikinci çalıştırma "zaten onarılmış"). Her değişiklik `system:import-repair` aktörüyle denetim satırı yazar. `--dry-run` DB'nin geçici kopyasında çalışır, canlıya yazmaz.

## Şema (additive, migration 3300)

`spec.external_status|external_source|external_at`, `decision.decided_source|decided_at|original_title`, `record_redirect` tablosu. Korumalı tablolara dokunulmaz.
