import { useMemo, useState } from 'react'
import { Bell, Plus, Settings, Trash2, User } from 'lucide-react'
import { Link } from 'react-router-dom'
import { PageGuideButton } from '../features/tour/PageGuideButton'
import {
  Avatar, Button, Tour, type TourStep, IconButton, buttonClass, Card, Checkbox, Combobox, ConfirmDialog, CountBadge, DataTable, DatePicker, DateRange, DetailLayout, Drawer, EmptyState, ErrorState, FileInput, FilterBar, Input, Lozenge, Menu, Modal,
  PageHeader, Popover, Radio, Segmented, Select, Skeleton, TabPanel, Tabs, TagInput, Textarea, TimeField, TimeRange, Toggle, ToggleChip, Tooltip, applyFilter, emptyFilter, useFlags,
  type Column, type FilterSpec, type FilterState, type LozengeTone,
} from '../ui'
import { Burndown, HeatMatrix, LineChart, MiniDonut, ProgressRing, Sparkline, StackedBar, StatTile, useCountUp } from '../ui/charts'
import { useOverlays } from '../app/overlays'
import { usePreferences, MOTION_LABEL, THEME_LABEL, type Motion, type Theme } from '../app/preferences'

interface Row {
  id: string
  key: string
  title: string
  project: string
  status: 'Cevap bekliyor' | 'Karar' | 'Cevaplandı'
  date: string
}

const day = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString()
const ROWS: Row[] = [
  { id: '1', key: 'S-16', title: 'Yedekleme hedefi yerel disk mi, NAS mı?', project: 'Atlas Stok', status: 'Cevap bekliyor', date: day(0) },
  { id: '2', key: 'S-15', title: 'Müşteri portalında giriş e-posta mı, telefon mu?', project: 'Atlas Stok', status: 'Cevap bekliyor', date: day(0) },
  { id: '3', key: 'S-14', title: 'Ajanların Docker erişimi nasıl sınırlansın?', project: 'Atlas Stok', status: 'Cevap bekliyor', date: day(1) },
  { id: '4', key: 'S-9', title: 'Hesap silme 30 gün beklesin mi?', project: 'Güney Analiz', status: 'Karar', date: day(6) },
  { id: '5', key: 'S-8', title: 'Grafikler haftalık mı aylık mı?', project: 'Güney Analiz', status: 'Cevaplandı', date: day(9) },
  { id: '6', key: 'S-5', title: 'API kotası aşılınca ne olsun?', project: 'Kuzey Panel', status: 'Cevap bekliyor', date: day(12) },
]
const TONE: Record<Row['status'], LozengeTone> = { 'Cevap bekliyor': 'q', Karar: 'done', Cevaplandı: 'prog' }
const SPEC: FilterSpec<Row> = {
  search: (r) => `${r.key} ${r.title}`,
  facets: { status: (r) => r.status, project: (r) => r.project },
  date: (r) => r.date,
  fields: { title: (r) => r.title, project: (r) => r.project, status: (r) => r.status },
  quick: { open: (r) => r.status === 'Cevap bekliyor' },
}
const COLUMNS: Column<Row>[] = [
  { key: 'key', header: 'No', width: 80, sortValue: (r) => r.key, render: (r) => <span className="mono subtle">{r.key}</span> },
  { key: 'title', header: 'Soru', sortValue: (r) => r.title },
  { key: 'project', header: 'Proje', sortValue: (r) => r.project, hideOnSmall: true },
  { key: 'status', header: 'Durum', sortValue: (r) => r.status, render: (r) => <Lozenge tone={TONE[r.status]}>{r.status}</Lozenge> },
  { key: 'date', header: 'Tarih', sortValue: (r) => r.date, render: (r) => new Date(r.date).toLocaleDateString('tr-TR') },
]

const DEMO_STEPS: TourStep[] = [
  { id: 'a', title: 'Ortada kart', body: 'Hedef verilmeyen adım ekranın ortasında gösterilir.' },
  { id: 'b', target: '#k-tour-hedef', title: 'Hedef vurgusu', body: 'Hedef öğe aydınlık kalır, çevresi kararır; kart yanında durur.', does: 'Adımları ileri/geri gez.' },
  { id: 'c', target: '#yok-boyle-bir-sey', title: 'Hedef bulunamadı', body: 'Seçici eşleşmezse (ör. mobilde kapalı menü) kart ortada gösterilir.' },
]

