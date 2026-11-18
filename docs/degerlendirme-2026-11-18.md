# TabTab prototip değerlendirmesi (2026-11-18)

Değerlendirici: bağımsız inceleme, yalnız kod okuma. Kaynaklar: `docs/musteri-isterleri.md` (v0.11), `docs/PROTOTIP.md` (v2, v2.1), `src/mocks/*`, `src/features/*`. Testler: `npx vitest run` ile 19 dosya, 250 test geçti (2026-11-18). Dev sunucusunda tıklayarak deneme yapılmadı; ekranla ilgili iddialar kod okumasına dayanır.

## 1. Kısa hüküm: kısmen karşılıyor

Gerekçe:
1. Ekran ve gezinme düzeyinde istenen modüllerin neredeyse hepsi var: global kapsam, Sizi bekleyenler, Plane benzeri İşler, Sorular, Kararlar ve ADR, Spec'ler, Onaylar, Ajanlar, Sohbet, Mimari (diyagram), Müşteri görünümü. Görsel iskelet CEO'nun tarif ettiği resme uyuyor.
2. Kurallar ise çoğunlukla ekranda (düğmenin `disabled` olması) uygulanıyor, store eylemlerinde uygulanmıyor. `signSpec`, `moveIssue` ve `decideApproval` her durumda çağrılabiliyor. Backend ve MCP bu eylemlerin karşılığı olacağı için bu, en önemli mantık açığı.
3. Soru, karar, spec, iş ve teslim zinciri ancak tohum verideki `links` alanlarıyla bağlı. Akış sırasında kurulmuyor: cevap spec maddesine işlenmiyor, karar spec'e bağlanmıyor, mesajdan açılan iş spec'e bağlanmıyor.
4. "Sürüm değişince imza düşer" kuralı modelde yok. Spec'in sürümünü artıran ya da gövdesini değiştiren bir store eylemi yok, imza da hash taşımıyor.
5. Diyagram, sohbetteki ajan cevapları, diyagram istekleri ve öneri katmanı ana store'un dışında, özellik içi yerel durumda ya da sabit verilerde yaşıyor. Bu yüzden "iki yönlü diyagram" ve "ajan sohbeti" gösteri düzeyinde kalıyor; ajanın okuyup yazacağı bir veri şekli henüz yok.

## 2. İster karşılama tablosu

