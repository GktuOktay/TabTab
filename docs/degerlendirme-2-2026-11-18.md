# TabTab prototipi: ikinci değerlendirme (2026-11-18)

Kapsam: önceki rapordaki (`docs/degerlendirme-2026-11-18.md` §6) 12 maddenin doğrulanması ve modül derinliğinin ölçülmesi.
Yöntem: kaynak kodu okundu (`src/mocks/store.ts`, `selectors.ts`, `types.ts`, `src/features/**`, `src/app/**`). Testler çalıştırıldı: `npx vitest run` sonucu 26 dosya, **316/316 geçti** (süre 6,2 sn). Ekranlar tarayıcıda **gezilmedi**; ekranla ilgili puanlar koddan çıkarıldı. Git geçmişi yok (`main` dalında commit yok), bu yüzden değişikliklerin ne zaman yapıldığı **doğrulanmadı**.

## 1. Kısa hüküm

**A. Yeniden değerlendirme.** 12 maddenin 11'i store'da yapılmış ve testle kanıtlanmış. 6. madde (tek görünürlük seçicisi) kısmen yapılmış: sayaçlar ve detay sayfaları seçiciyi kullanıyor, ancak bildirim paneli ile komut paleti kullanmıyor. 12. madde (git) yalnız okunan bir veri modeli olarak var. Yeni bulgular arasında iki kural açığı yüksek önemde: imzasız spec'e bağlı bir iş "Engelli" dışındaki bir durumdan başlatılabiliyor (F-1), ve revize edilen spec eski kapı sonuçlarıyla doğrudan imzaya düşüyor (F-2). Ayrıca müşteri görünümünde iç kayıt başlıkları görünüyor (F-3). İsterler genel olarak karşılanıyor. Açık kalanlar: ADR akışı (3.9), ajan belleği ve tam metin arama (3.15), git eylemleri (3.22).

**B. Derinlik.** Ortalama yaklaşık 2,9/5. Çekirdek modüller (Spec/İmza/Onay, İşler, Sorular/Kararlar, Denetim) 3,5–4 düzeyinde, yani backend bağlanınca çalışacak iskelete yakın. Çevre modüller 2–2,5 düzeyinde: Sohbet, Belgeler, Ajanlar, Teslimler/Git ve Müşteri görünümü tıklanıyor ama sığ. Backend bağlanmadan önce önerilen hedef, çekirdek modüllerde 4, çevre modüllerde 3. Bu hedefe göre toplam fark yaklaşık 10 puan. Farkın büyük kısmı Sohbet, Belgeler, Teslimler/Git ve Ajanlar modüllerinde.

## 2. 12 maddenin doğrulanması

| # | Madde | Durum | Kanıt (dosya:satır) | Test |
|---|---|---|---|---|
| 1 | `signSpec` ön koşulları | Yapıldı | `store.ts:610-645` (ajan reddi, `awaiting_signature` şartı, `specGatesOk`, açık bulgu kontrolü) | `rules.test.ts:24,41,48` |
| 2 | Engelli işten çıkışın engellenmesi | Yapıldı, açığı var (F-1) | `store.ts:567-574` `blockedExitReason`; `updateIssue` 1221, `moveIssue` 1238, `bulkUpdate` 1252 | `rules.test.ts:64,79,85` |
| 3 | `reviseSpec`, `bodyHash` | Yapıldı, açığı var (F-2) | `store.ts:647-701` (sürüm artışı, `signatureHistory`, işlerin yeniden engellenmesi, onayın yeniden açılması); `bodyHash` 630 | `rules.test.ts:93,113,122` |
| 4 | Principal ve ajan yetkisi | Yapıldı | `store.ts:490-548` `AGENT_ACTIONS` izin listesi ve `guard` | `rules.test.ts:134,155,169`; `diagrams.test.ts:134` |
| 5 | Ret ve değişiklik isteği onayı kapatır, gerekçe zorunlu | Yapıldı | `store.ts:748-790`; `decideApproval` gerekçe kontrolü 798, imza onayının spec'e bağlanması 800-804 | `rules.test.ts:175,184,193`; `audit.test.tsx:49,61` |
| 6 | Tek görünürlük seçicisi | Kısmen | `selectors.ts:17-40` (`isVisible`, alan yoksa gizli); detay sayfaları: `IssueDetailPage.tsx:58`, `SpecDetailPage.tsx:47`, `DecisionDetailPage.tsx:168`. Seçiciyi kullanmayanlar: `NotificationHost.tsx:26-27`, `CommandHost.tsx:45-48` | `rules.test.ts:208,218`; bildirim paneli ve palet için test yok |
| 7 | Neden zinciri (karar → spec → iş → teslim) | Yapıldı | `createSpecFromDecision` 703-746, `createIssue` specRef bağı 1165-1210, `linkDelivery` 1000-1015 | `rules.test.ts:250,264,275` |
| 8 | Diyagram ana store'da | Yapıldı | `store.ts:280-294` eylemleri; `types.ts:468-502` (düğüm, kenar, sürüm); öneri kabul/ret 1576 | `diagrams.test.ts` (10 test) |
| 9 | Sohbet ve Genel kanal store'da, okuma imleci | Yapıldı | `markChannelRead` 1086; `types.ts:425-430` `lastReadAt`; `selectors.ts:69` `unreadCount` | `chat.test.ts:19,27,47,53` |
| 10 | Beklenenler rozeti, kapsama süzülen sayaçlar | Yapıldı | `Sidebar.tsx:63`, `Topbar.tsx:111`, `selectors.ts:31-50` | `rules.test.ts:218` |
| 11 | Genel denetim kaydı | Yapıldı | `store.ts:526-538` (`log`, `ok`, `deny`, salt ekleme); arayüz: `features/dashboard/AuditTab.tsx` | `rules.test.ts:285,297,308`; `audit.test.tsx:18,36` |
| 12 | Git en az model | Yapıldı (yalnız model) | `types.ts:549-575` (`Repository` product/project, `CommitRef`, `PullRequestRef.ciStatus`); `selectors.ts:86-92` | `git.test.ts` (6), `features/git.test.tsx` (6) |

