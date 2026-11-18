# TabTab ön yüz prototipi: çalışma sözleşmesi

Durum: CEO kararı 2026-11-18. Ekranlar React ile, mock veriyle tasarlanır; backend sonra bağlanır.
Kaynaklar: `docs/musteri-isterleri.md` (F-numaraları), `docs/tasarim/bilesenler.html` (bileşen ve davranış referansı), `docs/tasarim/tabtab.css` (token'lar), `docs/tasarim/kurumsal-kimlik.html` (ad, logo, renk dili).

## Yığın

- Vite + React 18 + TypeScript (strict), `react-router-dom` 6.
- Stil: düz CSS. Token'lar `src/styles/tokens.css` (= `docs/tasarim/tabtab.css` kopyası). CSS modülleri ya da sayfa başına `.css`; Tailwind ve UI kütüphanesi yok.
- İkon: `lucide-react` (1.75 çizgi, tasarım diliyle uyumlu). Logo özel SVG.
- Durum: `zustand` (mock store). Sunucu yok.
- Diyagram/canvas: `@xyflow/react`. Editör: `@tiptap/react` + `@tiptap/starter-kit` (+ mention, placeholder).
- Test: `vitest` + `@testing-library/react` (yalnız kritik etkileşimler: soru cevaplama, imza, filtre).
- Yeni bağımlılık eklemek yasak; gerekiyorsa rapora yaz.

## Klasör yapısı ve sahiplik

```
src/
  app/            Router, AppShell (Topbar, Sidebar, StatusBar), providers      → TEMEL
  styles/         tokens.css, base.css                                           → TEMEL
  ui/             Ortak bileşenler (aşağıda)                                     → TEMEL
  mocks/          Tipler + mock veri + zustand store                             → TEMEL
  features/
    dashboard/    Sizi bekleyenler (global), Proje Özeti, Projeler listesi, Amaç, Riskler      → A
    questions/    Sorular liste + detay (cevap paneli), Kararlar/ADR, Müşteri İsterleri       → B
    specs/        Spec'ler liste + detay (imza), Onaylar, Belgeler (editör), Raporlar         → C
    work/         Plan (pano, liste, gantt), görev çekmecesi, Ajanlar (masa + aşama), Teslimler → D
    chat/         Sohbet, Mimari (diyagram + canvas)                                         → E
```

Kural: ekran ajanı yalnız kendi `features/<x>/` klasörüne yazar. `ui/`, `mocks/`, `app/` değişikliği gerekirse yapmaz, raporuna "TEMEL'e istek" olarak yazar. Router ve menü kayıtları TEMEL'de baştan yapılır (her sayfa için yer tutucu bileşen `features/<x>/` içinde).

## Ortak bileşenler (`src/ui/`, TEMEL kurar)

Button (primary, subtle, warn=İmzala, danger, sm, icon, loading), Lozenge, CountBadge, Avatar (ajan rolü renkli), Card, Tabs, Menu/Dropdown, Popover, Tooltip, Modal (sm/md, danger type-to-confirm), Drawer, Flag + `useFlags()` (kanal: soru/onay/bildirim/basari/hata; acil; yığın 3; gruplama), Input, Textarea, Select, Checkbox, Radio, Toggle, Segmented, TagInput, DatePicker (native), FilterBar (arama + çoklu seçim popover + tarih + gelişmiş koşul + kayıtlı görünüm + uygulanan çipler), DataTable (sıralama, sayfalama, satır seçimi, yeni satır vurgusu, boş durum, iskelet), EmptyState, Skeleton, PageHeader (iz çubuğu + başlık + eylemler), DetailLayout (anlatım gövdesi + sağda sabit eylem paneli + altta bağlantılar ve yorumlar), CommandPalette (⌘K), NotificationCenter (çekmece), CustomerViewToggle.

Davranış ve görünüş `docs/tasarim/bilesenler.html` ile birebir. Hareket süreleri yalnız token'dan (`--d-fast`, `--d`, `--d-wide`, `--d-emph`); hareket seviyesi Tam/Azaltılmış/Kapalı ayarı çalışır.

## Mock veri modeli (`src/mocks/`)

Türler (`types.ts`): Project, Phase, WorkPackage, Task, Question (seçenekler, öneri, cevap, yorum), Decision/ADR (seçenekler, ölçütler, gerekçe), Spec (sürüm, kapılar, bulgular, imza), Approval (tür: imza/push/deploy/silme), Requirement (müşteri isteri), Risk, Delivery, Report, Doc, Agent (rol, renk, durum, şu anki iş), ChatMessage, Notification, Goal. Her kayıtta ortak taban: `id`, `key` (S-14, SRI-51), `title`, `status`, `phaseId`, `projectId`, `visibility: 'customer'|'internal'`, `links` (neden zinciri: from/to id listesi), `createdAt`, `updatedAt`.

Veri: 4 proje (SR.IMS, InstaAnalytic, TwitterAnalytic, TabTab), proje başına 2-3 faz, gerçekçi Türkçe içerik, en az 12 soru, 6 karar, 4 spec, 25 görev, 8 ajan, 30 bildirim, 40 sohbet mesajı. Store eylemleri: cevapla, imzala, onayla/reddet, görev durum değiştir, mesaj gönder, bildirim okundu; her eylem bildirim üretir ve sayaçları günceller.

## Ekran kuralları

- Her liste: FilterBar + DataTable (sayfalama, süzgeç, sıralama, boş/yükleniyor durumu).
- Her detay: DetailLayout; eylem paneli türe özel (bkz. isterler §2.1 "Detay sayfaları").
- Müşteri görünümü açıkken yalnız `visibility: 'customer'` kayıtlar ve müşteri planı görünür.
- Açık ve koyu tema, 375 px'e kadar dar ekran, klavye ile kullanım.
- Metinler Türkçe; teknik terimler İngilizce kalabilir.

## Bitti tanımı (her ajan)

`npm run build` ve `npm run lint` hatasız; `npm test` geçer; kendi ekranları için kısa rapor: hangi F-numaraları karşılandı, hangileri eksik, TEMEL'e istekler.

---

# v2 (CEO geri bildirimi, 2026-11-18)

Geri bildirim: (1) Plane'deki gibi iş yönetimi eksik, (2) her projenin altında Özet/Amaç/… tekrar edince menü yığılıyor, (4) tasarım birden çok projeyi aynı anda desteklemeli, (5) genel alanlarda proje filtresi, sayfalarda sıralama (özellikle tarih), (6) bazı alanlar fazla köşeli. Karar: İşler modülü şimdi yapılır.

## Bilgi mimarisi v2: modüller global, proje bir filtre

Sol menü artık proje başına tekrar etmez. Modüller tektir; hangi projelerin gösterileceğini **kapsam** belirler.

```
Sol menü
  [Kapsam: Tüm projeler ▾]        ← çoklu seçim (SR.IMS, InstaAnalytic…); URL ?p=sr,ia
  Sizi bekleyenler   /             (Sorular · Onaylar · Beklenenler · Bildirimler)
  ÇALIŞMA
    İşler            /isler        ← YENİ: Plane benzeri iş yönetimi
    Plan             /plan         yol haritası: fazlar, cycle, gantt, müşteri/teknik plan
    Ajanlar          /ajanlar
    Sohbet           /sohbet
  BİLGİ
    Sorular          /sorular
    Kararlar         /kararlar
    Spec'ler         /specler
    Belgeler         /belgeler
    Mimari           /mimari
    Raporlar         /raporlar
  MÜŞTERİ
    İsterler         /isterler
    Teslimler        /teslimler
    Riskler          /riskler
  (alt) Projeler     /projeler     tek bağlantı; /projeler/:projectId = proje sayfası (sekmeler: Özet, Amaç, Ayarlar)
  (alt) Müşteri görünümü · Ayarlar
```

- Detay rotaları: `/isler/:id`, `/sorular/:id`, `/kararlar/:id`, `/specler/:id`, `/belgeler/:id`. Eski `/p/:projectId/<x>[/:id]` rotaları `/<x>[/:id]?p=<projectId>` adresine yönlenir.
- Kapsam global durumdur (store + URL `?p=`). Boş = tüm projeler. Topbar'daki proje değiştirici kaldırılır; kapsam seçici sol menünün başındadır (dar ekranda topbar'da ikon).
- Her liste: kapsam birden fazla projeyse **Proje** sütunu + proje rozeti (renkli kare + kısa kod) görünür; tek projeyse gizlenir. FilterBar'da ayrıca **Proje** çoklu seçimi vardır (kapsam içinde daraltır).
- Proje rengi ve kısa kodu (SR, IA, TW, TT) her yerde aynı: avatar kare, satır rozeti, kanban kartı, sohbet kanalı.