| İster grubu | Durum | Kanıt (dosya:satır) | Eksik |
|---|---|---|---|
| §2.1 Detay sayfası iskeleti (gövde, eylem alanı, bağlantılar, yorum) | Kısmi | `src/features/specs/SpecDetailPage.tsx:69-150` (yan panel, Nereden geldi / Neyi doğurdu) | Kilitleme ve "kim, ne zaman, hangi sürüm" bilgisi yalnız spec'te var. Soru ve onayda sürüm geçmişi yok. Rapor için "bundan soru/iş aç" eylemi doğrulanmadı. |
| F-11..F-15 Sorular | Kısmi | `src/mocks/types.ts:222-236`, `src/mocks/store.ts:397-411` | `Geri çekildi` durumu yok (`types.ts:223`). F-14 (ajan son okumadan beri yeni cevapları okur) için bir okuma imleci yok. |
| F-100 Şık + ek yorum + "Hiçbiri" | Tam (model) | `types.ts:213-220` (`optionId:null`, `custom`, `comment`) | `optionId:null` iken `custom` metni boş da olabilir; store bunu denetlemiyor (`store.ts:397`). |
| F-13 Cevap → karar | Kısmi | `store.ts:512-555` | Karar doğrudan `accepted` açılıyor, `criteria: []` ve `scores: {}` boş geliyor (`store.ts:534-536`). Böylece F-44'teki "neye göre" ölçütü bu yoldan hiç dolmuyor. |
| F-16, F-17 Beklenenler | Kısmi | `types.ts:345-355`, `store.ts:216` | Üst çubukta beklenenler rozeti yok. `Counts` yalnız soru, onay ve bildirim sayıyor (`selectors.ts:11-16`). |
| F-18..F-21 İmza ve onay | Kısmi | `store.ts:413-435`, `SpecDetailPage.tsx:63,128` | Store düzeyinde ön koşul yok. Hash yok (`types.ts:271-276`). Sürüm değişince imzanın düşmesi yok. Gerekçesiz ret mümkün (`WaitingPage.tsx:86`). |
| F-22, F-118 Üç ayrı kanal | Kısmi | `selectors.ts:11-16`, `types.ts:408` | Kanallar ayrı, ama sayaçlar kapsam ve müşteri görünümü süzgecinden geçmiyor. Beklenenler sayısı yok. |
| F-23, F-94 Tek resim / Sizi bekleyenler | Kısmi | `src/features/dashboard/WaitingPage.tsx`, `dashboard/mocks.ts:36-58` | Kısayol eylemleri var. Ajan etkinliği ve risk özeti derinliği doğrulanmadı. |
| F-95, F-96 Plan ağacı ve neden zinciri | Kısmi | `types.ts:6-11` (`Links`), `src/features/questions/hooks.ts:58-81` | Zincir yalnız tohum `links` verisinden okunuyor. Yeni kayıtlarda boş kalıyor (aşağıda 3.3). |
| F-40, F-41, F-97 Müşteri / teknik plan, müşteri görünümü | Kısmi | `scope.ts:113-125`, `ChatPage.tsx:215`, `SpecDetailPage.tsx:47` | Süzgeç kayıt düzeyinde. Sayaçlar, bildirimler ve ajanlar sızıyor (3.5). Dışa aktarma (F-43) yok. |
| F-44..F-46 ADR | Kısmi | `types.ts:244-258`, `store.ts:557-600` | Ölçüt tablosu modelde var. Yerini alma eski kaydın seçeneklerini ve ölçütlerini kopyalıyor; karar ADR'ye ve spec'e bağlanmıyor. |
| F-90..F-92 İşler (Plane benzeri) | Tam (ekran), Kısmi (kural) | `src/features/issues/*`, `store.ts:690-800` | F-91'deki "imzalanınca Yapılacak" var, ama tersi yok: imzasız işi elle `doing` yapmak serbest. Takvim ve gantt görünümleri doğrulanmadı. F-93 (Plane'den içe aktarma) yok. |
| F-99, F-101 Soru → spec | Kısmi | `types.ts:278-288` | Spec'in soruya ya da cevaba madde düzeyinde bağı yok. Spec oluşturan ya da sürümünü artıran eylem yok. |
| F-33..F-39 Sohbet | Kısmi | `store.ts:481-486`, `src/features/chat/mocks.ts:1-40` | Ajan mesajları ve genel kanal yerel store'da (`useChatLocal`); yenilemede ve sıfırlamada kayboluyor. Mesajda ajan rolü ve ek dosya (F-38) doğrulanmadı. |
| F-47..F-54 Diyagram | Kısmi | `src/features/chat/diagrams.ts:1-40`, `ArchitecturePage.tsx:90-140`, `specs/extensions.ts:37` | Mermaid çizilmiyor ("parse edilmez"). Doküman içindeki diyagram bloğu yalnız yer tutucu. Diyagramlar ana store'da değil. İğneli soru gösteriliyor, ama iğneden yeni soru açılması doğrulanmadı. |
| F-102..F-107 Ajan masası, otomatik alım, kilit, aşama panosu | Kısmi | `src/features/work/AgentsPage.tsx:204-252`, `store.ts:218-222` | Otomatik alım yalnız bir ayar anahtarı. Kilit, atanmış ve süren işlerden türetilen bir liste; gerçek bir kilit alanı yok. Lane kapı kuralları (F-105) veri olarak yok. |
| F-111, F-112, F-32 Politika ve denetim | Yok | `grep audit` sonuç vermedi | Denetim günlüğü ve onay politikası kaydı yok. `IssueActivity` yalnız işlerde var. |
| F-115..F-117 Git | Yok | `types.ts` içinde yalnız `Project.repo`; `ProjectInfo.tsx:74` | Commit, PR, CI ve `[KOD-12]` bağı yok. Ürünün kendi reposu ile yönetilen projeler ayrımı modelde ifade edilmiyor. |
| F-29..F-31, F-84 MCP / API | Yok (beklenen) | backend yok | Ajan kimliği, token kapsamı ve okuma imleci için modelde alan yok. |
| F-122 Amaç | Kısmi | `types.ts:307-322` (`goalId`), `dashboard/GoalPage.tsx` | Hedefe bağlanmayan isterin işaretlenmesi doğrulanmadı. |
| v2 kapsam, proje filtresi, sıralama | Tam | `scope.ts:8-60`, PROTOTIP v2 | Kapsam sayaçlara uygulanmıyor. |

## 3. Mantık hataları ve tutarsızlıklar

