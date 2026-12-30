import type { Cycle, Issue, IssueActivity, IssueComment, IssueState, IssueStatus, Label, Module, Priority, RelationType, StateGroup } from '@tabtab/domain'
import { legacyTasks, phases, projects, type LegacyTask } from './core'
import { ago, base, day } from './util'

/* ---------- iş akışı durumları (proje başına aynı yedi durum) ---------- */

const STATE_DEFS: Array<{ slug: IssueStatus; name: string; group: StateGroup; color: string }> = [
  { slug: 'backlog', name: 'Backlog', group: 'backlog', color: '#8590A2' },
  { slug: 'blocked', name: 'Spec/imza bekliyor', group: 'unstarted', color: '#A54800' },
  { slug: 'todo', name: 'Yapılacak', group: 'unstarted', color: '#626F86' },
  { slug: 'doing', name: 'Devam ediyor', group: 'started', color: '#0C66E4' },
  { slug: 'review', name: 'İncelemede', group: 'started', color: '#5E4DB2' },
  { slug: 'done', name: 'Tamam', group: 'completed', color: '#1F845A' },
  { slug: 'canceled', name: 'İptal', group: 'canceled', color: '#C9372C' },
]

export const issueStates: IssueState[] = projects.flatMap((p) => STATE_DEFS.map((d, order) => ({ id: `${p.id}-${d.slug}`, projectId: p.id, order, ...d })))

/* ---------- etiketler ---------- */

const LABEL_DEFS: Array<[string, string, string]> = [
  ['bug', 'Hata', '#C9372C'],
  ['feature', 'Özellik', '#0C66E4'],
  ['security', 'Güvenlik', '#A54800'],
  ['design', 'Tasarım', '#943D73'],
  ['docs', 'Belge', '#626F86'],
  ['debt', 'Teknik borç', '#7F5F01'],
  ['ops', 'Operasyon', '#206A83'],
]

export const labels: Label[] = projects.flatMap((p) => LABEL_DEFS.map(([k, name, color]) => ({ id: `${p.id}-l-${k}`, projectId: p.id, name, color })))

/* ---------- cycle'lar (haftalık dilim): tamamlanan, aktif, yaklaşan ---------- */

export const cycles: Cycle[] = projects.flatMap((p) => [
  { id: `${p.id}-c1`, projectId: p.id, name: 'Cycle 1', description: 'Geçen haftanın dilimi.', start: day(-10), end: day(-4), status: 'completed' as const },
  { id: `${p.id}-c2`, projectId: p.id, name: 'Cycle 2', description: 'Bu haftanın dilimi.', start: day(-3), end: day(3), status: 'active' as const },
  { id: `${p.id}-c3`, projectId: p.id, name: 'Cycle 3', description: 'Gelecek haftanın dilimi.', start: day(4), end: day(10), status: 'upcoming' as const },
])

/* ---------- modüller = fazlar ---------- */

const MODULE_LEAD: Record<string, string> = { sr: 'software-architect', ia: 'business-analyst', tw: 'software-architect', tt: 'react-engineer' }

export const modules: Module[] = phases.map((f) => ({
  id: `m-${f.id}`,
  projectId: f.projectId,
  name: f.title,
  description: f.customerSummary,
  phaseId: f.id,
  lead: MODULE_LEAD[f.projectId] ?? null,
  start: f.start,
  end: f.end,
  status: f.status,
}))

/* ---------- işler ---------- */

const PROJECT_KEY: Record<string, string> = Object.fromEntries(projects.map((p) => [p.id, p.key]))
const nextSeq: Record<string, number> = {}
for (const t of legacyTasks) nextSeq[t.projectId] = Math.max(nextSeq[t.projectId] ?? 0, Number(/(\d+)$/.exec(t.key)?.[1] ?? 0))
const takeSeq = (projectId: string) => (nextSeq[projectId] = (nextSeq[projectId] ?? 0) + 1)