## Proje bilgi kartları, logo ve sol menü (v2.1)

- Proje: logo (PNG/SVG/JPG ≤512 KB, kare kırpılır, dataURL; localStorage'da kalıcı), müşteri, kısa açıklama, durum (Aktif/Beklemede/Tamamlandı/Arşiv), başlangıç/hedef bitiş, depo, sorumlu ajanlar, etiketler, bağlantılar. Projeler sayfasında zengin bilgi kartı (logo, ad+kod, müşteri, 2 satır açıklama, durum, faz ilerlemesi, açık iş/soru/imza/risk sayaçları, son güncelleme, ajan avatarları); proje sayfası Özet'inin başında "Proje bilgileri" kartı + Düzenle. "Yeni proje" Oluştur menüsü, ⌘K ve Projeler sayfasından açılır.
- `ProjectBadge` logo varsa logoyu, yoksa renkli kod karesini çizer; her yerde aynı.
- Sol menü sadeleşti: kapsam seçici üstte, "Sizi bekleyenler" kartı, sabit başlıklı Çalışma/Bilgi/Müşteri grupları (girinti ve ok yok), seçili öğe yalnız zemin, nötr sayaçlar, altta tek "Projeler" bağlantısı.

## Sıralama standardı

- DataTable başlıkları tıklanınca sıralanır (↑/↓ göstergesi, `aria-sort`).
- Her listede FilterBar'ın sağında **Sırala** menüsü: Güncellenme, Oluşturma, Bitiş tarihi, Öncelik, Ad; yön ↑/↓. Varsayılan: **Güncellenme ↓** (en yeni üstte). Sıralama URL'de (`?s=updated:desc`).
- Tarih sütunları göreli ("2 saat önce") gösterir, üzerine gelince tam tarih.

## Köşeler (6)

Radius token'ları yumuşatılır: `--r-sm:4px; --r:6px; --r-lg:10px; --r-xl:14px; --r-full:999px`. Düğme, girdi, menü öğesi `--r`; kart, popover, flag, çekmece içi panel `--r-lg`; modal `--r-xl`; çip, sayaç, avatar `--r-full`; lozenge `--r-sm`. Proje rozeti kare ama `--r-sm`. Keskin 0–3 px köşe kalmaz.

## İşler modülü (Plane eşdeğeri) — `src/features/issues/`

Model (`Issue`, mevcut `Task`'ın yerini alır; `Task` tip takma adı geçiş için kalır):
- `key` (SRI-51), `title`, `description` (markdown), `state` (proje iş akışı; durum grupları: Backlog · Başlanmadı · Başladı · Tamamlandı · İptal), `priority` (Acil, Yüksek, Orta, Düşük, Yok), `assignees` (ajan/CEO), `labels`, `cycleId`, `moduleId` (= faz), `estimate`, `startDate`, `dueDate`, `parentId` + alt işler, `relations` (engelliyor / engellenen / ilgili / kopya), `links` (spec, soru, karar, teslim), `attachments`, `comments`, `activity` (kim neyi ne zaman değiştirdi), `visibility`, `paused`.
- Proje başına durum akışı: Backlog, Spec/imza bekliyor, Yapılacak, Devam ediyor, İncelemede, Tamam, İptal.
- Cycle (haftalık dilim) ve Modül (faz) kayıtları.

Ekranlar:
- `/isler`: üst sekmeler **İşler · Cycle'lar · Modüller · Görünümler**. Görünüm düzenleri: **Liste** (duruma göre gruplu, satır içi özellik düzenleme), **Pano** (kanban; gruplama: durum / öncelik / atanan / etiket / proje; sürükle-bırak), **Tablo** (spreadsheet), **Takvim**, **Zaman çizelgesi**. "Görünüm" menüsü: gruplama, alt gruplama, sıralama, alt işleri göster, görünen özellikler.
- Filtre: kapsam + durum, öncelik, atanan, etiket, cycle, modül, tarih; kayıtlı görünümler.
- İş oluştur modalı (Plane gibi): proje, başlık, açıklama, özellik çipleri (durum, öncelik, atanan, etiket, tarih, cycle, modül, üst iş), "Bir tane daha oluştur" anahtarı; kısayol `C`.
- Peek: listeden tıklayınca sağ çekmecede önizleme; tam sayfa `/isler/:id`: başlık, açıklama editörü, alt işler, ilişkiler, bağlantılar, etkinlik + yorumlar; sağ panel özellikler.
- Toplu işlem (çoklu seçim: durum, öncelik, atanan, etiket, sil yerine arşivle).
- Cycle sayfası: aktif / yaklaşan / tamamlanan, ilerleme, burndown (basit SVG). Modül sayfası: ilerleme, sahip, tarih aralığı.

Plan sayfası artık kanban içermez; yol haritası, fazlar, gantt ve müşteri/teknik plan odaklıdır; görevler İşler'e bağlanır.

## v2 sahiplik

| Klasör | Sahip |
|---|---|
| `app/`, `ui/`, `mocks/`, `styles/` | TEMEL v2 (önce, tek başına) |
| `features/issues/` | I (yeni) |
| `features/dashboard/` (Sizi bekleyenler, Projeler, proje sayfası Özet/Amaç, Riskler, Bildirimler, Ayarlar) | A |
| `features/questions/` (Sorular, Kararlar, İsterler) | B |
| `features/specs/` (Spec'ler, Onaylar, Belgeler, Raporlar) | C |
| `features/work/` (Plan yol haritası, Ajanlar, Teslimler) | D |
| `features/chat/` (Sohbet, Mimari) | E |
