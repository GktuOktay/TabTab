# UI kod denetimi: çıplak form elemanları (2026-11-28)

Kapsam: `apps/web/src` (packages/ içinde UI yok). Yalnız okuma; kod değişmedi.

## (a) Bileşen envanteri ve eksikler

Stil yaklaşımı: Tailwind/CSS modules yok. Düz CSS + token: `styles/tokens.css` (renk, `--r`, `--d-fast`, `.btn`, `.field`, `.input`), `ui/ui.css`, `ui/timefield.css`. Satır içi `style={{}}` kullanımı yok; yerine `u-*` yardımcı sınıfları var (`styles/utilities.css`). Tek giriş `src/ui/index.ts`, canlı örnek `/_kit`.

Mevcut (`ui/Form.tsx`, `ui/*.tsx`): `Field`, `Input` (icon destekli), `Textarea` (counter), `Select` (yerel `<select>` sarmalı), `DatePicker` (yerel `type=date`), `TimeField`/`TimeRange`, `Checkbox`, `Radio`, `Toggle`, `Segmented`, `TagInput`, `AutoTextarea`, `LogoUpload` (özel dosya yükleme), `Button`, `Menu`, `Popover`, `Modal`/`ConfirmDialog`, `Drawer`, `Tabs`, `FilterBar` (çip), `ScopePicker`, `SortMenu`, `DataTable`, `EmptyState`, `Skeleton`.

Eksik:
- `FileInput`/`FileDrop` genel bileşeni (yalnız logoya özel `LogoUpload` var).
- `Chip`/`ToggleChip` (aria-pressed çip düğmesi) — `.chip`, `.sr-chip`, `.btn` + `aria-pressed` her yerde elle yazılıyor.
- `Combobox`/arama destekli çoklu seçim (`Select` yalnız yerel `<select>`; yerel açılır liste temayı tanımıyor, `ui.css:27` option rengi sabit).
- `DateRange` (iki `DatePicker` + min/max).
- `FieldSet`/`CheckboxGroup` (tablodaki onay kutuları için hücre içi `Checkbox` varyantı).
- `IconButton` ayrı bileşen yok; `Button icon` var ama `.ibtn`, `.pp-x`, `.x`, `.tf-btn` ayrı sınıflarla elle çiziliyor.
- `ListItemButton`/`CardLink` (tıklanır satır/kart: `.is-cardlink`, `.arch-li`, `.nc-open`, `.sp-folder`).

## (b) Çıplak element listesi (sayfa bazında)

Toplam 109 eşleşme; bunların çoğu bileşenin kendisi (`ui/Form.tsx`, `Button.tsx`, `TimeField.tsx`, `Tabs.tsx`, `Menu.tsx`: meşru). Aşağıdakiler tasarım sistemini atlayanlar. Not: çıplak `<input|select|textarea>` için global stil YOK (`base.css` boş), yani tarayıcı varsayılanı görünüyor. Kullanıcının şikayeti büyük ihtimalle buradan.

### Metin/seçim/tarih/dosya (kullanıcının "dandik input" dediği asıl küme)

| Sayfa / rota | Dosya:satır | Eleman |
|---|---|---|
| Mimari tuval, `/mimari` (http modu), `ArchitectureHttpPage` > DiagramCanvas | `features/b3/DiagramCanvas.tsx:262` | `<select>` öneri katmanı |
| | `:341,:349` | `<input type=checkbox>` düğüm/kenar seçimi |
| | `:365,:394,:404,:465,:490` | `<input>` düğüm etiketi, kenar etiketi, sürüm notu, iğne sorusu, adım açıklaması |
| | `:371,:377` | `<select>` düğüm türü, durumu |
| | `:417` | `<textarea>` istek metni |
| | `:458` | `<input>` iğne yanıtı |
| Topoloji paneli (aynı sayfa) | `features/b3/TopoParts.tsx:163,171,181,225` | 4 `<select>` (tür, bölge, cihaz, yön) |
| | `:192,:208,:212` | `<input>` özellik, protokol, (çok satırlı) |
| | `:232` | `<input type=checkbox>` Şifreli |
| Belgeler, `/belgeler` (http) | `features/b3/DocsHttpPage.tsx:65,71` | 2 `<select>` sürüm karşılaştırma |
| Karar zaman çizelgesi, `/kararlar/zaman` | `features/insight/TimelinePage.tsx:100,103` | 2 `<input type=date>` (DatePicker var, kullanılmamış) |
| Aktarım, Ayarlar > Aktarım (`TransferTab`) | `features/transfer/ImportPanel.tsx:78` | `<input type=file>` çıplak |
| Belge düzenleyici, `/belgeler/:id` | `features/specs/DocEditor.tsx:280` | `<textarea class="ed-md">` (Markdown modu; mono editör, kabul edilebilir ama odak/hata stili yok) |
| Penpot bağlantıları (soru, iş, belge, diyagram detayı) | `features/penpot/PenpotLinks.tsx:126,128` | `<input>` adres, `<select>` seçenek |
| Ayarlar > Bildirim (sunucu) | `features/dashboard/ServerNotifyPrefs.tsx:54,89` | `<input type=checkbox>` kanal matrisi, proje sustur |
| | `:72` | `<select>` saat dilimi |
| Ayarlar > Bildirim (harici) | `features/dashboard/ExternalNotifyPrefs.tsx:79,86` | 2 `<input type=checkbox>` e-posta/ntfy |
| Ayarlar > Bildirim (yerel matris) | `features/dashboard/settings.tsx:27` | `<input type=checkbox>` |
| Proje oluştur/düzenle modalı | `features/dashboard/ProjectFormModal.tsx:137` | `<input type=checkbox>` ajan seçimi |
| Üst çubuk "Müşteri görünümü" | `ui/CustomerViewToggle.tsx:15` | `<input checkbox role=switch>` (`Toggle` varken kopya) |
| Kapsam seçici | `ui/ScopePicker.tsx:64,73` | 2 `<input type=checkbox>` |
| Filtre çubuğu | `ui/FilterBar.tsx:85` | `<input type=checkbox>` |
| Komut paleti | `ui/CommandPalette.tsx:114` | `<input>` (arama, kasıtlı özel) |

