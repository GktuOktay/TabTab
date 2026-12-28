# ADR-0014: Async veri katmanı

- Durum: Önerildi (Proposed) · Tarih: 2026-12-28
- İlgili: ADR-0001 (yığın), ADR-0004 (denetim zinciri), ADR-0005 (dağıtım) · Spec: 0031

## Bağlam
Sunucu SQLite'a senkron erişir: sorgu bitene dek süreç başka işe bakmaz. PostgreSQL ağ üzerinden çalıştığı için bu biçim onunla kullanılamaz. Senkron erişim, iki isteğin veri adımlarının iç içe geçmesini de kendiliğinden önler; async erişimde bu güvenceyi veri katmanı açıkça vermelidir.

Bu karar yalnız erişim biçimini değiştirir. Motor SQLite kalır; şema, migration ve yedek biçimi aynıdır, API sözleşmesine yalnız `503 write_busy` eklenir. **PostgreSQL motoru bu kararın konusu değildir: spec 0032 ve ADR-0015'tedir.** Verinin taşınması 0033'tür.

## Karar

### 1. Tek arayüz: `AsyncDb`
- `apps/server/src/db/async.ts` içinde `AsyncDb` arayüzü, uygulaması `SqliteAsyncDb`; bağlantı başına tek örnek. Sorgular `get`, `all`, `run`; işlemler `tx` (yazma) ve `readTx` (tek anlık görüntü).
- İşlem durumu `AsyncLocalStorage`'dadır (yalnız `als.run`). Açık işleme başka akışın sorgusu katılmaz, sonucunu görmez.
- Sonunda iki kalıcı bağlantı vardır: yazma (yalnız sıradan ulaşılır) ve okuma (salt okunur). En dış `readTx` kendi salt okunur bağlantısını açar ve kapatır.
- İç içe `tx` savepoint'tir ve aynı anda tek iç `tx` açık olur; kardeşi beklemeden `sibling_savepoint` alır. İşlem içinde yutulan veritabanı ya da katman hatası `tx_aborted` ile her şeyi geri alır. Kapanmış işlem `tx_closed`, işlem dışında yazan `get`/`all` `write_outside_tx` verir.
- İşlem açıkken ağ çağrısı, dış süreç ya da scrypt başlatmak hatadır.
- Senkron `Db` ve `openDatabase` kalır; onları yalnız kendi bağlantısında koşan küme kullanır: bağlantı ve migration, hazırlık ve zincir doğrulaması, worker işleri, yedek, geri yüklemenin kilit ve kopya adımları.

