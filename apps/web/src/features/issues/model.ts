import type { Agent, Cycle, Issue, IssueState, Label, Module, Priority, Project } from '@tabtab/domain'
import { RELATION_CYCLE_TEXT, RELATION_FORBIDDEN_TEXT } from '../../repo/messages'
import { PRIORITY_RANK, type FilterSpec, type SortAccessors } from '../../ui'

export type Layout = 'list' | 'kanban' | 'table' | 'calendar' | 'timeline'
export type GroupKey = 'state' | 'priority' | 'assignee' | 'label' | 'project' | 'cycle' | 'module' | 'none'
export type PropKey = 'key' | 'state' | 'priority' | 'assignee' | 'labels' | 'start' | 'due' | 'cycle' | 'module' | 'estimate' | 'sub'

export const LAYOUTS: Array<{ value: Layout; label: string }> = [
  { value: 'list', label: 'Liste' },
  { value: 'kanban', label: 'Kanban' },
  { value: 'table', label: 'Tablo' },
  { value: 'calendar', label: 'Takvim' },
  { value: 'timeline', label: 'Zaman çizelgesi' },
]

export const GROUP_OPTIONS: Array<{ value: GroupKey; label: string }> = [
  { value: 'state', label: 'Durum' },
  { value: 'priority', label: 'Öncelik' },
  { value: 'assignee', label: 'Atanan' },
  { value: 'label', label: 'Etiket' },
  { value: 'project', label: 'Proje' },
  { value: 'cycle', label: 'Cycle' },
  { value: 'module', label: 'Modül' },
  { value: 'none', label: 'Yok' },
]

export const PROP_OPTIONS: Array<{ value: PropKey; label: string }> = [
  { value: 'key', label: 'Anahtar' },
  { value: 'state', label: 'Durum' },
  { value: 'priority', label: 'Öncelik' },
  { value: 'assignee', label: 'Atanan' },
  { value: 'labels', label: 'Etiket' },
  { value: 'start', label: 'Başlangıç' },
  { value: 'due', label: 'Bitiş' },
  { value: 'cycle', label: 'Cycle' },
  { value: 'module', label: 'Modül' },
  { value: 'estimate', label: 'Tahmin' },
  { value: 'sub', label: 'Alt işler' },
]
export const DEFAULT_PROPS: PropKey[] = ['key', 'state', 'priority', 'assignee', 'labels', 'due', 'sub']

/** URL `?v=` değeri <-> düzen. Eski `pano`/`board` adresleri Kanban'a gider. */
export const LAYOUT_PARAM: Record<Layout, string> = { list: 'liste', kanban: 'kanban', table: 'tablo', calendar: 'takvim', timeline: 'zaman' }
export function layoutFromParam(v: string | null): Layout | null {
  if (!v) return null
  const k = v.toLowerCase()
  if (k === 'pano' || k === 'board') return 'kanban'
  const hit = (Object.entries(LAYOUT_PARAM) as Array<[Layout, string]>).find(([l, p]) => p === k || l === k)
  return hit ? hit[0] : null
}
/** Eski kayıtlı düzen adı (`board`) -> `kanban`. */
export const normalizeLayout = (l: string | undefined): Layout => (l === 'board' ? 'kanban' : ((l as Layout | undefined) ?? 'list'))

export const PRIORITIES: Array<{ value: Priority; label: string; color: string }> = [
  { value: 'urgent', label: 'Acil', color: 'var(--danger-bold)' },
  { value: 'high', label: 'Yüksek', color: 'var(--warning)' },
  { value: 'medium', label: 'Orta', color: 'var(--warning-bold)' },
  { value: 'low', label: 'Düşük', color: 'var(--info-bold)' },
  { value: 'none', label: 'Yok', color: 'var(--text-subtlest)' },
]
export const PRIORITY_LABEL: Record<Priority, string> = Object.fromEntries(PRIORITIES.map((p) => [p.value, p.label])) as Record<Priority, string>
export const PRIORITY_COLOR: Record<Priority, string> = Object.fromEntries(PRIORITIES.map((p) => [p.value, p.color])) as Record<Priority, string>