### 3.1 Yüksek: İmza ön koşulu yalnız ekranda
- Senaryo: `signSpec` taslak, değişiklik istenmiş ya da reddedilmiş bir spec için de, açık bulgular ve geçmemiş kapılar varken de çalışıyor. Ekran düğmeyi kapatıyor (`SpecDetailPage.tsx:63,128`), ama MCP ya da başka bir çağıran bu engele takılmaz.
- Kanıt: `store.ts:413-415` yalnız `status === 'signed'` durumunu denetliyor.
- Öneri: Spec ancak `awaiting_signature` durumundaysa, tüm kapılar `passed` ya da `na` ise ve açık yüksek önemli bulgu yoksa imzalanabilsin; kuralı store'a koyun. Aynı kural ileride sunucu tarafına taşınır.

### 3.2 Yüksek: İmzasız spec'e bağlı iş başlayabiliyor
- Senaryo: `blocked` (Spec/imza bekliyor) durumundaki bir iş, panoda sürüklenerek ya da `moveIssue`, `updateIssue({status})` veya `bulkUpdate` ile doğrudan `doing` ya da `done` yapılabiliyor. Engel kalkmış sayılıyor ve ilgili beklenenler de kapanıyor.
- Kanıt: `store.ts:755-766` hiçbir koşul aramıyor ve `t.status === 'blocked'` durumunda `closeExpectations` çağırıyor.
- Öneri: `specRef` ya da `links.from` alanında imzasız bir spec varsa `blocked` durumundan çıkışı engelleyin. Spec'i ancak CEO, gerekçe yazarak aşabilsin.

### 3.3 Yüksek: Sürüm değişince imza düşmüyor
- Senaryo: F-18'e göre imza belirli bir sürüme bağlı olmalı. Oysa modelde spec gövdesini ya da sürümünü değiştiren bir eylem yok (`StoreActions` içinde `updateSpec` yok, `store.ts:147-226`). "İmzadan sonra değişen paragraf" bilgisi yalnız ekrana ait yerel bir anlık görüntüden hesaplanıyor (`specs/actions.ts:16`, `SpecDetailPage.tsx:62`). İmza kaydında hash yok (`types.ts:271-276`), F-20 karşılanmıyor.
- Öneri: `reviseSpec(id, body, summary)` eylemi ekleyin: sürümü artırsın, `signature` alanını `null` yapsın, durumu `review` ya da `awaiting_signature`'a döndürsün, bağlı işleri yeniden `blocked` yapsın. `SpecSignature` kaydına `bodyHash` ekleyin.

### 3.4 Yüksek: Rol ve kimlik yok; "ajan imzalayamaz" kuralı garanti değil
- Senaryo: Eylemler `actor` parametresini serbest metin olarak alıyor (`store.ts:166-177`, varsayılan `'ceo'`). İmza ve karar eylemlerinde aktör hiç yok; kayda her zaman `by:'ceo'` yazılıyor (`store.ts:423`). Bir ajan aynı eylemi çağırırsa kayıt yine CEO imzası gibi görünür.
- Öneri: Her eyleme bir `Principal` (`ceo` ya da `agent:<id>`, kapsam bilgisiyle) geçirin. `signSpec`, `decideApproval`, `acceptDecision` ve `convertQuestionToDecision` ajan kimliğini reddetsin. Prototipte bu kuralı bir testle kanıtlayın.

### 3.5 Orta: Müşteri görünümü sızıntıları
- Sayaçlar: `useCounts` kapsam ve müşteri görünümü süzgecini uygulamıyor (`selectors.ts:11-16`). Topbar ve Sidebar rozetleri iç soru ve onay sayısını gösteriyor (`Topbar.tsx:26`). Doğrulanmadı: rozetlerin müşteri görünümünde gizlenip gizlenmediği.
- Süzgeç: `useScopedRecords` içinde kümedeki tek bir kaydın bile `visibility` alanı yoksa süzgeç tamamen atlanıyor (`scope.ts:121-122`). Bugünkü türlerde tetiklenmiyor olabilir, ama kırılgan.
- Doğrudan adres: `QuestionDetailPage` ve `DecisionDetailPage` içinde müşteri görünümü denetimi doğrulanmadı. `SpecDetailPage.tsx:47` ve `IssueDetailPage.tsx:53` bu denetimi yapıyor.
- Öneri: Görünürlüğü tek bir seçicide toplayın; varsayılan sonuç "gösterme" olsun. Sayaçlar da aynı seçiciden geçsin.