const PRIORITY: Record<LegacyTask['priority'], Priority> = { low: 'low', normal: 'medium', high: 'high', urgent: 'urgent' }

function cycleFor(projectId: string, status: IssueStatus, due: string | null): string | null {
  if (status === 'backlog' || status === 'canceled' || !due) return status === 'done' ? `${projectId}-c1` : null
  const d = (new Date(due).getTime() - new Date(day(0)).getTime()) / 86_400_000
  if (d < -3) return `${projectId}-c1`
  if (d <= 3) return `${projectId}-c2`
  if (d <= 10) return `${projectId}-c3`
  return null
}

function labelsFor(projectId: string, title: string): string[] {
  const t = title.toLocaleLowerCase('tr')
  const out: string[] = []
  const add = (k: string) => out.push(`${projectId}-l-${k}`)
  if (/hata|düzelt|çökme|kota aşım/.test(t)) add('bug')
  if (/oturum|parola|giriş|gizli|docker|allowlist|izin|silme|güvenlik|sınırlama|çıkış kural/.test(t)) add('security')
  if (/ekran|şablon|bileşen|grafik|seçici|tasarım|panolar|pdf/.test(t)) add('design')
  if (/yedek|ci |dağıtım|konteyner|kök dosya|betiği|ağ erişimi/.test(t)) add('ops')
  if (/belge|rapor e-posta|şeması|taslak/.test(t)) add('docs')
  if (/yeniden düzen|refactor|temizlik|borç/.test(t)) add('debt')
  if (!out.length || /sayaç|akış|tablo|kuyruk|seçici|e-posta|iskelet|kabuk|liste/.test(t)) add('feature')
  return [...new Set(out)].slice(0, 2)
}

const AGENTS = ['business-analyst', 'software-architect', 'qa-engineer', 'appsec', 'react-engineer', 'devops-sre']
const COMMENT_TEXTS = [
  'Kabul ölçütlerini spec ile karşılaştırdım, eksik yok.',
  'Bu iş için ek bir karar gerekmiyor, ilerliyorum.',
  'Testler yerelde geçiyor; CI sonucunu bekliyorum.',
  'Kapsam dar tutuldu; ikinci adım ayrı iş olarak açılacak.',
  'Müşteriye görünen metni sadeleştirdim.',
  'Takıldığım nokta var, aşağıdaki ilişkiye bakın.',
]

interface Draft {
  key: string
  projectId: string
  title: string
  status: IssueStatus
  priority: Priority
  assignees: string[]
  estimate: number
  startDate: string | null
  dueDate: string | null
  phaseId: string | null
  workPackageId: string | null
  specRef: string | null
  visibility: 'customer' | 'internal'
  parentId: string | null
  description: string
  extraLabels?: string[]
  links?: { from: string[]; to: string[] }
}

const drafts: Draft[] = []

/** 1) Mevcut 25 görev. */
for (const t of legacyTasks) {
  drafts.push({
    key: t.key,
    projectId: t.projectId,
    title: t.title,
    status: t.status,
    priority: PRIORITY[t.priority],
    assignees: t.assigneeId ? [t.assigneeId] : [],
    estimate: t.estimateHours,
    startDate: t.start,
    dueDate: t.due,
    phaseId: t.phaseId,
    workPackageId: t.workPackageId,
    specRef: t.specRef,
    visibility: t.visibility,
    parentId: null,
    description: t.specRef ? `## Amaç\n\n${t.title}.\n\n## Kapsam\n\n- Bağlı madde: ${t.specRef}\n- Kabul ölçütleri spec'te yazılıdır.` : `## Amaç\n\n${t.title}.\n\nBu iş için ayrı bir spec maddesi yok; kapsam küçük.`,
    links: t.links,
  })
}