Not: bazı oluşturma eylemleri `guard` çağırmıyor (`createIssue` 1162, `createQuestion`, `createDoc`, `as ?? CEO` kullanıyorlar). Hepsi ajan izin listesinde olduğu için bugün bir sızıntı yok; ancak kalıp tutarsız.

## 3. Yeni bulgular ve gerilemeler

| No | Önem | Senaryo | Kanıt | Öneri |
|---|---|---|---|---|
| F-1 | Yüksek | İmzasız spec'e bağlı bir iş `backlog` durumunda oluşturuluyor; `createIssue` yalnız todo, doing, review ve done durumlarını `blocked` yapıyor. Sonra `moveIssue(id,'doing')` reddedilmiyor, çünkü `blockedExitReason` yalnız mevcut durum `blocked` ise devreye giriyor. Aynı açık `reviseSpec` için de geçerli: `backlog` durumundaki işler yeniden engellenmiyor. İmza kapısı atlanmış oluyor. Ajan da bu yolu kullanabilir. | `store.ts:567-570`, `1170`, `663` | Kuralı hedef duruma bağlayın: bağlı spec imzasızsa todo, doing, review ve done durumlarına geçiş yasak olsun (mevcut durum ne olursa olsun). Bunun için test ekleyin. |
| F-2 | Yüksek | Bir spec'in v1 sürümü kapıları geçmiş. Gövde değiştirilip `reviseSpec` çağrılıyor. `ready` hesabı eski kapı sonuçlarını kullandığı için v2 doğrudan `awaiting_signature` oluyor ve spec-critic ile appsec yeni metni görmeden spec imzalanabiliyor. Bu eylemi ajan da yapabiliyor (`reviseSpec` izin listesinde). | `store.ts:656`, `675-677` | Revizyonda kapıları `pending` durumuna sıfırlayın ya da kapı sonucuna `version` alanı ekleyip imzada sürüm eşleşmesini zorunlu tutun. |
| F-3 | Orta | Müşteri görünümü açıkken bildirim paneli tüm bildirimleri gösteriyor (ör. "İmzalandı · spec-…"). Komut paleti de tüm soru, spec, karar ve iş başlıklarını listeliyor. Sayaçlar ise 0 gösteriyor. `AppNotification` tipinde `visibility` alanı yok. | `NotificationHost.tsx:26-27`, `CommandHost.tsx:45-48` | İki listeyi de `isVisible` üzerinden geçirin; bildirime `visibility` alanı ekleyin. |
| F-4 | Orta | İmza onayında "Reddet" seçmek spec'i kalıcı olarak `rejected` yapıyor (`rejectSpec`). Spec'e geri dönüşü olmayan bir ret uygulanıyor. Değişiklik isteği yolu sunulmuyor. | `store.ts:803` | Onay ekranında "Değişiklik iste" ile "Reddet" ayrı eylemler olsun; varsayılan eylem değişiklik isteği olsun. |
| F-5 | Düşük | `createIssue` ve diğer oluşturma eylemleri `guard` ve `deny` yolunu kullanmıyor. Boş başlıkla ya da var olmayan projeyle iş açılabiliyor (anahtar `TSK-n` oluyor). | `store.ts:1162-1168` | Doğrulama ekleyin ve `guard` kullanımını tek kalıba indirin. |
| F-6 | Düşük | `decideApproval` ile spec'i zaten imzalı ya da reddedilmiş olan bir imza onayı onaylanırsa, kod genel yola düşüyor ve onayı spec kuralları olmadan kapatıyor. | `store.ts:800-806` | Bu durumu açıkça reddedin. |