export const GROUP_NAME: Record<string, string> = { backlog: 'Backlog', unstarted: 'Başlanmadı', started: 'Başladı', completed: 'Tamamlandı', canceled: 'İptal' }

const ROLE_NAME: Record<string, string> = {
  'business-analyst': 'İş analisti',
  'software-architect': 'Yazılım mimarı',
  'qa-engineer': 'QA mühendisi',
  appsec: 'Güvenlik (appsec)',
  'react-engineer': 'React mühendisi',
  'devops-sre': 'DevOps / SRE',
  'delivery-manager': 'Teslimat yöneticisi',
  'spec-critic': 'Spec eleştirmeni',
}

export interface Person {
  id: string
  name: string
  short: string
  color: string
}

/** Veri bağlamı: etiket, cycle, modül, ajan, durum, proje listeleri (kapsama göre). */
export interface Ctx {
  states: IssueState[]
  labels: Label[]
  cycles: Cycle[]
  modules: Module[]
  agents: Agent[]
  projects: Project[]
  multi: boolean
}

export function personOf(ctx: Pick<Ctx, 'agents'>, id: string): Person {
  if (id === 'ceo') return { id, name: 'CEO', short: 'CEO', color: 'var(--brand)' }
  const a = ctx.agents.find((x) => x.id === id)
  return a ? { id, name: ROLE_NAME[a.role] ?? a.role, short: a.short, color: a.color } : { id, name: id, short: id.slice(0, 2).toUpperCase(), color: 'var(--text-subtlest)' }
}

export const peopleOf = (ctx: Pick<Ctx, 'agents'>): Person[] => ['ceo', ...ctx.agents.map((a) => a.id)].map((id) => personOf(ctx, id))

export const stateOf = (ctx: Ctx, i: Issue) => ctx.states.find((s) => s.id === i.stateId)

/* ---------- süzgeç ve sıralama ---------- */

export const sortAccessors: SortAccessors<Issue> = {
  updated: (i) => i.updatedAt,
  created: (i) => i.createdAt,
  due: (i) => i.dueDate,
  priority: (i) => PRIORITY_RANK[i.priority],
  name: (i) => i.title,
}

/** İşin sıralı modül kümesi (ilk öğe birincil `moduleId`); küme yoksa yalnız `moduleId`. */
export const moduleIdsOf = (i: Pick<Issue, 'moduleId' | 'moduleIds'>): string[] => i.moduleIds ?? (i.moduleId ? [i.moduleId] : [])

export function issueSpec(ctx: Ctx, me = 'ceo'): FilterSpec<Issue> {
  const labelName = (id: string) => ctx.labels.find((l) => l.id === id)?.name ?? id
  return {
    search: (i) => `${i.key} ${i.title}`,
    facets: {
      locked: (i) => String(isOpen(i) && !i.archived && !!i.openDependencies),
      project: (i) => i.projectId,
      status: (i) => i.status,
      group: (i) => ctx.states.find((x) => x.id === i.stateId)?.group ?? '',
      priority: (i) => i.priority,
      assignee: (i) => (i.assignees.length ? i.assignees : ['none']),
      label: (i) => (i.labelIds.length ? i.labelIds.map(labelName) : ['none']),
      cycle: (i) => i.cycleId ?? 'none',
      module: (i) => { const m = moduleIdsOf(i); return m.length ? m : ['none'] },
    },
    date: (i) => i.updatedAt,
    quick: { mine: (i) => i.assignees.includes(me), overdue: (i) => !!i.dueDate && i.dueDate < todayStr() && i.status !== 'done' && i.status !== 'canceled' },
    fields: { title: (i) => i.title, key: (i) => i.key },
  }
}

/* ---------- gruplama ---------- */

export interface Group {
  id: string
  label: string
  color?: string
  items: Issue[]
}