/** 2) Eski kontrol listeleri alt işe dönüşür. */
for (const t of legacyTasks) {
  for (const s of t.subtasks) {
    drafts.push({
      key: `${PROJECT_KEY[t.projectId]}-${takeSeq(t.projectId)}`,
      projectId: t.projectId,
      title: s.title,
      status: s.done ? 'done' : t.status === 'blocked' ? 'blocked' : 'todo',
      priority: PRIORITY[t.priority],
      assignees: t.assigneeId ? [t.assigneeId] : [],
      estimate: Math.max(1, Math.round(t.estimateHours / (t.subtasks.length + 1))),
      startDate: t.start,
      dueDate: t.due,
      phaseId: t.phaseId,
      workPackageId: t.workPackageId,
      specRef: t.specRef,
      visibility: t.visibility,
      parentId: t.id,
      description: `${t.key} altındaki adım: ${s.title}.`,
    })
  }
}

/** 3) Yeni işler: [proje, başlık, durum, öncelik, atanan, tahmin, başlangıç, bitiş, faz, iş paketi, görünürlük, açıklama] */
type Extra = [string, string, IssueStatus, Priority, string | null, number, number | null, number | null, string | null, string | null, ('customer' | 'internal')?, string?]
const extras: Extra[] = [
  ['sr', 'Yedekten geri dönüş tatbikatı', 'todo', 'high', 'devops-sre', 6, 2, 9, 'sr-f1', null, 'internal', 'Yedeği temiz bir makinede geri yükle, süreyi ölç (hedef 30 dk).'],
  ['sr', 'Yedek hedefi için NAS denemesi', 'backlog', 'medium', null, 8, null, null, 'sr-f1', null, 'internal', 'S-16 cevabına bağlı; karar çıkmadan başlanmaz.'],
  ['sr', 'Oturum günlüğü: başarısız giriş kayıtları', 'doing', 'medium', 'react-engineer', 4, -2, 3, 'sr-f1', 'sr-wp2', 'internal', 'Denemeler günlüğe yazılır; IP ve zaman damgası tutulur.'],
  ['sr', 'Güvenlik başlıkları (CSP, HSTS) ayarı', 'review', 'high', 'appsec', 3, -4, 0, 'sr-f1', null, 'internal', 'Yanıt başlıkları gözden geçirilir; CSP raporlama modunda açılır.'],
  ['sr', 'Eski oturum tablosu temizliği', 'canceled', 'low', null, 2, null, null, 'sr-f1', 'sr-wp2', 'internal', 'Oturum yenileme kuralları değişince gereksiz kaldı.'],
  ['sr', 'Portal: sipariş listesi taslağı', 'backlog', 'medium', 'business-analyst', 8, null, null, 'sr-f2', 'sr-wp3', 'customer', 'Müşteri kendi siparişlerini listeler; durum anlık görünür.'],
  ['sr', 'Portal: sipariş durumu bildirimi', 'backlog', 'low', null, 6, null, null, 'sr-f2', 'sr-wp3', 'customer', 'Durum değişince müşteriye e-posta gider.'],
  ['sr', 'Konteyner imajı güvenlik taraması', 'todo', 'medium', 'devops-sre', 4, 1, 7, 'sr-f1', 'sr-wp1', 'internal', 'CI içinde imaj taranır; yüksek bulgu derlemeyi durdurur.'],
  ['sr', 'Giriş ekranı erişilebilirlik denetimi', 'todo', 'medium', 'qa-engineer', 3, 3, 8, 'sr-f1', 'sr-wp2', 'customer', 'Klavye ve ekran okuyucu ile giriş akışı denenir.'],
  ['sr', 'Parola politikası metinleri', 'done', 'low', 'business-analyst', 2, -11, -9, 'sr-f1', 'sr-wp2', 'customer', 'Minimum uzunluk ve ipucu metinleri sadeleştirildi.'],
  ['ia', 'Rapor yorum metinleri (sayı değil yorum)', 'doing', 'medium', 'business-analyst', 6, -3, 4, 'ia-f2', 'ia-wp1', 'customer', 'Her grafiğin altına bir cümlelik yorum üretilir.'],
  ['ia', 'Haftalık rapor önizleme sayfası', 'todo', 'medium', 'react-engineer', 5, 2, 9, 'ia-f2', 'ia-wp1', 'customer', 'Gönderimden önce raporun tarayıcıda önizlemesi.'],
  ['ia', 'Veri toplama hata yeniden denemesi', 'done', 'high', 'software-architect', 5, -20, -15, 'ia-f1', null, 'internal', 'Instagram yanıtı 429 verince artan beklemeyle yeniden dene.'],
  ['ia', 'Rapor üretim süresi ölçümü', 'review', 'low', 'qa-engineer', 3, -5, 0, 'ia-f2', null, 'internal', 'Hedef: 2 dakikanın altı. Ölçüm betiği ve sonuç tablosu.'],
  ['ia', 'Hesap silme: geri alma ekranı', 'backlog', 'low', null, 4, null, null, 'ia-f2', null, 'customer', '30 gün içinde silmeyi geri alma ekranı.'],
  ['ia', 'Aylık rapor şablonu', 'backlog', 'medium', null, 8, null, null, 'ia-f2', 'ia-wp1', 'customer', 'Haftalık şablonun aylık özet sürümü.'],
  ['tw', 'Kota göstergesini panoya ekle', 'todo', 'high', 'react-engineer', 4, 2, 8, 'tw-f1', 'tw-wp1', 'customer', 'Kalan kota her zaman görünür (amaç ilkesi).'],
  ['tw', 'Maliyet bütçe uyarısı', 'backlog', 'medium', null, 5, null, null, 'tw-f1', null, 'customer', 'Aylık bütçenin %80\'inde uyarı.'],
  ['tw', 'Veri kaybı olmadan kuyruk boşaltma', 'blocked', 'high', 'software-architect', 6, 4, 11, 'tw-f1', 'tw-wp1', 'internal', 'Spec bekleniyor: kuyruk kalıcılığı kararı.'],
  ['tw', 'Etkileşim panosu taslağı', 'backlog', 'low', 'business-analyst', 10, null, null, 'tw-f2', null, 'customer', 'F2 için ilk ekran taslakları.'],
  ['tw', 'API sürüm farkı notları', 'done', 'low', 'software-architect', 2, -12, -9, 'tw-f1', null, 'internal', 'Eski ve yeni API sürümü arasındaki fark tablosu.'],
  ['tw', 'Yinelenen tweet kayıtları', 'canceled', 'medium', null, 3, null, null, 'tw-f1', null, 'internal', 'Mevcut işe birleştirildi.'],
  ['tt', 'Proje rozeti ve kapsam seçici', 'doing', 'high', 'react-engineer', 6, -1, 3, 'tt-f1', 'tt-wp1', 'internal', 'v2: kapsam seçici, proje rozeti, ?p= senkronu.'],
  ['tt', 'İşler modülü: liste ve pano', 'todo', 'high', 'react-engineer', 20, 0, 8, 'tt-f1', null, 'internal', 'Plane benzeri iş yönetimi ekranları.'],
  ['tt', 'Cycle ve modül sayfaları', 'todo', 'medium', null, 10, 3, 9, 'tt-f1', null, 'internal', 'İlerleme ve burndown (basit SVG).'],
  ['tt', 'Sıralama standardı (URL ?s=)', 'review', 'medium', 'qa-engineer', 4, -3, 1, 'tt-f1', 'tt-wp1', 'internal', 'Tüm listelerde Sırala menüsü ve başlık sıralaması.'],
  ['tt', 'Köşe yuvarlama (radius token)', 'done', 'low', 'react-engineer', 2, -2, -1, 'tt-f1', 'tt-wp1', 'internal', '4/6/10/14 px ve tam yuvarlak çipler.'],
  ['tt', 'Backend: kimlik ve imza servisi tasarımı', 'backlog', 'high', 'software-architect', 12, null, null, 'tt-f2', null, 'internal', 'Passkey imzası için sunucu tarafı.'],
  ['tt', 'Dağıtım: Compose paketi', 'backlog', 'medium', 'devops-sre', 8, null, null, 'tt-f3', null, 'internal', 'Tek komutla kurulum.'],
  ['tt', 'Kısayol: C ile iş oluştur', 'backlog', 'low', null, 2, null, null, 'tt-f1', null, 'internal', 'Plane\'deki gibi C tuşu iş oluşturma modalını açar.'],
]