### 3.6 Orta: Spec reddi onay kaydını açık bırakıyor
- Senaryo: Onaylar sayfasında imza onayı reddedilince `rejectSpec` çağrılıyor (`ApprovalsPage.tsx:149`), ama `rejectSpec` bağlı `Approval` kaydını kapatmıyor (`store.ts:448-457`). Onay kuyrukta `pending` olarak kalıyor ve sayaç düşmüyor. `signSpec` ise aynı kaydı kapatıyor (`store.ts:424`), yani iki eylem birbiriyle tutarsız.
- Öneri: `rejectSpec` ve `requestSpecChange`, `specId` üzerinden bağlı onayı `rejected` yapsın ya da geri çeksin.

### 3.7 Orta: Gerekçesiz ret
- Senaryo: F-21 reddin gerekçeli olmasını istiyor. `WaitingPage.tsx:86` notsuz `decideApproval(a.id,'rejected')` çağırıyor; store notun boş olmasına izin veriyor (`store.ts:459`).
- Öneri: Store `rejected` için boş notu reddetsin.

### 3.8 Orta: Neden zinciri akışta kurulmuyor
- `convertQuestionToDecision` yalnız soruyla kararı birbirine bağlıyor (`store.ts:539,548`).
- `createTask` ve `createIssue` `specRef:null` ve `workPackageId:null` ile açılıyor (`store.ts:722-723`).
- `supersedeDecision` yeni kararın `to` alanına eskinin bağlarını taşımıyor.
- Sonuç: CEO'nun "neyi neden yaptık" sorusu yalnız tohum verisinde cevaplanıyor.
- Öneri: Bağ kurmayı eylemlere yerleştirin: karar → spec maddesi, spec → iş (iş oluşturma modalında spec seçimi), iş → teslim.

### 3.9 Orta: Cevaptan açılan karar ölçütsüz ve doğrudan kabul
- Senaryo: F-44 ölçütleri zorunlu tutuyor. Soru cevabından açılan karar `criteria: []` ile `accepted` durumunda doğuyor (`store.ts:521-538`).
- Öneri: Karar `proposed` açılsın, ölçütler sorudaki şıkların artı ve eksilerinden önerilsin, CEO kabul etsin. Ya da türü `karar` (ADR değil) olarak tutun ve bu ayrımı ekranda belirgin gösterin.

### 3.10 Orta: İmza flag sayısı ile store davranışı uyuşmuyor
- Senaryo: `signSpecFlow` "N iş Yapılacak'a geçti" mesajında bitmemiş tüm bağlı işleri sayıyor (`specs/actions.ts:13`). Store ise yalnız `blocked` olanları geçiriyor (`store.ts:420`). `doing` durumundaki bir iş de sayıya giriyor, mesaj yanlış oluyor.
- Öneri: Sayıyı store eyleminin dönüş değerinden alın.

### 3.11 Düşük: Bildirim adresleri eski rotada
- Kanıt: `to: /p/${...}/specler/...` (`store.ts:405,429,444`). v2'de yönlendirme var, yani çalışıyor, ama yeni rotaya (`/specler/:id?p=`) geçilmeli.

### 3.12 Düşük: Soru türleri ve durumları dar
- `Question.status` yalnız `open`, `answered` ve `decided` değerlerini alıyor. `Geri çekildi` yok.
- Soru türü alanı yok: F-61'deki çoklu seçim, sıralama, sayı ve "diyagramda göster" türleri modellenmemiş.
- `roundId` var, ama turun ilerlemesi ve "kaldığı yerden devam" (F-62) doğrulanmadı.

## 4. Ayrıntı yetersizlikleri

- **Diyagram (CEO önceliği):** Mermaid çizilmiyor. Graflar sabit kodda (`chat/diagrams.ts`). Doküman içindeki blok yer tutucu (`specs/extensions.ts:37`). Canvas ile wiki arasında aynı nesne ilişkisi yok. Öneri katmanı ve CEO notları yerel durumda; ajanın okuyacağı bir "değişiklik isteği" kaydı yok. İkinci tur tasarımın en sığ kaldığı yer burası.
- **Sohbet:** Ajan cevapları bir simülasyon ve yerel store'da (`chat/mocks.ts:28`). Ajanın CEO'yu beklemesi (F-34) ve okunmamış ile okunmuş ayrımının ajan tarafındaki karşılığı yok. Mesajdan soru, iş ya da belge açılabiliyor; ama karar ve onay isteği (F-35) doğrulanmadı.
- **Soru → spec:** Ajanın cevabı spec taslağına işleyip "cevabınla şunu değiştirdim + fark" göstermesi (F-63, F-99) yok. Spec'in bir yaratılış akışı da yok.
- **Ajan masası:** Harcama, takılma nedeni ve lane bilgisi var gibi görünüyor, ama otomatik alım yalnız bir anahtar. Aşama panosu (ister → teslim, F-104) iş paketleri için var mı, doğrulanmadı. Atlanan zorunlu kapının işaretlenmesi yok.
- **Git:** Yalnız `repo` metin alanı var. Ürünün kendi reposu ile yönetilen proje ayrımı ekranda ve modelde görünmüyor.
- **Müşteri görünümü:** Müşteri planı ile teknik planın ayrı belgeler olarak bağlanması (F-40) ve dışa aktarma (F-43) yok. Müşteri dilinde özet (F-77) doğrulanmadı.
- **Denetim:** İşlerdeki `activity` dışında hiçbir kayıtta "kim, ne zaman, ne değiştirdi" izi yok. Spec yorumları, kararlar ve onaylar yalnız son durumu tutuyor.
- **Tek merkezden dağıtım, veri yerel:** Prototipte bunu sınayan bir şey yok (beklenen).