Gerileme: eski davranışlarda kırılma görülmedi (316 testin hepsi geçti). Ekran gerilemesi **doğrulanmadı** (tarayıcıyla gezilmedi).

İster karşılama (kısa): 3.4 İmza ve 3.6 Ajan erişimi karşılanıyor, ancak F-1 ve F-2 açıkları var. 3.8 Müşteri görünümü kısmen karşılanıyor (F-3). 3.9 ADR'ler belge olarak var; ayrı bir ADR akışı (öner, kabul et, yerini al) **bulunamadı**. 3.15 Arama, komut paletinde başlık aramasıyla sınırlı; tam metin arama ve ajan belleği yok. 3.22 Git yalnız okunuyor. Bunların dışındaki 3.x maddeleri ekran ve test düzeyinde var. Satır satır ister eşlemesi yapılmadı.

## 4. Derinlik tablosu

Ölçütler: V = veri modeli, A = uçtan uca akış, K = kuralların store'da zorlanması ve testle kanıtı, E = ekran derinliği, B = diğer modüllerle bağ, R = referans ürünle karşılaştırma. Puanlar 0–5 arası.

| Modül | V | A | K | E | B | R | Ort. | Hedef | Fark | En kritik 3 eksik |
|---|---|---|---|---|---|---|---|---|---|---|
| İşler (↔ Plane/Jira) | 4 | 4 | 4 | 4 | 4 | 3 | 3,8 | 4 | 0,2 | F-1 kapı açığı; özel alan ve iş tipi yok; kayıtlı görünüm (saved view) ve `C` dışında klavye kısayolu yok |
| Sorular/Kararlar | 4 | 4 | 4 | 3 | 4 | 3 | 3,7 | 4 | 0,3 | Soru turu toplu cevaplama; kararın geri alınması (supersede dışında); son tarih ve SLA |
| Spec/İmza/Onay | 4 | 4 | 4 | 3 | 4 | 3 | 3,7 | 4 | 0,3 | F-2 kapı sıfırlama; F-4 ret ile değişiklik isteğinin ayrılması; sürümler arası fark görünümü |
| Belgeler/Editör (↔ Notion/BookStack) | 2 | 2 | 2 | 3 | 2 | 2 | 2,2 | 3 | 0,8 | `Doc` tipinde yalnız `parentId`, `isFolder`, `body` alanları var (sürüm, yazar ve geri bağlantı yok); silme, taşıma ve sürüm geçmişi eylemi yok; satır içi yorum yok |
| Diyagram/Mimari (↔ FigJam/Excalidraw) | 4 | 3 | 4 | 3 | 3 | 2 | 3,2 | 3 | 0 | Serbest çizim ve sürükleyerek kenar ekleme yok (Mermaid ile sınırlı); sürüm geçmişi listesi; yalnız flowchart destekleniyor |
| Sohbet (↔ Slack) | 2 | 2 | 3 | 3 | 3 | 1 | 2,3 | 3 | 0,7 | `ChatMessage` alanları yalnız `author`, `text`, `diagramId` (thread, düzenleme, tepki ve bahsetme yok); arama yok; ek dosya yok |
| Plan | 3 | 3 | 2 | 3 | 3 | 2 | 2,7 | 3 | 0,3 | Faz, döngü ve modül değişikliği için kural testi az; bağımlılık ve kritik yol yok; tarih çakışması uyarısı yok |
| Ajanlar | 2 | 2 | 3 | 2 | 2 | 1 | 2,0 | 3 | 1,0 | `Agent` alanları yalnız `status`, `paused`, `currentTask`, `minutes` (iş geçmişi, maliyet ve hata kaydı yok); ajan başına denetim süzgeci yok; görev atama akışı yok |
| Teslimler/Git | 3 | 2 | 2 | 2 | 3 | 1 | 2,2 | 3 | 0,8 | Eylem yok (PR açma, CI yeniden çalıştırma, sürüm yayınlama); CI durumu ile teslim durumu arasında kural yok; teslim için onay kapısı yok |
| Sizi bekleyenler/Bildirimler | 3 | 3 | 3 | 3 | 4 | 3 | 3,2 | 4 | 0,8 | F-3 görünürlük sızıntısı; bildirimde `visibility` alanı yok; erteleme (snooze) ve toplu okundu işaretleme (kapsamlı) yok |
| Projeler | 3 | 3 | 2 | 3 | 3 | 2 | 2,7 | 3 | 0,3 | Arşivleme ve kapatma yok; üye ve rol yok; proje silme kuralı yok |
| Müşteri görünümü | 2 | 2 | 3 | 2 | 2 | 2 | 2,2 | 4 | 1,8 | F-3; müşteri ayrı bir principal değil, yalnız bir anahtar; müşteri soru ve onay akışı yok |
| Denetim/Yetki | 3 | 3 | 4 | 3 | 3 | 2 | 3,0 | 4 | 1,0 | Yetki modeli iki rolle sınırlı (CEO ve ajan; müşteri ve rol yok); denetim kaydı dışa aktarılamıyor; ajan başına izin yok |