function TourDemo() {
  const [open, setOpen] = useState(false)
  return (
    <div className="u-flex-wrap-gap-8">
      <Button id="k-tour-hedef" onClick={() => setOpen(true)}>Turu dene</Button>
      <span>Sayfa "?" açıklaması: <PageGuideButton id="pano" /></span>
      <Tour steps={DEMO_STEPS} open={open} onClose={() => setOpen(false)} />
    </div>
  )
}

function Section({ id, title, lead, children }: { id: string; title: string; lead?: string; children: React.ReactNode }) {
  return (
    <section aria-labelledby={`k-${id}`} className="u-margin-top-40">
      <h2 id={`k-${id}`}>{title}</h2>
      {lead && <p className="lead">{lead}</p>}
      {children}
    </section>
  )
}

/** useCountUp: düğmeye basınca hedef değişir, sayı oradan akar (hareket kapalıyken hemen). */
function CountUpDemo() {
  const [n, setN] = useState(120)
  const v = useCountUp(n)
  return (
    <div className="cht-tile cht-t-brand">
      <span className="cht-tile-n tnum">{v}</span>
      <span className="cht-tile-l">useCountUp</span>
      <Button size="sm" onClick={() => setN((x) => (x === 120 ? 480 : 120))}>Değeri değiştir</Button>
    </div>
  )
}

