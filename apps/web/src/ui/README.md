# src/ui: ortak bileşenler

Tek giriş: `import { Button, DataTable, … } from '../../ui'` (`src/ui/index.ts`; stil `ui.css` otomatik gelir).
Görsel referans: `docs/tasarim/bilesenler.html`, canlı örnek: `/_kit` rotası (`src/kit/KitPage.tsx`).
Kurallar: renk ve süre yalnız token'dan (`tokens.css`); ikon `lucide-react` (`size={16} strokeWidth={1.75}`, `aria-hidden`); yalnız-ikon düğmede `aria-label` zorunlu; Türkçe metin.
`ui/` değişikliği gerekirse ekran ajanı yapmaz, raporuna "TEMEL'e istek" yazar.

## Düğme ve küçük parçalar

| Bileşen | Props | Not |
|---|---|---|
| `Button` | `variant?: 'default'\|'primary'\|'subtle'\|'warn'\|'danger'`, `size?: 'md'\|'sm'`, `icon?: boolean`, `loading?`, `selected?` + tüm `<button>` props | `icon` bir ikon bileşeni değil, **boolean**: yalnız ikonlu kare düğme biçimi verir (`<Button icon aria-label="Kapat"><X /></Button>`); ikonu çocuk olarak verin. `warn` = İmzala. `loading` düğmeyi kilitler, `aria-busy` verir. |
| `Lozenge` | `tone?: 'def'\|'prog'\|'done'\|'warn'\|'err'\|'q'` | Durum etiketi. Yalnız renge güvenmeyin, metin yazın. |
| `CountBadge` | `value`, `tone?: 'q'\|'w'\|'n'\|'e'`, `hideZero? = true`, `animate? = true` | q soru, w onay, e hata. Değer artınca kayar. |
| `Avatar` | `label`, `color?`, `size?: 'md'\|'sm'`, `shape?: 'round'\|'square'`, `title?` | `title` yoksa süstür. Ajan renkleri `mocks` içindeki `agents[].color`. |
| `ProjectBadge` | `short`, `color`, `logo?`, `size?: 'md'\|'sm'`, `name?`, `title?` | Proje logosu (yuvarlatılmış kare, `--r-sm`, `object-fit: cover`) ya da logo yoksa proje rengi + kısa kod karesi. `logo` verilmezse `short`+`color` ile store'daki projenin logosu aranır; bu yüzden mevcut `<ProjectBadge short={p.short} color={p.color} />` çağrıları logoyu kendiliğinden gösterir (kapsam seçici, satır rozetleri, kartlar). `name` verilirse yanına adı yazar. |
| `LogoUpload` | `value: string\|null`, `onChange(dataUrl\|null)`, `short`, `color`, `label?` | Logo yükleme: dosya seç + sürükle-bırak, PNG/SVG/JPG, ≤512 KB (`logoFileError`), ortadan kare 256 px kırpma (SVG olduğu gibi), önizleme, Kaldır. Hata `role=alert`. FileReader ile dataURL üretir. |
| `RelativeTime` | `value` (ISO ya da `YYYY-MM-DD`), `now?` | `<time>`: "2 saat önce", "dün", "3 gün sonra"; üzerine gelince tam tarih (`title`). Tarih sütunlarında düz tarih yerine bunu kullanın. `relativeLabel(iso, now?)` yalnız metin verir. |
| `Card` | `flush?` + div props | |
| `Tooltip` | `label`, `children` | Çocuğun kendi adı olmalı. |
| `EmptyState` | `icon?`, `title`, `description?`, `action?` | Boşken ne yapılacağını söyleyin (F-0h). |
| `Skeleton` | `width?`, `height?`, `lines?` | |
| `PlaceholderPage` | `title`, `crumbs?`, `note?` | "Yakında". Gerçek ekranı yazınca kaldırın. |

```tsx
<Button variant="primary" loading={busy} onClick={save}>Kaydet</Button>
<Lozenge tone="q">Cevap bekliyor</Lozenge>
```

## Sekmeler, menü, katmanlar