### 2. Tek yazma sırası, iki süre sınıfı
| Sınıf | Kim | Süre dolunca |
|---|---|---|
| 5 sn | İsteğin ilk yazması, idempotency anahtarı açma, `last_*` alanları | `503 write_busy` (HTTP'de `Retry-After: 1`), o yazmadan 0 satır; `last_*` düşerse istek sürer |
| 60 sn | Güvenlik yazmaları (giriş, çıkış, iptal, duraklatma, parola), ilk COMMIT'ten ya da dış etkiden sonraki yazmalar, kapanış, arka plan işleri, CLI | Günlük ve sayaç |

- Sıra ilk giren ilk çıkar; süre her bekleyişte ayrı sayılır. Çalışan işlem kesilmez, 1 sn'yi aşan günlüğe yazılır.
- 5 sn sınıfında çağıran başına en çok 10, toplam 500 bekleyen olur; aşan hemen `write_busy` alır. Bağlantısı kopan istek sıradan çıkar.

### 3. Tek genel yetki kuralı
- Her akış yetkisini bir kez bildirir: yeniden denetim, herkese açık ya da `system:<ad>`. Bildirmeyenin en dış yazması koşmaz (`no_authority`).
- En dış yazma işlemi ilk komut olarak yetkiyi, yazan istekte bakım kipini de yeniden okur. Herkese açık akış yalnız bakımı okur; `/auth/*` okumaz.
- İlk gerçek COMMIT'ten ya da dış etkiden (ör. push) sonra yeniden denetim yoktur, 60 sn sınıfı geçerlidir ve `write_busy` dönmez.
- **İstisna:** token, passkey, parola, kurtarma anahtarı, oturum, imza ya da onay yazan işlem her zaman denetler. Reddedilirse çağıran denetimin kendi kodunu alır, önceki COMMIT'ler kalır.
- İdempotency, ret kaydı ve `last_*` gibi yardımcı yazmalar yeniden denetlenmez ve ilk COMMIT sayılmaz; bu yerler ile `system` ve herkese açık bildirimler testte sabit listeye bağlıdır.

### 4. Geçiş sırası
Önce genişlet, en son sil. Her adım `dev`'e kendi PR'ıyla girer; `dev` her adımda derlenir ve testleri yeşildir.
1. Köprü: `AsyncDb` senkron yolun yanında, aynı bağlantıda (T1a); lint kuralları (T1b).
2. Ortak yüzeylerin async ikizleri ve uçtan uca ilk modül, `glossary` (T1d-1..3); bayat okuma bekçisi (T1c).
3. **Dur/devam sınaması (T1-G).** Kalırsa birleşmiş PR'lar ters sırada geri alınır, yeni plan CEO imzasına gider.
4. Test yardımcıları (T2d), çağıranlar: rotalar, MCP, CLI ve işler (T2a-c).
5. Üst servisler (T3a-c), alt servisler (T4a-b), depolar (T5a-b).
6. Senkron biçimlerin mekanik silinmesi (T6a; `dev` yalnız burada başka sunucu işine kapalı), sonra iki bağlantı ve köprü parçalarının sökülmesi (T6b).

T1a'dan son kapılar geçene dek `dev`, `test`'e yükseltilmez; acil düzeltme `main`'den hotfix çıkar ve `dev`'e de alınır.

| Köprü koşulu | Geçişten sonra |
|---|---|
| K1: `BEGIN` ayrı olay döngüsü turunda | Gider; yazma bağlantısına yalnız sıradan ulaşılır |
| K2: `foreign_tx`, `tx_closed`, `sibling_savepoint` redleri | `foreign_tx` gider, öteki ikisi kalır |
| K3: açık kalan işlem nöbetçisi | Gider; yerini dış çağrı taraması ve uzun işlem günlüğü alır |
| K4: `Uow` açık async işlemi görür, savepoint olur | Kalır; çıplak `BEGIN` kolu gider |
| K5: senkron `Uow.write` Promise dönen geri çağrıyı reddeder | Tersine döner; yalnız async geri çağrı kabul edilir |
| K6: olaylar işlem bağlamında birikir, bağlam dışında yayılır | Kalır |
| K7: yazmanın dayandığı okuma aynı işlemdedir | Kalır; bayat okuma bekçisi denetler |

## Reddedilen seçenekler
- **`tx` parametresini elden ele geçirmek:** yüzlerce imza değişir.
- **ORM:** veri erişimi için elendi.
- **Üçüncü kalıcı bağlantı:** okuma yolu ve hazırlık denetimleri aynı salt okunur bağlantıyı kullanır.
- **Tek dalda tek büyük değişiklik:** bütün hatalar son pakette görünürdü.
- **Bayat okumayı lint ile bulmak:** veri akışını göremez. **Her uca ikiz istek:** farklı uçlar arasındaki yarışı görmez.

## Sonuçlar
- Yeni bağımlılık yok. Hız artışı hedef değildir.
- Yoğunlukta istemci `503 write_busy` alabilir ve aynı `Idempotency-Key` ile yineler. İlk COMMIT'ten sonra reddedilen isteğin yinelemesi işi ikinci kez yapmaz, `409 idempotent_replay_secret` alır.
- Unutulan `await` tür denetimi ve lint ile CI'da kırılır.
- Geri dönüş: 0030'u içeren sürüme yalnız eski imajla dönülür. 1.2.x'e dönüş, 0025'in migration'ı yüzünden güncelleme öncesi yedeği ister.
- 0032 `AsyncDb`'nin ikinci uygulamasını yazar. Kodu, 0031 `dev`'e girip kapıları geçince başlar; `dev`'e birleşmesi 0031 yayınlanıp 3 gün gözlendikten sonradır.

**Kalan risk**
- Çok işlemli istek (içe aktarma) sürerken gelen iptal onu yarıda kesmez.
- İptal sırayı atlamaz: ondan önce sıraya girmiş yazmalar yazılır, sonrakiler reddedilir.
- Bekçi, testin koşmadığı yolu, yeniden okuyup eski değişkeni kullanan kodu, süreç belleğini, CLI'yı ve ikinci süreci görmez; bunlar yarış testlerine ve incelemeye kalır.
- Sıra sınırları (10 ve 500) ile 3 günlük gözlem yargıdır, ölçüm değildir.