/** Geliştirici için tek sayfa: tüm ortak bileşenler. Rota: /_kit */
export function KitPage() {
  const { push, lifeSeconds, setLife } = useFlags()
  const { openNotifications, setPalette } = useOverlays()
  const { theme, setTheme, motion, setMotion } = usePreferences()

  const [tab, setTab] = useState('a')
  const [qs, setQs] = useState('23:00')
  const [qe, setQe] = useState('07:00')
  const [tm, setTm] = useState('09:30')
  const [modal, setModal] = useState<'sm' | 'md' | 'sign' | 'danger' | null>(null)
  const [drawer, setDrawer] = useState(false)
  const [filter, setFilter] = useState<FilterState>(emptyFilter())
  const [tags, setTags] = useState(['güvenlik', 'docker'])
  const [seg, setSeg] = useState('normal')
  const [on, setOn] = useState(true)
  const [state, setState] = useState<'ok' | 'loading' | 'empty' | 'error'>('ok')
  const [text, setText] = useState('')
  const [email, setEmail] = useState('ceo@')
  const [file, setFile] = useState<File | null>(null)
  const [chips, setChips] = useState<string[]>(['soru'])
  const [city, setCity] = useState('Europe/Istanbul')
  const [range, setRange] = useState({ from: '', to: '' })

  const filtered = useMemo(() => applyFilter(ROWS, filter, SPEC), [filter])
  const facets = useMemo(
    () => [
      { key: 'status', label: 'Durum', options: ['Cevap bekliyor', 'Karar', 'Cevaplandı'].map((v) => ({ value: v, count: ROWS.filter((r) => r.status === v).length })) },
      { key: 'project', label: 'Proje', options: [...new Set(ROWS.map((r) => r.project))].map((v) => ({ value: v, count: ROWS.filter((r) => r.project === v).length })) },
    ],
    [],
  )
  const rows = state === 'ok' ? filtered : []

  return (
    <>
      <PageHeader crumbs={[{ label: 'Geliştirici' }, { label: 'Bileşen kitabı' }]} title="Bileşen kitabı" meta={<Lozenge tone="prog">/_kit</Lozenge>} description="src/ui altındaki tüm ortak bileşenler. Props ve örnekler: src/ui/README.md." />

      <Section id="btn" title="Düğme, rozet, avatar">
        <Card>
          <div className="row u-flex-wrap-wrap">
            <Button>İkincil</Button>
            <Button variant="primary">Birincil</Button>
            <Button variant="primary">İmzala</Button>
            <Button variant="danger">Sil</Button>
            <Button variant="ghost">Zeminsiz</Button>
            <Button variant="link">Bağlantı</Button>
            <Button loading>Yükleniyor</Button>
            <Button variant="primary" loading>Kaydediliyor</Button>
            <Button disabled>Devre dışı</Button>
            <Button variant="primary" disabled>Devre dışı</Button>
            <Button variant="danger" disabled>Devre dışı</Button>
          </div>
          <div className="row u-flex-wrap-wrap">
            <Button size="sm">Küçük 28</Button>
            <Button>Orta 36</Button>
            <Button size="lg">Büyük 44</Button>
            <Button size="sm" variant="primary">Küçük</Button>
            <Button size="lg" variant="primary">Büyük</Button>
            <Link className={buttonClass({ variant: 'link' })} to="/_kit">Gezinme bağlantısı</Link>
            <Link className={buttonClass()} to="/_kit">Bağlantı düğme</Link>
          </div>
          <div className="row u-flex-wrap-wrap">
            <IconButton aria-label="Ayarlar"><Settings size={16} strokeWidth={1.75} aria-hidden="true" /></IconButton>
            <IconButton size="sm" aria-label="Ayarlar (küçük)"><Settings size={14} strokeWidth={1.75} aria-hidden="true" /></IconButton>
            <IconButton size="lg" variant="secondary" aria-label="Ayarlar (büyük)"><Settings size={18} strokeWidth={1.75} aria-hidden="true" /></IconButton>
            <IconButton variant="danger" aria-label="Sil" title="Sil"><Settings size={16} strokeWidth={1.75} aria-hidden="true" /></IconButton>
            <IconButton loading aria-label="Yükleniyor"><Settings size={16} strokeWidth={1.75} aria-hidden="true" /></IconButton>
            <IconButton disabled aria-label="Devre dışı"><Settings size={16} strokeWidth={1.75} aria-hidden="true" /></IconButton>
          </div>
          <div className="sep" />
          <div className="row u-flex-wrap-wrap">
            <Lozenge>Yapılacak</Lozenge><Lozenge tone="prog">Devam ediyor</Lozenge><Lozenge tone="done">Tamam</Lozenge><Lozenge tone="warn">İmza bekliyor</Lozenge><Lozenge tone="err">Hata</Lozenge><Lozenge tone="q">Soru</Lozenge>
            <CountBadge value={3} tone="q" /><CountBadge value={1} tone="w" /><CountBadge value={5} tone="e" /><CountBadge value={12} tone="n" />
            <Avatar label="BA" color="var(--teal)" title="business-analyst" /><Avatar label="SEC" color="var(--warning)" size="sm" /><Avatar label="TT" color="var(--teal)" shape="square" size="sm" />
            <Tooltip label="İpucu metni"><Button size="sm">Üzerine gelin</Button></Tooltip>
          </div>
        </Card>
      </Section>

      <Section id="tabs" title="Sekmeler, menü, popover">
        <Card>
          <Tabs aria-label="Örnek sekmeler" idPrefix="kit" value={tab} onChange={setTab} items={[{ id: 'a', label: 'Ayrıntı' }, { id: 'b', label: 'Etkinlik', count: 3, countTone: 'q' }, { id: 'c', label: 'Kanıt' }]} />
          <div className="u-padding-12-0">
            <TabPanel idPrefix="kit" id="a" value={tab}>Ayrıntı içeriği</TabPanel>
            <TabPanel idPrefix="kit" id="b" value={tab}>Etkinlik içeriği</TabPanel>
            <TabPanel idPrefix="kit" id="c" value={tab}>Kanıt içeriği</TabPanel>
          </div>
          <div className="row u-flex-wrap-wrap">
            <Menu
              label="Örnek menü"
              items={[
                { type: 'header', id: 'h', label: 'Eylemler' },
                { id: 'a', label: 'Kullanıcı', icon: User, onSelect: () => push({ channel: 'bildirim', title: 'Kullanıcı seçildi' }) },
                { id: 'b', label: 'Ayarlar', icon: Settings, hint: <kbd>G S</kbd>, onSelect: () => undefined },
                { type: 'separator', id: 's' },
                { id: 'c', label: 'Sil', icon: Trash2, danger: true, onSelect: () => undefined },
              ]}
              trigger={(p) => <Button {...p}>Menü</Button>}
            />
            <Popover label="Örnek popover" trigger={(p) => <Button {...p}>Popover</Button>} className="u-width-260_padding-12">
              {({ close }) => (<div><p className="u-margin-0-0-8">Serbest içerik. Esc ya da dışarı tıklama kapatır.</p><Button size="sm" onClick={close}>Kapat</Button></div>)}
            </Popover>
          </div>
        </Card>
      </Section>

      <Section id="overlay" title="Modal, çekmece, flag, bildirim merkezi, palet">
        <div className="grid g3">
          <Card><h4>Modal</h4><div className="row u-flex-wrap-wrap_margin-top-8"><Button size="sm" onClick={() => setModal('sm')}>Küçük</Button><Button size="sm" onClick={() => setModal('md')}>Orta</Button><Button size="sm" variant="primary" onClick={() => setModal('sign')}>İmza</Button><Button size="sm" variant="danger" onClick={() => setModal('danger')}>Tehlikeli</Button></div></Card>
          <Card><h4>Çekmece</h4><div className="u-margin-top-8"><Button size="sm" onClick={() => setDrawer(true)}>Aç</Button></div></Card>
          <Card><h4>Bildirim merkezi / palet / hızlı istek</h4><div className="row u-flex-wrap-wrap_margin-top-8"><Button size="sm" onClick={() => openNotifications('all')}><Bell size={14} strokeWidth={1.75} aria-hidden="true" />Merkez</Button><Button size="sm" onClick={() => setPalette(true)}>⌘K</Button></div></Card>
        </div>
        <Card className="u-margin-top-12">
          <h4>Flag</h4>
          <p className="subtle small">En fazla 3 yığın · normal {lifeSeconds} sn · acil kapanmaz · 10 sn içinde aynı iş "+n" olur.</p>
          <div className="row u-flex-wrap-wrap">
            <Button size="sm" onClick={() => push({ channel: 'soru', title: 'Yeni soru · S-16', description: 'business-analyst müşteri portalı girişini soruyor.', actions: [{ label: 'Cevapla' }, { label: 'Sonra' }] })}>Soru</Button>
            <Button size="sm" onClick={() => push({ channel: 'onay', title: 'İmza bekliyor · spec-0004 v1.2', description: 'Tüm kapılar geçti.', actions: [{ label: 'İmzala' }, { label: 'Aç' }] })}>Onay (acil)</Button>
            <Button size="sm" onClick={() => push({ channel: 'bildirim', title: 'QA geçti · SRI-42', description: '18/18 kabul ölçütü kanıtlandı.' })}>Bilgi</Button>
            <Button size="sm" onClick={() => push({ channel: 'basari', title: 'Kaydedildi', actions: [{ label: 'Geri al' }] })}>Başarı</Button>
            <Button size="sm" onClick={() => push({ channel: 'hata', title: 'CI düştü · SRI-51', description: '2 test başarısız.' })}>Hata (acil)</Button>
            <Button size="sm" onClick={() => { for (let i = 0; i < 3; i++) push({ channel: 'bildirim', title: 'Aynı iş' }) }}>Gruplama</Button>
            <Segmented aria-label="Flag süresi" value={String(lifeSeconds)} onChange={(v) => setLife(Number(v))} options={[{ value: '5', label: '5 sn' }, { value: '8', label: '8 sn' }, { value: '15', label: '15 sn' }]} />
          </div>
        </Card>
      </Section>

      <Section id="form" title="Girdiler" lead="Etiket üstte, yardım altta, hata kırmızı ikonla. Doğrulama alandan çıkınca yapılır.">
        <div className="grid g2">
          <Card className="u-display-grid_gap-16">
            <Input label="Başlık" required help="Kısa ve eyleme dönük." defaultValue="Müşteri portalı girişi" />
            <Input label="E-posta" icon={<User className="i" size={16} strokeWidth={1.75} aria-hidden="true" />} value={email} onChange={(e) => setEmail(e.target.value)} error={email.includes('@') && email.split('@')[1] ? undefined : 'Geçerli bir e-posta girin.'} ok={email.split('@')[1] ? 'Geçerli.' : undefined} />
            <Input label="Devre dışı" disabled value="Yalnız okunur" readOnly />
            <Textarea label="Açıklama" placeholder="Ne istendiğini birkaç cümleyle yazın" maxLength={500} counter value={text} onChange={(e) => setText(e.target.value)} />
          </Card>
          <Card className="u-display-grid_gap-16">
            <Select label="Faz" options={[{ value: 'f1', label: 'F1 Stabilizasyon' }, { value: 'f2', label: 'F2 Müşteri portalı' }]} />
            <TagInput label="Etiketler" value={tags} onChange={setTags} />
            <div className="grid u-grid-template-columns-1fr-1fr_gap-12">
              <DatePicker label="Bitiş tarihi" defaultValue="2026-11-30" />
              <Input label="Tahmin (saat)" type="number" min={0} defaultValue={4} />
            </div>
            <TimeField label="Hatırlatma saati" value={tm} onChange={setTm} />
            <TimeRange label="Sessiz saatler" name="Sessiz saat" start={qs} end={qe} onStartChange={setQs} onEndChange={setQe} />
            <div className="field"><label id="kit-pri">Öncelik</label><Segmented aria-label="Öncelik" value={seg} onChange={setSeg} options={[{ value: 'low', label: 'Düşük' }, { value: 'normal', label: 'Normal' }, { value: 'high', label: 'Yüksek' }, { value: 'urgent', label: 'Acil' }]} /></div>
            <div className="grid u-grid-template-columns-1fr-1fr_gap-4-12">
              <Checkbox label="Müşteriye açık" defaultChecked />
              <Checkbox label="Kısmen seçili" indeterminate />
              <Radio name="kit-r" label="Spec'e bağla" defaultChecked />
              <Radio name="kit-r" label="Bağımsız görev" />
              <Toggle label="Otomatik iş alımı" checked={on} onChange={setOn} />
            </div>
          </Card>
        </div>
      </Section>

      <Section id="list" title="Filtre ve tablo" lead="Her listede aynı çift: FilterBar + DataTable. Durum adrese yazılacaksa useUrlFilter kullanın.">
        <Card>
          <FilterBar
            value={filter}
            onChange={setFilter}
            facets={facets}
            quick={[{ key: 'open', label: 'Beni bekleyen', icon: User }]}
            dateFilter
            advancedFields={[{ key: 'title', label: 'Soru' }, { key: 'project', label: 'Proje' }, { key: 'status', label: 'Durum' }]}
            views={[{ id: 'all', label: 'Tümü', state: emptyFilter() }, { id: 'open', label: 'Açık sorular', pinned: true, state: { ...emptyFilter(), facets: { status: ['Cevap bekliyor'] } } }]}
            onSaveView={() => push({ channel: 'basari', title: 'Görünüm kaydedildi' })}
          />
          <div className="row u-margin-12-0">
            <span className="subtle small">Durum:</span>
            <Segmented aria-label="Tablo durumu" value={state} onChange={setState} options={[{ value: 'ok', label: 'Veri' }, { value: 'loading', label: 'Yükleniyor' }, { value: 'empty', label: 'Boş' }, { value: 'error', label: 'Hata' }]} />
          </div>
          <DataTable
            caption="Örnek soru listesi"
            columns={COLUMNS}
            rows={state === 'empty' ? [] : rows}
            getRowId={(r) => r.id}
            loading={state === 'loading'}
            error={state === 'error' ? 'Sunucuya ulaşılamadı. Biraz sonra yeniden deneyin.' : undefined}
            onRetry={() => setState('ok')}
            selectable
            defaultSort={{ key: 'date', dir: 'desc' }}
            totalCount={ROWS.length}
            pageSizeKey="kit"
            onRowClick={(r) => push({ channel: 'bildirim', title: `${r.key} açıldı` })}
            empty={<EmptyState title="Bu filtreyle sonuç yok" description="Filtreleri gevşetin ya da hepsini temizleyin." action={<Button size="sm" onClick={() => setFilter(emptyFilter())}>Temizle</Button>} />}
          />
        </Card>
      </Section>

      <Section id="extra" title="Dosya, çip, aranabilir seçim, tarih aralığı" lead="Çıplak input/select/textarea yasak (ESLint); bunlar ui içinden gelir.">
        <div className="grid g2">
          <Card><FileInput label="Taşıma paketi" accept=".tabtab" maxBytes={50_000_000} value={file} onChange={setFile} help="Sürükleyip bırakın ya da seçin." /></Card>
          <Card>
            <div className="row u-flex-wrap-wrap" role="group" aria-label="Tür süzgeci">
              {['soru', 'karar', 'spec'].map((c) => (
                <ToggleChip key={c} pressed={chips.includes(c)} onPressedChange={(on) => setChips((cur) => (on ? [...cur, c] : cur.filter((x) => x !== c)))}>{c}</ToggleChip>
              ))}
            </div>
            <div className="u-margin-top-12">
              <Combobox label="Saat dilimi" value={city} onChange={setCity} options={['Europe/Istanbul', 'Europe/London', 'America/New_York', 'Asia/Tokyo', 'UTC'].map((z) => ({ value: z, label: z }))} />
            </div>
          </Card>
          <Card><DateRange from={range.from} to={range.to} onChange={setRange} /></Card>
          <Card><ErrorState description="Liste yüklenemedi; bağlantınızı kontrol edin." onRetry={() => push({ title: 'Yeniden deneniyor', channel: 'bildirim' })} /></Card>
        </div>
      </Section>

      <Section id="states" title="Boş durum, iskelet, detay düzeni">
        <div className="grid g2">
          <Card><EmptyState title="Henüz soru yok" description="Ajanlar soru açınca burada görünür." action={<Button size="sm"><Plus size={14} strokeWidth={1.75} aria-hidden="true" />Hızlı istek</Button>} /></Card>
          <Card><Skeleton lines={3} height={16} /></Card>
        </div>
        <Card className="u-margin-top-12">
          <DetailLayout
            header={{ crumbs: [{ label: 'Atlas Stok' }, { label: 'Sorular' }, { label: 'S-14' }], title: 'Ajanların Docker erişimi nasıl sınırlansın?', meta: <Lozenge tone="q">Cevap bekliyor</Lozenge> }}
            actions={<Card><h4>Cevapla</h4><p className="subtle small">Eylem paneli: sağda sabit, mobilde altta.</p><Button variant="primary">Cevapla</Button></Card>}
            links={<span className="subtle">spec-0004 → SRI-43</span>}
            comments={<span className="subtle">Henüz yorum yok.</span>}
          >
            <p>Anlatım gövdesi: bağlam, seçeneklerin artı/eksisi, diyagram.</p>
          </DetailLayout>
        </Card>
      </Section>

      <Section id="grafik" title="Grafikler" lead="Bağımlılıksız SVG; token renkleri, light/dark, çizim animasyonu. Her grafik role=img ve özet aria-label taşır.">
        <div className="cht-grid kit-charts">
          <Card>
            <h4>ProgressRing</h4>
            <div className="row u-flex-wrap-wrap_gap-24"><ProgressRing value={72} label="Faz ilerleme" /><ProgressRing value={100} size={64} stroke={6} label="Tamamlanan" /><ProgressRing value={18} size={36} stroke={4} tone="warning" text={false} label="Gecikmiş" /></div>
          </Card>
          <Card>
            <h4>Sparkline</h4>
            <div className="row u-flex-wrap-wrap_gap-24"><Sparkline values={[2, 4, 3, 7, 6, 9, 8]} label="Son 7 gün etkinlik" /><Sparkline values={[9, 7, 8, 4, 5, 2]} tone="danger" label="Azalan" width={120} height={32} /><Sparkline values={[1]} label="Boş" /></div>
          </Card>
          <Card>
            <h4>StackedBar</h4>
            <StackedBar label="Teslim durumları" segments={[{ label: 'Teslim edildi', value: 12, tone: 'success' }, { label: 'İncelemede', value: 4, tone: 'info' }, { label: 'Planlandı', value: 6, tone: 'neutral' }, { label: 'Başarısız', value: 1, tone: 'danger' }]} />
          </Card>
          <Card>
            <h4>MiniDonut</h4>
            <MiniDonut label="CI sonuçları" caption="CI" legend segments={[{ label: 'Geçti', value: 9, tone: 'success' }, { label: 'Kaldı', value: 2, tone: 'danger' }, { label: 'Çalışıyor', value: 1, tone: 'info' }]} />
          </Card>
          <Card>
            <h4>Burndown / LineChart</h4>
            <Burndown total={12} labels={['1 Kas', '2 Kas', '3 Kas', '4 Kas', '5 Kas', '6 Kas', '7 Kas']} remaining={[12, 11, 9, 9, 6, null, null]} />
          </Card>
          <Card>
            <h4>LineChart (çok seri)</h4>
            <LineChart label="Haftalık akış" labels={['H1', 'H2', 'H3', 'H4', 'H5']} series={[{ name: 'Açılan', values: [4, 6, 5, 8, 7], tone: 'purple' }, { name: 'Biten', values: [2, 4, 5, 6, 8], tone: 'success' }]} />
          </Card>
          <Card>
            <h4>HeatMatrix</h4>
            <HeatMatrix items={[{ probability: 5, impact: 4 }, { probability: 4, impact: 4 }, { probability: 2, impact: 3 }, { probability: 2, impact: 3 }, { probability: 1, impact: 1 }]} />
          </Card>
          <Card>
            <h4>Boş durum</h4>
            <StackedBar label="Boş" segments={[]} empty="Henüz teslim yok." />
          </Card>
        </div>
        <div className="kit-tiles u-margin-top-12">
          <StatTile label="Açık sorular" value={14} tone="teal" delta={3} goodWhen="down" hint="son 7 gün" series={[3, 5, 4, 8, 7, 11, 14]} />
          <StatTile label="Biten iş" value={42} tone="success" delta={9} hint="bu hafta" series={[2, 3, 3, 6, 5, 8, 9]} />
          <StatTile label="Geciken" value={0} tone="danger" />
          <CountUpDemo />
        </div>
      </Section>

      <Section id="tour" title="Başlangıç turu" lead="Hedefi spotlight ile vurgular; hedef yoksa ortada kart. ←/→ gezinir, Esc atlar.">
        <TourDemo />
      </Section>
      <Section id="pref" title="Tema ve hareket">
        <Card>
          <div className="row u-flex-wrap-wrap_gap-24">
            <Segmented<Theme> aria-label="Tema" value={theme} onChange={setTheme} options={(['light', 'system', 'dark'] as Theme[]).map((t) => ({ value: t, label: THEME_LABEL[t] }))} />
            <Segmented<Motion> aria-label="Hareket seviyesi" value={motion} onChange={setMotion} options={(['full', 'reduced', 'off'] as Motion[]).map((m) => ({ value: m, label: MOTION_LABEL[m] }))} />
          </div>
        </Card>
      </Section>

      <Modal open={modal === 'sm'} onClose={() => setModal(null)} title="Görev duraklatılsın mı?" size="sm" footer={<><Button variant="ghost" onClick={() => setModal(null)}>Vazgeç</Button><Button variant="danger" onClick={() => setModal(null)}>Duraklat</Button></>}>
        <p className="subtle u-margin-0">SRI-51 üzerinde çalışan react-engineer durur.</p>
      </Modal>
      <Modal open={modal === 'md'} onClose={() => setModal(null)} title="Yeni görev" size="md" closeButton footer={<><Button variant="ghost" onClick={() => setModal(null)}>Vazgeç</Button><Button variant="primary" onClick={() => setModal(null)}>Oluştur</Button></>}>
        <Input label="Başlık" required />
      </Modal>
      <ConfirmDialog open={modal === 'sign'} onClose={() => setModal(null)} tone="warn" title="spec-0004 v1.2'yi imzala" description="İmza bu sürüme bağlanır. Spec değişirse yeniden imza istenir." confirmLabel="Passkey ile imzala" onConfirm={() => { setModal(null); push({ channel: 'basari', title: 'İmzalandı · spec-0004 v1.2' }) }} />
      <ConfirmDialog open={modal === 'danger'} onClose={() => setModal(null)} tone="danger" title="Proje kalıcı olarak silinsin mi?" description={<>Güney Analiz ve içindeki 214 kayıt silinir. <b>Bu işlem geri alınamaz.</b></>} confirmLabel="Kalıcı sil" typeToConfirm="Güney Analiz" onConfirm={() => setModal(null)} />
      <Drawer open={drawer} onClose={() => setDrawer(false)} title="SRI-51 · Giriş ekranı hata durumları">
        <p className="subtle">Liste arkada görünür kalır; çekmece kapanınca yer değişmez.</p>
      </Drawer>
    </>
  )
}