| Bileşen | Props |
|---|---|
| `Tabs` | `items: {id,label,count?,countTone?}[]`, `value`, `onChange(id)`, `aria-label`, `idPrefix?`. ←→ Home End gezer. |
| `TabPanel` | `idPrefix`, `id`, `value`, `children` (Tabs ile aynı `idPrefix`) |
| `Popover` | `trigger(props,{open})`, `children` (düğüm ya da `({close})=>…`), `align?: 'left'\|'right'`, `placement?: 'down'\|'up'`, `open?`/`onOpenChange?` (kontrollü), `role?`, `label?`, `style?`, `panelClassName?`. Dışarı tıklama, Esc (odak tetikleyiciye döner), Tab ile çıkış kapatır. |
| `Menu` | `trigger`, `items: MenuItem[]`, `align?`, `placement?`, `label?`, `width?`. `MenuItem` = `{id,label,icon?,hint?,onSelect,checked?,disabled?,danger?}` \| `{type:'separator'}` \| `{type:'header',label}` \| `{type:'custom',render}`. ↑↓ Home End Enter Esc. |
| `Modal` | `open`, `onClose`, `title`, `size?: 'sm'(400)\|'md'(600)`, `icon?`, `iconColor?`, `footer?`, `closeButton?`, `initialFocus?`. Odak tutulur ve geri verilir, Esc ve arka plan kapatır. Modal üstüne modal açmayın. |
| `ConfirmDialog` | `open`, `onClose`, `onConfirm`, `title`, `description`, `confirmLabel`, `cancelLabel?`, `tone?: 'primary'\|'warn'\|'danger'`, `typeToConfirm?`, `confirmIcon?`, `extraAction?`. `typeToConfirm` yazılmadan onay kapalı. İmza için `tone="warn"`. |
| `Drawer` | `open`, `onClose`, `title`, `actions?`, `width?` (480). Esc ve dışarı tıklama kapatır. |
| `CustomerViewToggle` | `checked`, `onChange` (genelde `useStore(s=>s.customerView)`) |

```tsx
<Menu label="Eylemler" items={[{ id: 'a', label: 'Sil', danger: true, onSelect: remove }]}
      trigger={(p) => <Button {...p}>Eylemler</Button>} />
<ConfirmDialog open={open} onClose={close} onConfirm={sign} tone="warn" title="spec-0004 v1.2'yi imzala"
               description="İmza bu sürüme bağlanır." confirmLabel="Passkey ile imzala" />
```

## Flag (anlık bildirim)

`useFlags()` → `{ push, dismiss, flags, lifeSeconds, setLife }`. Bileşen dışından `pushFlag(input)`.
`FlagInput` = `{ channel: 'soru'|'onay'|'bildirim'|'basari'|'hata', title, description?, actions?: {label,onClick?}[], urgent?, groupKey? }`.
Yığın en fazla 3; normal flag 8 sn (5/8/15 ayarlı, üzerine gelince durur); acil (onay, hata varsayılan) kapanmaz ve zili sallar; aynı kanal+başlık 10 sn içinde gelirse tek flag'de "+n". `FlagHost` AppShell'de bir kez durur, ekranlarda eklemeyin.

```tsx
const { push } = useFlags()
push({ channel: 'basari', title: 'Kaydedildi', actions: [{ label: 'Geri al', onClick: undo }] })
```

## Form

Her girdi etiket, yardım, hata ve başarı mesajını kendisi çizer: ortak `FieldProps` = `label?`, `required?`, `help?`, `error?` (verilirse `aria-invalid`, teknik ileti yazmayın), `ok?`.

| Bileşen | Props |
|---|---|
| `Input` | `FieldProps` + `<input>` props + `icon?`, `boxStyle?` |
| `Textarea` | `FieldProps` + `<textarea>` props + `counter?` (maxLength ile "n / max") |
| `Select` | `FieldProps` + `options: {value,label,disabled?}[]`, `placeholder?` + `<select>` props |
| `DatePicker` | `Input` gibi, yerel `type="date"` (değer `YYYY-MM-DD`) |
| `TimeField` | `FieldProps` + `value: "HH:MM"`, `onChange(value)`, `name?`, `disabled?`. Parçalı SS : DD (↑↓, rakam, ←→), saat simgesiyle ızgara. |
| `TimeRange` | `start`, `end`, `onStartChange`, `onEndChange`, `label?`, `name?`, `disabled?`. Bitiş başlangıçtan önceyse "ertesi gün HH:MM'a kadar" ipucu. |
| `Checkbox` | `label`, `indeterminate?` + `<input>` props |
| `Radio` | `label` + `<input>` props (`name` verin) |
| `Toggle` | `checked`, `onChange(checked)`, `label?` (yoksa `aria-label`), `size?: 'md'\|'sm'` |
| `Segmented<T>` | `options: {value,label,disabled?}[]`, `value`, `onChange`, `aria-label` |
| `TagInput` | `FieldProps` + `value: string[]`, `onChange`, `placeholder?` |
| `Field` | Özel kontrol için: `FieldProps` + `children({id, describedBy, invalid})` |

Doğrulama alandan çıkınca (onBlur) yapılır, yazarken değil; sunucu doğrulamasının yerini tutmaz.

```tsx
<Input label="E-posta" required value={v} onChange={(e) => setV(e.target.value)} error={err} />
<Segmented aria-label="Öncelik" value={p} onChange={setP} options={[{ value: 'low', label: 'Düşük' }]} />
```