### Çıplak `<button>` (Button yerine; çoğu çip/ikon/satır)

| Sayfa | Dosya:satır | Not |
|---|---|---|
| Karar zaman çizelgesi | `insight/TimelinePage.tsx:106` | `className="btn"` elle |
| Ajan karnesi `/ajanlar/karne` | `insight/ScorecardPage.tsx:98` | `btn` + aria-pressed (Segmented olmalı) |
| Arama `/ara` | `search/SearchPage.tsx:230,234` | `.sr-chip` |
| Bildirim merkezi | `ui/NotificationCenter.tsx:93,97,101,120` | `.chip` |
| Filtre çubuğu | `ui/FilterBar.tsx:73,185,217,257,300` | `.chip`, `.x` |
| İş listesi görünümleri | `issues/panels.tsx:93`, `views2.tsx:19,72,155`, `cards.tsx:47,72` | `.chip`, `.is-title`, `.is-gtoggle` |
| Cycle / Modül | `issues/CyclesPage.tsx:85`, `ModulesPage.tsx:66` | `.is-cardlink` |
| Riskler `/riskler` | `dashboard/RisksPage.tsx:94` | `<button>` sınıfsız, `type` yok |
| Belgeler | `specs/DocsListPage.tsx:110,118,156` | `u-all-unset_...` yardımcıyla çıplak, `btn subtle sm` elle |
| Mimari | `architecture/ArchitecturePage.tsx:55,439` | `.an-pin`, `.arch-li` |
| Soru tipli (sıralama) | `questions/typed.tsx:111,114` | `btn subtle sm icon` elle (Button olmalı) |
| Penpot | `penpot/PenpotLinks.tsx:53` | `.pp-x` |
| Ayarlar harici bildirim | `dashboard/ExternalNotifyPrefs.tsx:96` | `className="btn sm"` elle "Test gönder" |
| Proje modalı | `dashboard/ProjectFormModal.tsx:119,157` | renk `role=radio` (`.sw`), gizli submit |
| Kurulum | `setup/ImportWizard.tsx:56` | `role=radio` kaynak seçici |
| Kayıtlı görünümler | `views/SavedViewsMenu.tsx:58` | menü içi |
| Topbar / StatusBar / Sidebar | `app/Topbar.tsx:14,34,69,82,102`, `StatusBar.tsx:32` | `.ibtn` (ikon düğmesi) |

## (c) Diğer bulgular