for (const [projectId, title, status, priority, assignee, estimate, startD, dueD, phaseId, wp, visibility = 'internal', description = ''] of extras) {
  drafts.push({
    key: `${PROJECT_KEY[projectId]}-${takeSeq(projectId)}`,
    projectId,
    title,
    status,
    priority,
    assignees: assignee ? [assignee] : [],
    estimate,
    startDate: startD === null ? null : day(startD),
    dueDate: dueD === null ? null : day(dueD),
    phaseId,
    workPackageId: wp,
    specRef: null,
    visibility,
    parentId: null,
    description: description ? `${description}` : title,
  })
}

const idOf = (key: string) => key.toLowerCase()

function build(d: Draft, i: number): Issue {
  const created = 60 * 24 * (2 + ((i * 5) % 16))
  const updated = 30 + ((i * 53) % 1500)
  const stateId = `${d.projectId}-${d.status}`
  const actor = d.assignees[0] ?? 'ceo'
  const activity: IssueActivity[] = [{ id: `${idOf(d.key)}-a0`, actor: i % 4 === 0 ? 'ceo' : 'business-analyst', kind: 'created', at: ago(created) }]
  if (d.status !== 'backlog') {
    activity.push({ id: `${idOf(d.key)}-a1`, actor, kind: 'updated', field: 'Durum', from: 'Backlog', to: STATE_DEFS.find((s) => s.slug === d.status)!.name, at: ago(Math.max(updated + 5, Math.round(created / 2))) })
  }
  if (d.priority === 'urgent' || d.priority === 'high') {
    activity.push({ id: `${idOf(d.key)}-a2`, actor: 'ceo', kind: 'updated', field: 'Öncelik', from: 'Orta', to: d.priority === 'urgent' ? 'Acil' : 'Yüksek', at: ago(Math.max(updated + 2, Math.round(created / 3))) })
  }
  const comments: IssueComment[] = []
  if (i % 3 === 0) {
    const n = 1 + (i % 2)
    for (let c = 0; c < n; c++) {
      const at = ago(updated + 10 + c * 40)
      comments.push({ id: `${idOf(d.key)}-c${c}`, author: c === 0 ? (AGENTS[i % AGENTS.length]) : 'ceo', text: COMMENT_TEXTS[(i + c) % COMMENT_TEXTS.length], at })
      activity.push({ id: `${idOf(d.key)}-ac${c}`, actor: comments[c].author, kind: 'comment', at })
    }
  }
  activity.sort((a, b) => a.at.localeCompare(b.at))
  const refs = d.specRef ? [{ kind: 'spec' as const, id: d.specRef.split(' ')[0], label: d.specRef }] : []
  return {
    ...base({ id: idOf(d.key), key: d.key, title: d.title, projectId: d.projectId, phaseId: d.phaseId, visibility: d.visibility, created, updated }),
    ...(d.links ? { links: d.links } : {}),
    status: d.status,
    stateId,
    description: d.description,
    priority: d.priority,
    assignees: d.assignees,
    labelIds: labelsFor(d.projectId, d.title),
    cycleId: cycleFor(d.projectId, d.status, d.dueDate),
    moduleId: d.phaseId ? `m-${d.phaseId}` : null,
    estimate: d.estimate,
    startDate: d.startDate,
    dueDate: d.dueDate,
    parentId: d.parentId,
    relations: [],
    refs,
    attachments: i % 11 === 0 ? [{ id: `${idOf(d.key)}-f0`, name: 'ekran-goruntusu.png', size: '184 KB', at: ago(created - 30) }] : [],
    comments,
    activity,
    paused: false,
    archived: false,
    sequence: Number(/(\d+)$/.exec(d.key)?.[1] ?? 0),
    workPackageId: d.workPackageId,
    specRef: d.specRef,
    // Spec yüzünden engelli iş (§20.2): engel kaydı spec'i ve önceki durumu taşır; elle engellenenlerde yok.
    blockedBySpecId: d.status === 'blocked' && d.specRef ? d.specRef.split(' ')[0] : null,
    blockedPrevStatus: d.status === 'blocked' && d.specRef ? 'todo' : null,
  }
}