## 5. Backend ve MCP'ye geçiş riskleri

1. **Kurallar istemcide:** 3.1, 3.2 ve 3.7'deki koşullar ekran bileşenlerinde. Sunucuya taşınırken kaybolma riski yüksek. Önce store eylemlerine, sonra aynı testlerle API katmanına taşıyın.
2. **Kimlik modeli yok:** `author`, `actor` ve `by` alanları serbest metin ya da sabit `'ceo'`. MCP token kapsamı (F-30) için `Principal`, proje kapsamı ve eylem izinleri tasarlanmalı.
3. **Bölünmüş durum:** `useChatLocal`, `useSpecsLocal` ve sabit diyagram verisi ana store'un dışında. Bunlar sunucu kaynağına dönüşmezse MCP bunları göremez.
4. **Silme:** `deleteCycle` ve `deleteModule` gerçek silme yapıyor (`store.ts:182,185`). F-29 "silme hariç" diyor; arşivleme tercih edilmeli.
5. **Kimlik üretimi:** Anahtarlar `max+1` ile üretiliyor (`store.ts:519,575,708`). Eşzamanlı ajan yazmalarında çakışır; sunucuda sıra ya da kilit gerekir. Karar kimliği `adr-n` olarak tüm projeler arasında ortak; F-11'deki "proje içinde benzersiz" kuralıyla çelişiyor.
6. **Olay ve okuma imleci:** F-14, F-34 ve F-84 için "son okumadan beri" sorgusu ve olay akışı gerekir. Modelde `updatedAt` dışında bir dayanak yok.
7. **Bağların şekli:** `links.from/to` tip bilgisi olmayan id dizileri. MCP'nin neden zincirini tek çağrıda dönebilmesi için tipli kenarlar (`{type, id, rel}`) daha güvenli.
8. **Görünürlük:** Varsayılan iç olmalı ve süzgeç sunucuda uygulanmalı. İstemcideki atlama yolu (`scope.ts:122`) sunucuya kopyalanmamalı.

## 6. Öncelikli düzeltme listesi

1. `signSpec` store ön koşulları: durum, kapılar, açık bulgu (3.1).
2. İmzasız spec'e bağlı işin `blocked` durumundan çıkışını engelleyin (3.2).
3. `reviseSpec` ekleyin: sürüm artışı, imzanın düşmesi, bağlı işlerin yeniden engellenmesi; imzaya `bodyHash` (3.3).
4. `Principal` ve aktör modeli; ajan imza, onay ve karar eylemlerini yapamasın, testle kanıtlansın (3.4).
5. `rejectSpec` ve `requestSpecChange` bağlı onayı kapatsın; ret gerekçesi zorunlu olsun (3.6, 3.7).
6. Tek görünürlük seçicisi: sayaçlar ve detay sayfaları müşteri görünümüne uysun; varsayılan "gösterme" olsun (3.5).
7. Neden zinciri eylemlerde kurulsun: karar → spec, spec → iş, iş → teslim (3.8).
8. Diyagramı ana store'a taşıyın: düğüm/kenar JSON, iğneli soru oluşturma, CEO değişiklik isteği kaydı, öneri kabul/ret eylemleri (§4).
9. Sohbetteki ajan mesajlarını ve genel kanalı ana store'a taşıyın; okuma imleci ekleyin (§4, §5.3).
10. Beklenenler rozeti ve kapsam süzgeçli sayaçlar (F-22).
11. Genel denetim kaydı: tüm CEO ve ajan eylemleri için salt eklemeli bir olay listesi (F-32, F-112).
12. Git bağlantısı için en az model taslağı: proje başına repo listesi, commit ve PR referansları, CI durumu; ürün reposu ile yönetilen proje ayrımı (F-115).