Yaklaşık genel ortalama: 2,9. Hedef: çekirdek modüller (İşler, Sorular/Kararlar, Spec, Bildirimler, Müşteri görünümü, Denetim) için 4, diğerleri için 3. Gerekçe: backend sözleşmesi çekirdek kurallar üzerinden yazılacak. Çevre modüllerde "kullanılabilir prototip" düzeyi yeterli.

Yükleniyor ve hata durumları: `Skeleton` bileşeni ile `RouteErrorBoundary` var. Mock veri eşzamanlı olduğu için yükleniyor ve ağ hatası durumları gerçekte denenmemiş. Bu durum tüm modüllerin E puanını sınırlıyor.

## 5. Sıralı iş listesi

1. F-1: imzasız spec kuralını hedef duruma bağlayın; `createIssue`, `moveIssue`, `updateIssue`, `bulkUpdate` ve `reviseSpec` (backlog) için test ekleyin. Büyüklük S. Modül: İşler, Spec.
2. F-2: revizyonda kapıları sıfırlayın ya da kapı sonucunu sürüme bağlayın; imzada sürüm eşleşmesini zorlayın. Büyüklük S. Modül: Spec.
3. F-3: bildirime `visibility` alanı ekleyin; bildirim panelini ve komut paletini `isVisible` üzerinden geçirin; test ekleyin. Büyüklük S. Modül: Bildirimler, Müşteri görünümü.
4. F-4: onay ekranında "Değişiklik iste" ile "Reddet" eylemlerini ayırın. Büyüklük S. Modül: Spec/Onay.
5. F-5 ve F-6: tüm oluşturma eylemlerinde `guard` ve doğrulama kullanın; imza onayının kenar durumlarını kapatın. Büyüklük S. Modül: Denetim/Yetki.
6. Müşteriyi principal olarak ekleyin (`{kind:'customer'}`); müşteriye özel okuma ve yazma kurallarını store'da zorlayın. Büyüklük M. Modül: Müşteri görünümü, Yetki.
7. Belge modeline sürüm geçmişi, yazar, silme, taşıma ve geri bağlantı ekleyin. Büyüklük M. Modül: Belgeler.
8. Sohbete thread, mesaj düzenleme ve silme (denetim kaydıyla) ve @bahsetme ekleyin; bahsetme bildirim üretsin. Büyüklük M. Modül: Sohbet.
9. Teslim eylemleri ekleyin: sürüm yayınlama onay kapısından geçsin ve CI başarılı değilse reddedilsin; PR ve CI durum geçişleri mock eylem olsun. Büyüklük M. Modül: Teslimler/Git.
10. Ajan iş geçmişi ve maliyet alanları ekleyin; Ajanlar ekranında denetim kaydını ajana göre süzün; görev atama eylemi ekleyin. Büyüklük M. Modül: Ajanlar.
11. Mock katmanına gecikme ve hata enjeksiyonu ekleyin; her listede yükleniyor ve hata durumunu test edin. Büyüklük M. Modül: Tümü.
12. Spec sürümleri arası fark görünümü ekleyin; imzalı gövde ile karşılaştırın. Büyüklük M. Modül: Spec.
13. ADR akışı ekleyin (öner, kabul et, yerini al); kararlarla bağlayın. Büyüklük M. Modül: Sorular/Kararlar.
14. Proje arşivleme ve kapatma ekleyin; üye ve rol listesi ekleyin. Büyüklük S. Modül: Projeler.
15. Tam metin arama ekleyin (belge, sohbet ve iş gövdesi); komut paletiyle birleştirin. Büyüklük L. Modül: Arama ve tümü.