## Liste: FilterBar + DataTable (her listede aynı çift)

`FilterState` = `{ q, facets: Record<anahtar,string[]>, days: number|null, from, to, quick: string[], conditions: {field,op,value}[] }`. `emptyFilter()` ile başlayın.

| API | Açıklama |
|---|---|
| `FilterBar` | `value`, `onChange`, `facets?: {key,label,options:{value,label?,count?}[]}[]`, `quick?: {key,label,icon?}[]`, `dateFilter?`, `advancedFields?: {key,label}[]`, `views?: SavedView[]`, `activeViewId?`, `onViewChange?`, `onSaveView?`, `searchLabel?`. Uygulanan süzgeçleri çip olarak gösterir, tek tıkla kaldırır. |
| `applyFilter(rows, state, spec)` | `spec: FilterSpec<T>` = `{ search?, facets?: {anahtar: row=>string\|string[]}, date?: row=>ISO, fields?, quick?: {anahtar: row=>boolean} }`. Aynı süzgeçte VEYA, süzgeçler arası VE. Türkçe harf duyarsız. |
| `useUrlFilter()` | `[state, setState]`: durum adreste (F-0i). Diğer query parametreleri (`page`, `sort`) korunur. |
| `DataTable<T>` | `columns: {key,header,render?,sortValue?,width?,align?,hideOnSmall?}[]`, `rows`, `getRowId`, `caption` (zorunlu, ekran okuyucu), `loading?`, `error?`+`onRetry?`, `empty?`, `defaultSort?` / `sort`+`onSortChange` (kontrollü), `pageSizes?` (20/50/100), `pageSizeKey?` (boyutu hatırlar), `page`+`onPageChange?`, `selectable?`+`selected?`+`onSelectedChange?`, `highlightIds?` (yeni satır vurgusu), `onRowClick?` (satır odaklanır, Enter), `totalCount?`. |

```tsx
const [filter, setFilter] = useUrlFilter()
const rows = useMemo(() => applyFilter(all, filter, SPEC), [all, filter])
<FilterBar value={filter} onChange={setFilter} facets={FACETS} dateFilter />
<DataTable caption="Sorular" columns={COLS} rows={rows} getRowId={(r) => r.id} defaultSort={{ key: 'date', dir: 'desc' }}
           pageSizeKey="sorular" onRowClick={(r) => navigate(r.id)} />
```

Yükleniyor / boş / hata durumlarını her listede `loading`, `empty`, `error` ile verin.

### Kapsam ve sıralama standardı (v2)

Modüller globaldir, proje bir filtredir: **kapsam** (`scope: string[]`, boş = tüm projeler) store'da durur, URL `?p=sr,ia` ile iki yönlü eşitlenir (`AppShell` içindeki `useScopeSync`). Ekranlar kapsamı **`src/mocks/scope.ts`** kancalarıyla okur:

| Kanca | Dönen / not |
|---|---|
| `useScope()` | `{ scope, ids, projects, isAll, multi, single, setScope(ids), toggle(id) }`. `ids` her zaman dolu (boşsa tüm projeler); `multi` = birden çok proje görünüyor. |
| `useScopedRecords(type)` | Kapsamdaki projelerin kayıtları (`'issues'`, `'questions'`, `'decisions'`, `'specs'`, `'docs'`, `'risks'`, `'deliveries'`, `'reports'`, `'requirements'`, `'phases'`, `'workPackages'`, `'cycles'`, `'modules'`, `'labels'`, …). Tek görünürlük seçicisi `isVisible` uygulanır (`visibility` alanı olmayan kayıt müşteri görünümünde gizli), arşivli işler gizlenir. |
| `useScopedTo()` | `(path) => path + '?p=…'`: iç bağlantılara kapsamı taşır. |
| `useScopeProjectId()` | **Geçiş kancası** (eski `useParams().projectId` yerine): detay adresinde kaydın projesi, aksi hâlde kapsamın ilk projesi. Yeni ekran `useScope` kullanmalı. |

**Liste kuralı:** `scope.multi` doğruysa **Proje** sütunu + `ProjectBadge` göster, tek projede gizle. `FilterBar`'a `projects={scope.projects}` verin: ikiden fazla proje varsa standart **Proje** çoklu süzgeci (`facets` anahtarı `project`) kendiliğinden eklenir; `applyFilter` spec'inde `facets: { project: (r) => r.projectId }` yazın.