const uniqueBy = <T,>(xs: T[], key: (x: T) => string) => {
  const seen = new Set<string>()
  return xs.filter((x) => (seen.has(key(x)) ? false : (seen.add(key(x)), true)))
}

function defsFor(key: GroupKey, ctx: Ctx): Array<{ id: string; label: string; color?: string }> {
  switch (key) {
    case 'state':
      return uniqueBy([...ctx.states].sort((a, b) => a.order - b.order), (s) => s.slug).map((s) => ({ id: s.slug, label: s.name, color: s.color }))
    case 'priority':
      return PRIORITIES.map((p) => ({ id: p.value, label: p.label, color: p.color }))
    case 'assignee':
      return [...peopleOf(ctx).map((p) => ({ id: p.id, label: p.name, color: p.color })), { id: 'none', label: 'Atanmamış' }]
    case 'label':
      return [...uniqueBy(ctx.labels, (l) => l.name).map((l) => ({ id: l.name, label: l.name, color: l.color })), { id: 'none', label: 'Etiketsiz' }]
    case 'project':
      return ctx.projects.map((p) => ({ id: p.id, label: p.title, color: p.color }))
    case 'cycle':
      return [...uniqueBy(ctx.cycles, (c) => c.name).map((c) => ({ id: c.name, label: c.name })), { id: 'none', label: 'Cycle yok' }]
    case 'module':
      return [...uniqueBy(ctx.modules, (m) => m.name).map((m) => ({ id: m.name, label: m.name })), { id: 'none', label: 'Modül yok' }]
    default:
      return [{ id: 'all', label: 'Tüm işler' }]
  }
}

function memberOf(key: GroupKey, ctx: Ctx, i: Issue): string[] {
  switch (key) {
    case 'state':
      return [i.status]
    case 'priority':
      return [i.priority]
    case 'assignee':
      return i.assignees.length ? i.assignees : ['none']
    case 'label':
      return i.labelIds.length ? i.labelIds.map((id) => ctx.labels.find((l) => l.id === id)?.name ?? id) : ['none']
    case 'project':
      return [i.projectId]
    case 'cycle':
      return [ctx.cycles.find((c) => c.id === i.cycleId)?.name ?? 'none']
    case 'module':
      return moduleIdsOf(i).length ? moduleIdsOf(i).map((id) => ctx.modules.find((m) => m.id === id)?.name ?? 'none') : ['none']
    default:
      return ['all']
  }
}

/** İşleri gruplara böler. `all` = boş grupları da döndür (pano sütunları). */
export function groupIssues(items: Issue[], key: GroupKey, ctx: Ctx, all = false): Group[] {
  const defs = defsFor(key, ctx)
  const groups: Group[] = defs.map((d) => ({ ...d, items: [] }))
  const byId = new Map(groups.map((g) => [g.id, g]))
  for (const i of items) for (const id of memberOf(key, ctx, i)) byId.get(id)?.items.push(i)
  return all || key === 'none' ? groups : groups.filter((g) => g.items.length > 0)
}

export type Drop = { ok: true; patch: Partial<Pick<Issue, 'status' | 'priority' | 'assignees' | 'labelIds' | 'cycleId' | 'moduleId' | 'moduleIds'>> } | { ok: false; reason: string }