const built: Issue[] = drafts.map(build)

/** İlişkiler: [kaynak, tür, hedef]; iki yana da yazılır. */
const INVERSE: Record<RelationType, RelationType> = { blocks: 'blocked_by', blocked_by: 'blocks', relates: 'relates', duplicate: 'duplicate' }
const RELATIONS: Array<[string, RelationType, string]> = [
  ['SRI-45', 'blocked_by', 'SRI-44'],
  ['SRI-51', 'blocked_by', 'SRI-48'],
  ['SRI-43', 'relates', 'SRI-42'],
  ['SRI-60', 'blocked_by', 'SRI-51'],
  ['IAN-17', 'blocked_by', 'IAN-14'],
  ['IAN-15', 'relates', 'IAN-14'],
  ['TWI-6', 'blocked_by', 'TWI-5'],
  ['TTB-4', 'blocked_by', 'TTB-2'],
  ['TTB-5', 'blocked_by', 'TTB-2'],
  ['TTB-6', 'relates', 'TTB-4'],
  ['TTB-3', 'blocks', 'TTB-7'],
]
const byKey = new Map(built.map((x) => [x.key, x]))
for (const [a, type, b] of RELATIONS) {
  const x = byKey.get(a)
  const y = byKey.get(b)
  if (!x || !y) continue
  x.relations.push({ type, issueId: y.id })
  y.relations.push({ type: INVERSE[type], issueId: x.id })
}