1. **Global girdi stili yok.** `.input input` yalnız `<Input>` sarmalı içinde stilleniyor (`tokens.css:127`). Çıplak eleman = tarayıcı varsayılanı: odak halkası, hata, devre dışı, koyu tema renkleri tutarsız. `type=date` yalnız `.input` içinde koyu temaya (`color-scheme`) uyuyor (`timefield.css:26`), çıplak olanlar koyu temada açık renkli kalır.
2. **Etiket/aria.** Çıplak olanlarda `aria-label` var (iyi) ama görünür `<label>`, yardım, hata (`aria-invalid`), `required` yok. `ImportPanel.tsx:78` etiketli ama `.field` düzeni elle. `RisksPage.tsx:94` düğmede `type` yok (form içinde submit riski).
3. **Sabit renkler.** `app.css` (`#fff` x3), `ui.css:27` (`#172B4D`/`#fff` option), `viewer.css:4` (`#fff`), `tokens.css:74-75` (`#172B4D`, `#fff`), `work.css:67-69` (token + sabit yedek), `kanban.css` x3, `questions.css:84` (`rgb(0 0 0/.12)` gölge), `Topbar.tsx:103` `Avatar color="#0C66E4"`, `PhoneCa.tsx`, `KitPage.tsx`. En kalabalık: `setup/setup.css` (14, SVG illüstrasyon + konfeti) ve `b3/b3.css` (13: diff/akış durum renkleri `#16a34a`, `#dc2626`, `#d97706`, `#7c3aed`, `#fef08a`, `#64748b`). b3.css'tekiler koyu temada kontrast riski taşır ve token'a (`--success`/`--danger`/`--warning`) bağlanmalı.
4. **Yardımcı sınıf kokusu.** `u-all-unset_cursor-pointer_font-weight-500_display-inline-flex_gap-8_align-items-center` gibi üretilmiş sınıflar (`DocsListPage.tsx:110,118`): çıplak `<button>` + el yapımı reset; `ListItemButton` eksiğinin belirtisi.
5. **Çift kaynak.** `.btn` elle yazılan 5+ yerde `Button` bypass: `loading`/`aria-busy`/boyut tutarsız. `CustomerViewToggle` `Toggle`'ın kopyası. `ScopePicker`/`FilterBar`/`ProjectFormModal` `.check` etiketi elle, `Checkbox` kullanmıyor.
6. **Boş/yükleme durumu.** Liste sayfalarının çoğu `EmptyState`/`Skeleton` kullanıyor (iyi). Eksik: `App.tsx:25-28` ve `ProjectPage.tsx` `Suspense` yedeği çıplak `<p role="status">Yükleniyor…</p>` (Skeleton değil); `ApprovalsPage` "Yükleniyor…" metni; DiagramCanvas/TopoParts panelleri kaydetme sırasında `busy` göstergesi için `Button loading` yerine çıplak yapı. `DocEditor` md modu odak/hata stili yok.
7. **Native diyaloglar.** `alert/confirm/prompt` kullanımı bulunmadı (iyi).
8. **Yerel `<select>`.** `Select` yerel açılır listeyi sarıyor; açılır liste popup'ı tema dışı, uzun listelerde (saat dilimi) arama yok. "Dandik" izleniminin ikinci kaynağı bu.
9. **Test.** `ui/` altında Form için test yok (FilterBar, TimeField, Modal vb. var); çıplak kalıntıları yakalayan lint kuralı yok.

## (d) Önerilen düzeltme sırası

| Öncelik | İş | Efor |
|---|---|---|
| P0 | Global güvenlik ağı: `base.css`'e `input, select, textarea` için token'lı varsayılan (kenarlık, yükseklik, odak halkası, `:disabled`, `[aria-invalid]`, `color-scheme`). Çıplakları tek hamlede toparlar | S |
| P0 | `TimelinePage` (2 date + btn), `ImportPanel` (file), `DocsHttpPage` (2 select), `ServerNotifyPrefs` (select + checkbox), `ProjectFormModal` (checkbox), `PenpotLinks` (input/select) → `DatePicker`/`Select`/`Checkbox`/`Input` | M |
| P0 | `DiagramCanvas` + `TopoParts` (en kalabalık küme, ~20 eleman) → `Input`/`Select`/`Textarea`/`Checkbox`; yan paneller için kompakt `size="sm"` varyantı gerekir | L |
| P1 | `FileInput`/`FileDrop` bileşeni yaz (`LogoUpload`'dan türet), `ImportPanel`'de kullan | M |
| P1 | `ToggleChip`/`Chip` bileşeni: `.chip`, `.sr-chip`, `btn+aria-pressed` (SearchPage, NotificationCenter, FilterBar, panels, ScorecardPage) | M |
| P1 | `CustomerViewToggle` → `Toggle`; `ScopePicker`/`FilterBar`/matris hücreleri → `Checkbox` (hücre için `bare` varyantı) | S |
| P1 | `b3.css` ve `setup.css` sabit renkleri → semantik token; `ui.css:27`, `Topbar.tsx:103` düzelt | M |
| P1 | Elle `className="btn …"` düğmeleri → `Button` (`typed.tsx`, `ExternalNotifyPrefs`, `TimelinePage`, `DocsListPage`); `RisksPage.tsx:94`'e `type="button"` | S |
| P2 | `Combobox` (arama destekli, tema uyumlu) ve `Select` için özel açılır liste (saat dilimi, ajan, proje seçimi) | L |
| P2 | `DateRange`, `ListItemButton`/`CardLink`, `IconButton` bileşenleri; `u-all-unset_*` kaldır | M |
| P2 | `Suspense` yedekleri → `Skeleton`; `DocEditor` md textarea odak/hata stili | S |
| P2 | Tekrarı önlemek için ESLint kuralı (`no-restricted-syntax`: `ui/` dışında JSX `input/select/textarea`) + `Form` birim testleri | S |