| Bileşen / kanca | Props / dönen | Not |
|---|---|---|
| `ScopePicker` | `projects`, `value: string[]`, `onChange(ids)`, `compact?` | Çoklu seçim, proje rengi + kısa kod, "Tüm projeler". Sol menünün başında (`Sidebar`), dar ekranda `compact` ikon olarak üst çubukta. Saf bileşen: store'u bilmez. |
| `SortMenu` | `value: SortState`, `onChange`, `options?` | "Sırala" menüsü: Güncellenme, Oluşturma, Bitiş tarihi, Öncelik, Ad + yön. `FilterBar`'ın `sort` yuvasına konur (sağ uç). |
| `useUrlSort(fallback?, keys?)` | `[SortState, set]` | `?s=updated:desc`. Varsayılan **Güncellenme ↓**, varsayılan adrese yazılmaz; diğer parametreler korunur, `page` sıfırlanır. |
| `sortRows(rows, sort, accessors)` | `T[]` | `accessors: { updated, created, due, priority, name }` → değer. Boş değerler yön ne olursa olsun sonda. `PRIORITY_RANK` ile öncelik sayıya çevrilir (azalan = en acil üstte). Tablo dışı görünümlerde (pano, takvim) kullanın. |
| `DataTable` | sütun `sortValue` verilince başlık sıralanır | Başlık tıklaması artan → azalan → sırasız döner, `th` üzerinde `aria-sort`. Sütun `key`'lerini `SortMenu` anahtarlarıyla (`updated`, `created`, `due`, `priority`, `name`) aynı verirseniz menü ile başlık aynı durumu (`sort` / `onSortChange`) paylaşır. |

```tsx
const { projects, multi } = useScope()
const rows = useScopedRecords('questions')
const [filter, setFilter] = useUrlFilter()
const [sort, setSort] = useUrlSort()
<FilterBar value={filter} onChange={setFilter} projects={projects} facets={FACETS}
  sort={<SortMenu value={sort} onChange={setSort} />} />
<DataTable sort={sort} onSortChange={(s) => setSort(s)} rows={sortRows(applyFilter(rows, filter, SPEC), sort, ACC)} columns={cols /* Proje sütunu yalnız multi iken */} … />
```

Köşe kuralı (token `tokens.css`): `--r-sm 4px` (lozenge, proje rozeti, kbd), `--r 6px` (düğme, girdi, menü öğesi), `--r-lg 10px` (kart, popover, flag, panel), `--r-xl 14px` (modal), `--r-full` (çip, sayaç, avatar, anahtar). 0–3 px keskin köşe kullanmayın.

## Sayfa iskeleti

| Bileşen | Props |
|---|---|
| `PageHeader` | `crumbs?: {label,to?}[]`, `title`, `meta?`, `description?`, `actions?` |
| `DetailLayout` | `header: PageHeaderProps`, `children` (anlatım gövdesi), `actions?` (sağda sabit panel, mobilde altta), `links?` (neden zinciri), `comments?`. Eylem paneli türe özel (isterler §2.1) ve yalnız CEO'ya görünür. |

## Genel katmanlar (AppShell yönetir)

| Bileşen | Props | Not |
|---|---|---|
| `CommandPalette` | `open`, `onClose`, `commands: {id,label,group,icon?,keywords?,run}[]`, `onQuickRequest?(q)` | ⌘K / Ctrl+K. ↑↓ Enter Esc, Tab Tab hızlı istek. Komutlar `app/CommandHost.tsx`. |
| `NotificationCenter` | `open`, `onClose`, `items: NotificationEntry[]`, `tab`, `onTabChange`, `onRead`, `onReadAll`, `onAction(item, 'ac'\|'cevapla'\|'imzala'\|'sonra')`, `onOpenSettings?`, `projectScope?` | Store'a bağlayan: `app/NotificationHost.tsx`. Açmak için `useOverlays().openNotifications('soru')`. |

## Ortak yardımcılar

`cx(...)` sınıf birleştirir. `useFocusTrap(ref, active)`, `useEscape(active, fn)`, `useOutsideClick(ref, active, fn)` özel katman yazarken. Tema/hareket: `app/preferences.ts` (`usePreferences`), hareket süreleri yalnız `--d-fast --d --d-wide --d-emph`.

## Mock store (`src/mocks`)

`useStore(selector)`. Ekranlar yerel kopya tutmaz; eylemler `src/mocks/store.ts` başındaki listede belgelidir. Özet:

- **Principal ve yetki (kurallar store'da zorlanır; ekrandaki `disabled` yalnız kolaylıktır):** her eylemin son parametresi `as?: Principal` (`{kind:'ceo'}` varsayılan, `{kind:'agent', agentId}`). Ajan yalnız `AGENT_ACTIONS` içindekileri yapar: soru açma (`createQuestion`), yorum (`addComment`, `addIssueComment`), iş oluşturma/güncelleme (`createIssue`, `updateIssue`, `moveIssue`, `bulkUpdate`, `setIssueParent`, ilişkiler, `createLabel`, cycle/modül oluşturma-güncelleme), belge yazma (`createDoc`, `addDoc`, `updateDoc`), `sendMessage`, `reviseSpec`, `createSpecFromDecision`. İmza, onay/ret, cevap, karar kabul/yerini alma/dönüştürme, silme, arşivleme, proje ve ayar eylemleri ajan için **reddedilir**: dönüş değeri başarısızdır (`false`/`null`/`{ok:false}`), `hata` flag'i çıkar ve denetim kaydına "reddedildi" düşer. Yeni eylem eklerken ajan izni verilmiyorsa `AGENT_ACTIONS`'a eklemeyin.
- Soru/karar: `answerQuestion`, `convertQuestionToDecision` (cevaplı soru -> **'önerildi'** karar; `criteria` şıkların artı/eksilerinden dolar; kabul ayrı eylem), `acceptDecision`, `supersedeDecision`, `createSpecFromDecision(kararId, {title?, body?})` (yalnız kabul edilmiş karardan spec taslağı; karar -> spec bağı), `addComment('question'|'decision', id, text)`.
- Spec/onay: `signSpec(id)` → `SignResult` (`{ok:true, unblocked:[iş id]}` ya da `{ok:false, reason}`; ön koşul: durum "İmza bekliyor", tüm kapılar geçti/gerekmiyor, açık bulgu 0; imza `bodyHash` ve imza anı gövdesini taşır; imzalı olmayan spec'i bekleyen Engelli işleri Yapılacak'a geçirir), `reviseSpec(id, body, not)` (sürüm artar, imza `signatureHistory`'ye düşer, bağlı işler yeniden Engelli olur, bağlı imza onayı yeniden açılır; boş metin/not/aynı metin reddedilir), `requestSpecChange(id, gerekçe)` ve `rejectSpec(id, gerekçe)` (gerekçe zorunlu, bağlı onayı kapatır, imzalı spec'e uygulanmaz), `decideApproval(id, karar, not)` (ret için not zorunlu; imza onayı `signSpec`/`rejectSpec` kurallarına yönlenir). İmzadan sonra değişen paragraf `spec.signature.body` ile karşılaştırılır (`changedBlocks`); yerel anlık görüntü yoktur.
- **Denetim kaydı:** `audit: AuditEvent[]` salt eklemelidir (zaman, aktör, eylem, kayıt, önce/sonra özeti, sonuç `başarılı`/`reddedildi`). Her veri eylemi yazar; değiştiren ya da silen eylem yoktur (`resetMock` yalnız test içindir). Oturum durumu (kapsam, müşteri görünümü, okundu işaretleri) denetim dışıdır. Liste: Ayarlar > Denetim (`/ayarlar?t=denetim`, `features/dashboard/AuditTab`; FilterBar + SortMenu, aktör ve eylem süzgeci).
- Kapsam: `scope` + `setScope(ids)` (boş = tüm projeler; geçersiz id atılır; tek projede `activeProjectId` de güncellenir). Okumak için `useScope()`.
- **İşler** (`issues`; `Task` = `Issue` takma adı): `createIssue({projectId,title,specRef?,…})` (anahtar sıradaki numara; `specRef` spec -> iş bağını kurar, imzasız spec'e bağlı iş Engelli doğar), `updateIssue(id, patch, as?)` (değişen her alan için `activity` kaydı; `status` ile `stateId` birlikte güncellenir; değişiklik yoksa `false`), `moveIssue(id, durumKısaAdı|stateId)` (imzasız spec'e bağlı iş "Spec/imza bekliyor" durumundan çıkamaz: `moveIssue`, `updateIssue`, `bulkUpdate` reddeder; Beklenen kapanmaz), `bulkUpdate(ids, patch)` (değişen sayıyı döndürür), `addIssueComment(id, text)` (yazar `as`'ten gelir), `archiveIssue(id)` (silmez), `setIssueParent(id, parentId|null)` (kendisi/döngü/başka proje reddedilir), `addRelation(id, 'blocks'|'blocked_by'|'relates'|'duplicate', hedefId)` (iki yana yazar), `removeRelation`. Cycle: `createCycle`, `updateCycle`, `deleteCycle`; modül: `createModule`, `updateModule`, `deleteModule`; `createLabel`. Eski `setTaskStatus` → `moveIssue`, `setTaskPaused` → `updateIssue({paused})`, `createTask` → `createIssue` olarak çalışır.
- İş verisi: `issues`, `issueStates` (proje başına 7 durum: backlog, blocked = Spec/imza bekliyor, todo, doing, review, done, canceled; her birinin `group`'u Backlog/Başlanmadı/Başladı/Tamamlandı/İptal), `labels`, `cycles`, `modules` (= fazlar, id `m-<phaseId>`). Alanlar: `packages/domain/src/types.ts` (`Issue`, `IssueState`, `Cycle`, `Module`, `Label`, `IssueRelation`, `IssueActivity`, `IssueComment`). Nedensellik zinciri `links` ile, iş bağlantıları (spec/soru/karar/teslim) `refs` ile tutulur.
- **Projeler**: `Project` alanları (`packages/domain/src/types.ts`): `status` (`active` Aktif, `paused` Beklemede, `completed` Tamamlandı, `archived` Arşiv), `short`, `color`, `logo` (dataURL ya da `null`), `client` (müşteri), `description`, `startDate`/`targetDate`, `repo` (yol ya da URL), `agents` (Agent id'leri), `tags`, `externalLinks` (`{label,url}`; `links` neden zinciridir), `activePhaseId`. `createProject({title,…})` benzersiz id/kısa kod/anahtar üretir, 7 iş akışı durumu, etiketler ve ilk fazı kurar; `updateProject(id, patch)` geçersiz logoyu (PNG/SVG/JPG dışı ya da 512 KB üstü) yok sayar. İkisi de `localStorage` (`tabtab-projeler`) içine yazar; `resetMock` siler. Logo dosyası kuralları `mocks/projects.ts`.
- **Sertleştirme (spec-0003 sonrası):** (1) `canStart(iş, hedefDurum, state)` tek kuraldır: imzasız spec'e bağlı iş, mevcut durumu ne olursa olsun (backlog dahil) todo/doing/review/done'a geçemez; `createIssue`, `moveIssue`, `updateIssue`, `bulkUpdate` kullanır, ajan için de geçerlidir (`createIssue` başlangıcı blocked'a çevirir). `reviseSpec` backlog/todo/doing/review işleri yeniden engeller. (2) `reviseSpec` kapı sonuçlarını `pending`e sıfırlar (`na` kalır), durum "review" olur; `passGate(specId, kapı, 'passed'|'failed', bulgular?, as?)` kapıyı işler (ajan yalnız kendi kapısını: spec-critic, appsec, architecture-board; 'failed' bulgu ister, 'passed' kapının eski bulgularını kapatır); tüm kapılar geçip açık bulgu kalmayınca spec "İmza bekliyor"a geçer. (3) `AppNotification.visibility`; `NotificationHost` ve `CommandHost` `isVisible` ile süzer (müşteri görünümünde iç kayıt başlığı çıkmaz). (4) İmza onayında "Reddet" = `requestSpecChange` (spec `changes_requested`, kalıcı değil); kalıcı ret ayrı `rejectSpec(id, gerekçe)`; zaten imzalı/reddedilmiş ya da kaydı olmayan spec'in imza onayı `decideApproval`'da reddedilir. (5) `createIssue/Task/Question/Doc/Cycle/Module/Label` Principal guard'ından geçer, proje ve ad/başlık (tarih aralığı, renk) doğrular; geçersizse `null` döner ve denetime "reddedildi" yazılır (çağıranlar null'ı işler).
- Git eylemleri: `addRepository({projectId, url, defaultBranch?})` (yalnız CEO; yalnız proje deposu; https/ssh/git@ adresi; yinelenen yok), `setProductRepository(url)` (ürün deposu; yalnız CEO, ayarlardan; ajan ve diğer eylemler dokunamaz), `linkPullRequest(issueKey, repoId, numara)` (var olan PR'ı işe bağlar; depo işin projesine ait olmalı; ajan yapabilir), `setCiStatus(repoId, numara, 'passed'|'failed'|'running'|'none')` (ajan yapabilir).
- Rapor/belge/teslim: `markReportRead`, `addDoc`, `updateDoc`, `linkDelivery(teslimId, işIdleri)` (iş -> teslim bağı).
- Sohbet (ajan mesajları ve Genel kanal dahil tümü store'da; `features/chat/mocks.ts` kalktı): `chat` (kanal id'si = `ChatMessage.projectId`: proje id'si ya da `GENERAL = 'genel'`), `channels` (`ChatChannel {id, projectId|null, lastReadAt}`; her proje + Genel), `sendMessage(kanal, metin, as)`, `markChannelRead(kanal)`, `scheduleAgentReply(kanal, metin)` (simüle ajan cevabı: `typing` dolar, 1-2 sn sonra `sendMessage(..., {kind:'agent'})`; `cancelAgentReplies()` iptal eder). Okunmamış sayısı: `unreadCount(chat, kanal)` / `useUnread(kanalIdleri)` (`mocks/selectors.ts`; son okuma ile CEO'nun son mesajından sonraki ajan mesajları). `createQuestion`/`createTask`/`createDoc` (`messageId` verilirse mesaj rozeti `messageLinks` ile kayda bağlanır).
- Diyagram (Mimari ekranı; yerel veri kalktı): `diagrams` (`Diagram {id, projectId, title, visibility, nodes[], edges[], mermaid?, steps[], version, updatedAt}`; düğüm/kenar JSON'u kaynaktır, düğümde `issueKey` bağlı işi verir), `diagramPins` (`DiagramPin`: düğüm ya da kenara iğneli **gerçek** `Question`, `questionId` ile), `diagramRequests` (`DiagramChangeRequest`: CEO'nun düğüm notu, durum `open`/`handled`), `diagramProposals` (`DiagramProposal`: ajanın eklenen/silinen düğüm-kenar önerisi, `pending`/`accepted`/`rejected`). Eylemler: `createDiagram`, `applyMermaid(id, metin)` (kod sekmesi -> gerçek graf; yalnız CEO), `createDiagramPin` (ajan da yapar), `createDiagramRequest` (yalnız CEO), `handleDiagramRequest`, `proposeDiagramChange` (ajan), `acceptProposal` / `rejectProposal` (**yalnız CEO**; ajan reddedilir ve denetime düşer). Hepsi `audit`'e yazar. Mermaid ayrıştırıcısı `mocks/mermaid.ts`: yalnız `flowchart|graph`, `id[etiket]` `{karar}` `([dış])` `[(veri)]`, `A-->B`, `A-- metin -->B`, `A-->|metin|B`; gerisi satır numaralı hata verir (`parseMermaid`, `toMermaid`). Mimari ekranı yalnız bu eylemleri çağırır; yerel durum tutmaz.
- Git (taslak model, salt veri): `repositories` (`Repository {id, projectId|null, kind:'product'|'project', url, defaultBranch}`: TabTab'ın kendi deposu `kind:'product'`, `projectId:null`, **tek** kayıt; yönetilen projelerin depoları `kind:'project'`), `commits` (`CommitRef`), `pullRequests` (`PullRequestRef {number, title, state, ciStatus, issueKeys[]}`). İşlere bağ, commit/PR başlığındaki `[SRI-42]` anahtarıyla kurulur (`issueKeysIn`). Seçiciler: `pullRequestsOfIssue`, `commitsOfIssue`, `reposOfProject` (ürün deposunu içermez), `productRepos`, `pullRequestOfDelivery`. Ekranlar: iş detayı > Bağlantılar > **Kod** (PR, CI, commit), Teslimler PR bağlantısı, proje bilgi kartı **Depolar**, Ayarlar > Genel **Ürün deposu** (ayrı kart). Proje `repo` metni yeni projede/güncellemede `project` deposuna eşlenir.
- Beklenenler (B-n): `completeExpectation(id, not)`.
- İş: `toggleAgentPause`, `toggleWorkPackagePause`, `setAutoIntake`, `setIntakeRule`, `setJobEnabled` (`work`).
- Ayar: `setNotifPrefs` (`prefs`: olay matrisi, sessiz saatler). Olay flag'i `Sessiz` ise çıkmaz, sessiz saatte yalnız Acil çıkar (`mocks/prefs.ts`).
- Diğer: `markNotificationRead`, `markAllNotificationsRead`, `createQuickRequest`, `setCustomerView`.

Eylemler bildirim üretir, flag gösterir. Sayaçlar: `useCounts()` (sorular, onaylar, **Beklenenler**, bildirimler; kapsam ve müşteri görünümüne göre, `computeCounts`). Görünürlük tek yerden: `isVisible(kayıt, {customerView, scope})` (`mocks/selectors.ts`); `visibility` alanı olmayan kayıt müşteri görünümünde varsayılan gizlidir. Detay sayfaları, `useScopedRecords` ve sayaçlar bunu kullanır. Tek proje kayıtları: `useProjectRecords('issues', projectId)`; kapsamlı kayıtlar için `useScopedRecords(type)` (yukarıda). Tarih biçimleri: `mocks/format.ts`.

## Rotalar ve parametre adları (v2)

Modüller globaldir; proje **kapsam** (`?p=`) ile seçilir, adreste proje parametresi yoktur. Tek istisna proje sayfasıdır (`:projectId`). Kayıt detayında kayıt kimliği **`:id`**:

| Adres | Parametreler |
|---|---|
| `/`, `/onaylar`, `/bildirimler`, `/ayarlar`, `/projeler` | yok |
| `/projeler/:projectId` (sekmeler `?t=ozet\|amac\|ayarlar`; Özet ve Amaç `features/dashboard` ekranlarıdır) | `projectId` |
| `/isler`, `/isler/cycle`, `/isler/moduller`, `/isler/:id` | `id` (`features/issues`) |
| `/{plan,ajanlar,sohbet,sorular,kararlar,specler,belgeler,mimari,raporlar,isterler,teslimler,riskler}` | yok; kapsam `useScope()` |
| `/sorular/:id`, `/kararlar/:id`, `/specler/:id`, `/belgeler/:id` | `id` (kaydın projesi kaydın kendisinden gelir) |

Eski `/p/:projectId/<bölüm>[/:id]` adresleri `/<bölüm>[/:id]?p=<projectId>` adresine yönlenir (`ozet`/`amac`/kök → `/projeler/:projectId[?t=amac]`; mevcut sorgu parametreleri korunur). Yeni bağlantı yazarken doğrudan yeni adresi kullanın; kapsamı taşımak için `useScopedTo()`. Olmayan proje ya da kayıt "bulunamadı" sayfası gösterir. Lazy sayfa yüklenemezse `RouteErrorBoundary` "Yeniden dene" sunar; yeni lazy sayfa için `React.lazy` yerine `lazyPage` kullanın (`app/lazyPage.tsx`). Menü: `app/nav.ts` (`NAV_GROUPS`).

## Sol menü yapısı (v2.1)

Üstten alta: kapsam seçici (ayrı satır) · **Sizi bekleyenler** kartı (hafif zeminli; Sizi bekleyenler, Sorular, Onaylar, Beklenenler, Bildirimler) · **Çalışma / Bilgi / Müşteri** grupları · en altta tek **Projeler** bağlantısı (proje listesi yok) · müşteri görünümü + Ayarlar.
- Grup başlığı 11 px büyük harf, **sabit** (ok/daraltma yok), öğelerle aynı sol hizada, gruplar arası 16 px. Başlık `role="group"` adıdır.
- Seçili öğe tek vurgu: zemin (`--bg-selected`); sol şerit yok. Sayaçlar sağda ve nötr; yalnız seçiliyken marka renginde. Renkli sayaçlar (soru/onay) yalnız "Sizi bekleyenler" kartında.
- Daraltılmış modda grup başlıkları 1 px ince ayırıcı çizgiye döner; kart zemini kalkar.
- "Yeni proje": üst çubuk Oluştur menüsü, ⌘K ve Projeler sayfası `useOverlays().openProjectForm()` çağırır; form `features/dashboard/ProjectFormModal` (aynı form düzenleme için `openProjectForm(id)`), `app/ProjectFormHost` AppShell'de bir kez çizer.

## Satır içi stil yok (T-33, sıkı CSP)

CSP `style-src 'self'`: JSX'te `style=` / `style={{...}}` yasaktır (ESLint `no-restricted-syntax`, `JSXAttribute[name.name='style']`; `eslint-plugin-react` eklenmedi, yeni bağımlılık yok). Üç yol:

1. **Sabit değerler:** `src/styles/utilities.css` içindeki `u-*` yardımcı sınıfları (ör. `u-margin-top-8`). Adlar bildirimden türer, `!important` satır içi stilin önceliğini korur. Yeni sabit değer = yeni sınıf ekle.
2. **Sınırlı kümeler:** renk adı/ton için sınıf: `nc-ic tone-*`, `flag ch-*`, `modal mw-sm|mw-md`, `av sq`, `ta-left|center|right`.
3. **Çalışma zamanı değerleri** (renk, yüzde, px konum): `ui/dyn.ts`. `ref={dyn({ '--dv-w': pc(40) })}` + `className="dv-w"` (`src/styles/dyn.css`: `dv-bg dv-c dv-w dv-h dv-mb dv-l dv-t dv-fx dv-bcl`). Değer CSSOM ile (`element.style.setProperty`) bir CSS değişkenine yazılır; CSSOM yazımı `style-src`'yi ihlal etmez, HTML'e `style="..."` enjekte edilmez. Kendi `ref`i olan öğede `useDyn(ref, vars)`. Bileşenler `style` prop'u almaz: `Popover`/`Menu` `width`, `Card` `flush`, `Input/Select` `boxClassName`.

Üçüncü taraf:
- **@xyflow/react 13:** `<style>` enjekte etmez; düğüm/kenar/viewport konumu React `style` prop'u ile verilir ve React bunu CSSOM ile uygular (HTML dizgesi değil). Kendi CSS'i `style.css` dosyası olarak paketlenir. Sorun yok.
- **TipTap/ProseMirror:** `@tiptap/core` varsayılan olarak `<style>` etiketi enjekte eder (nonce olmadan CSP'ye takılır). Üç editörde `injectCSS: false`; aynı kurallar `src/styles/prosemirror.css`'te. ProseMirror öğe stillerini CSSOM ile yazar (sorun yok).
- Açık konu (kapsam dışı): `index.html` Google Fonts `<link>` kullanır; `style-src/font-src 'self'` ile uyumsuz, fontlar self-host edilmeli.