/** spec-0043: sunucunun `openDependencies` özeti (hedefi okunamayan bağımlılık yalnız sayılır). Değişen yoksa aynı diziyi döndürür. */
export function withOpenDependencies(all: Issue[]): Issue[] {
  const byId = new Map(all.map((x) => [x.id, x]))
  let changed = false
  const next = all.map((x) => {
    const open = x.relations.filter((r) => r.type === 'blocked_by' && byId.get(r.issueId)?.status !== 'done').map((r) => byId.get(r.issueId)?.key)
    const keys = open.filter((k): k is string => k !== undefined)
    const summary = open.length ? { keys, hidden: open.length - keys.length } : undefined
    if (JSON.stringify(summary) === JSON.stringify(x.openDependencies)) return x
    changed = true
    const { openDependencies: _old, ...rest } = x
    void _old
    return summary ? { ...rest, openDependencies: summary } : rest
  })
  return changed ? next : all
}

const sample = byKey.get('SRI-51')
if (sample) {
  sample.task = {
    taskCode: 'F1-T04',
    verifyCmd: 'npm test -w apps/web',
    fileOwnership: ['apps/web/src/features/issues'],
    skillsRequired: ['react', 'typescript'],
    checklist: [
      { kind: 'dor', text: 'Spec imzalı', done: true },
      { kind: 'dod', text: 'Testler geçti', done: false },
    ],
    deliverableRefs: ['Ekran ve testler'],
  }
}

export const issues: Issue[] = withOpenDependencies(built)