/** Bir işi başka gruba taşırken uygulanacak yama. Proje değişimi desteklenmez. */
export function dropPatch(key: GroupKey, groupId: string, issue: Issue, ctx: Ctx): Drop {
  switch (key) {
    case 'state':
      return { ok: true, patch: { status: groupId as Issue['status'] } }
    case 'priority':
      return { ok: true, patch: { priority: groupId as Priority } }
    case 'assignee':
      return { ok: true, patch: { assignees: groupId === 'none' ? [] : [groupId] } }
    case 'label': {
      if (groupId === 'none') return { ok: true, patch: { labelIds: [] } }
      const l = ctx.labels.find((x) => x.projectId === issue.projectId && x.name === groupId)
      return l ? { ok: true, patch: { labelIds: [l.id] } } : { ok: false, reason: 'Bu etiket işin projesinde yok.' }
    }
    case 'project':
      return groupId === issue.projectId ? { ok: true, patch: {} } : { ok: false, reason: 'İş başka projeye taşınamaz.' }
    case 'cycle': {
      if (groupId === 'none') return { ok: true, patch: { cycleId: null } }
      const c = ctx.cycles.find((x) => x.projectId === issue.projectId && x.name === groupId)
      return c ? { ok: true, patch: { cycleId: c.id } } : { ok: false, reason: 'Bu cycle işin projesinde yok.' }
    }
    case 'module': {
      if (groupId === 'none') return { ok: true, patch: { moduleIds: [] } }
      const m = ctx.modules.find((x) => x.projectId === issue.projectId && x.name === groupId)
      return m ? { ok: true, patch: { moduleId: m.id } } : { ok: false, reason: 'Bu modül işin projesinde yok.' }
    }
    default:
      return { ok: true, patch: {} }
  }
}

/** Alt iş sayıları (üst iş id'si -> [tamamlanan, toplam]). */
export function subCounts(all: Issue[]): Map<string, [number, number]> {
  const m = new Map<string, [number, number]>()
  for (const i of all) {
    if (!i.parentId || i.archived) continue
    const c = m.get(i.parentId) ?? [0, 0]
    c[1]++
    if (i.status === 'done') c[0]++
    m.set(i.parentId, c)
  }
  return m
}

/* ---------- tarih yardımcıları ---------- */

export const pad = (n: number) => String(n).padStart(2, '0')
export const ymd = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
export const todayStr = () => ymd(new Date())
export const parseYmd = (s: string) => {
  const [y, m, d] = s.split('-').map(Number)
  return new Date(y, m - 1, d)
}
export const addDays = (s: string, n: number) => {
  const d = parseYmd(s)
  d.setDate(d.getDate() + n)
  return ymd(d)
}
export const diffDays = (a: string, b: string) => Math.round((parseYmd(b).getTime() - parseYmd(a).getTime()) / 86_400_000)
export const isOpen = (i: Issue) => i.status !== 'done' && i.status !== 'canceled'

export interface DisplayLike {
  layout: Layout
  group: GroupKey
  subGroup: GroupKey
  showSub: boolean
  props: PropKey[]
}

export const PRIORITY_RANKS: Record<Priority, number> = PRIORITY_RANK as Record<Priority, number>

/* ---------- spec-0043: bağımlılık ve görev bilgisi metinleri (kopya destesi docs/kanit/0043-metin.md, anahtarlar birebir) ---------- */

export const DEP_COPY = {
  'issue.dependency.band.notStarted': 'Bu iş, bitmemiş işleri bekliyor. Ajanlar başlatamaz.',
  'issue.dependency.band.started': 'Bu iş başlamış. Beklediği işler bitmemiş olsa da ajanlar devam edip bitirebilir.',
  'issue.dependency.band.list': 'Beklenen işler: {keys}',
  'issue.dependency.band.hiddenCount': '+{count} iş',
  'issue.dependency.band.hiddenCount.a11y': '{count} iş daha',
  'issue.dependency.band.hiddenOnly': 'Göremediğiniz {count} iş bekleniyor.',
  'issue.relations.title': 'İlişkiler',
  'issue.relations.empty': 'İlişki yok.',
  'issue.relations.type.blockedBy': 'Beklediği iş',
  'issue.relations.type.blocks': 'Bunu bekleyen iş',
  'issue.relations.type.relates': 'İlgili',
  'issue.relations.type.duplicate': 'Kopya',
  'issue.relations.typeHint.blockedBy': 'Bu iş, seçtiğiniz işin bitmesini bekler. Başlamadıysa ajanlar başlatamaz.',
  'issue.relations.typeHint.blocks': 'Seçtiğiniz iş, bu işin bitmesini bekler. Başlamadıysa ajanlar onu başlatamaz.',
  'issue.relations.typeHint.relates': 'İki iş birbiriyle ilgili. Hiçbirini engellemez.',
  'issue.relations.typeHint.duplicate': 'İşlerden biri ötekinin kopyası. Hiçbirini engellemez.',
  'issue.relations.add.type': 'İlişki türü',
  'issue.relations.add.target': 'İş anahtarı',
  'issue.relations.add.target.a11y': 'İlişki kurulacak işin anahtarı',
  'issue.relations.add.placeholder': 'Örn. ABC-12',
  'issue.relations.add.button': 'Ekle',
  'issue.relations.add.button.a11y': 'İlişki ekle',
  'issue.relations.add.busy': 'Ekleniyor…',
  'issue.relations.add.busy.a11y': 'İlişki ekleniyor',
  'issue.relations.add.announce': 'İlişki eklendi: {key}',
  'issue.relations.remove.button': 'Kaldır',
  'issue.relations.remove.button.a11y': '{type} ilişkisini kaldır: {key}',
  'issue.relations.remove.busy': 'Kaldırılıyor…',
  'issue.relations.remove.busy.a11y': 'İlişki kaldırılıyor',
  'issue.relations.remove.announce': 'İlişki kaldırıldı: {key}',
  'issue.relations.error.cycle': RELATION_CYCLE_TEXT,
  'issue.relations.error.exists': 'Bu ilişki zaten var.',
  'issue.relations.error.notFound': 'İş bulunamadı. Anahtarı kontrol edin.',
  'issue.relations.error.otherProject': 'Başka projedeki iş bağlanamaz. Bu projeden bir iş seçin.',
  'issue.relations.error.self': 'İş kendisiyle ilişkilendirilemez.',
  'issue.relations.error.emptyKey': 'İş anahtarını yazın.',
  'issue.relations.error.addFailed': 'İlişki eklenemedi. Bağlantınızı kontrol edip tekrar deneyin.',
  'issue.relations.error.removeFailed': 'İlişki kaldırılamadı. Sayfayı yenileyip tekrar deneyin.',
  'issue.relations.error.forbidden': RELATION_FORBIDDEN_TEXT,
  'issue.relations.error.archived': 'Proje arşivde. Değişiklik için önce arşivden çıkarılmalı.',
  'issue.load.error': 'İş okunamadı.',
  'issue.load.retry': 'Yeniden dene',
  'issue.load.retry.a11y': 'İşi yeniden yükle',
  'issues.filter.locked.label': 'Bağımlılık',
  'issues.filter.locked.option': 'Bağımlılık bekleyen',
  'issues.filter.locked.empty': 'Bağımlılık bekleyen iş yok.',
  'issues.filter.locked.emptyCombined': 'Bu süzgeçlere uyan, bağımlılık bekleyen iş yok.',
  'issue.task.title': 'Görev bilgisi',
  'issue.task.empty': 'Görev bilgisi yok.',
  'issue.task.code': 'Görev kodu',
  'issue.task.files': 'Görevin dosyaları',
  'issue.task.skills': 'Gereken beceriler',
  'issue.task.checklist': 'Kontrol listesi',
  'issue.task.checklist.dor': 'Başlamadan önce hazır olmalı',
  'issue.task.checklist.dod': 'Bitti sayılması için gerekli',
  'issue.task.checklist.done': 'Tamamlandı',
  'issue.task.checklist.open': 'Tamamlanmadı',
  'issue.task.verifyCmd': 'Kontrol komutu',
  'issue.task.verifyCmd.hint': 'TabTab bu komutu çalıştırmaz.',
  'issue.task.deliverables': 'Teslim edilecekler',
} as const

export const dep = (key: keyof typeof DEP_COPY, vars: Record<string, string | number> = {}): string => DEP_COPY[key].replace(/\{(\w+)\}/g, (m, k: string) => String(vars[k] ?? m))
