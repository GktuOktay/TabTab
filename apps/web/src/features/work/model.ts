import { blocksStart, type Agent, type Delivery, type SignatureSourced, type Spec, type Task, type WorkPackage } from '@tabtab/domain'
import { awaitsTabtab } from '../specs/signHelpers'

export const PRIORITY_LABEL: Record<Task['priority'], string> = { none: 'Yok', low: 'Düşük', medium: 'Orta', high: 'Yüksek', urgent: 'Acil' }

/** Tarihi olmayan iş için yedek: bugün. */
const TODAY = () => new Date().toISOString().slice(0, 10)
export const startOf = (t: Task): string => t.startDate ?? t.dueDate ?? TODAY()
export const dueOf = (t: Task): string => t.dueDate ?? t.startDate ?? TODAY()

/** "spec-0004 · AS-2" → "spec-0004". */
export function specKeyOfRef(ref: string | null): string | null {
  if (!ref) return null
  return ref.split('·')[0].trim() || null
}

export function specOfTask(task: Task, specs: Spec[]): Spec | undefined {
  const key = specKeyOfRef(task.specRef)
  return key ? specs.find((s) => s.key === key) : undefined
}

/* ---------- aşama panosu (F-104) ---------- */

export type StageId = 'ister' | 'spec' | 'kapilar' | 'imza' | 'gelistirme' | 'qa' | 'appsec' | 'denetim' | 'teslim'

export const STAGES: Array<{ id: StageId; label: string }> = [
  { id: 'ister', label: 'İster' },
  { id: 'spec', label: 'Spec' },
  { id: 'kapilar', label: 'Kapılar' },
  { id: 'imza', label: 'İmza' },
  { id: 'gelistirme', label: 'Geliştirme' },
  { id: 'qa', label: 'QA' },
  { id: 'appsec', label: 'Appsec' },
  { id: 'denetim', label: 'Denetim' },
  { id: 'teslim', label: 'Teslim' },
]

const REQUIRED_GATES: Record<Spec['lane'], Spec['gates'][number]['name'][]> = {
  0: [],
  1: [],
  2: ['spec-critic'],
  3: ['spec-critic', 'appsec', 'architecture-board'],
}

export interface StageInfo {
  stage: StageId
  lane: Spec['lane'] | null
  /** Atlanan zorunlu adımlar ("imza", "appsec kapısı"…). */
  skipped: string[]
  taskCount: number
  doneCount: number
}

function specStage(spec: Spec & SignatureSourced): StageId {
  if (spec.status === 'draft') return 'spec'
  if (spec.status === 'review' || spec.status === 'changes_requested' || spec.status === 'rejected') return 'kapilar'
  if (spec.status === 'awaiting_signature') return awaitsTabtab(spec) ? 'imza' : 'gelistirme'
  return 'gelistirme'
}

const STAGE_ORDER = STAGES.map((s) => s.id)

/** İş paketinin boru hattındaki yeri; iş başlamışsa gerçek iş aşaması, yoksa spec aşaması. */
export function stageOf(wp: WorkPackage, tasks: Task[], specs: Spec[], deliveries: Delivery[]): StageInfo {
  const mine = tasks.filter((t) => t.workPackageId === wp.id)
  const mySpecs = Array.from(new Set(mine.map((t) => specOfTask(t, specs)).filter((s): s is Spec => !!s)))
  const lane = mySpecs.length ? (Math.max(...mySpecs.map((s) => s.lane)) as Spec['lane']) : null
  const doneCount = mine.filter((t) => t.status === 'done').length
  const started = mine.some((t) => t.status !== 'todo')

  let specSt: StageId = 'ister'
  if (mySpecs.length) specSt = mySpecs.map(specStage).sort((a, b) => STAGE_ORDER.indexOf(a) - STAGE_ORDER.indexOf(b))[0]

  let stage = specSt
  if (started || (mySpecs.length && specSt === 'gelistirme')) {
    const review = mine.filter((t) => t.status === 'review')
    if (mine.length && doneCount === mine.length) {
      const delivered = deliveries.some((d) => d.phaseId === wp.phaseId && d.projectId === wp.projectId && d.status === 'delivered')
      stage = delivered ? 'teslim' : 'denetim'
    } else if (review.some((t) => t.assignees[0] === 'appsec')) stage = 'appsec'
    else if (review.length) stage = 'qa'
    else stage = 'gelistirme'
  }

  const skipped: string[] = []
  const reached = STAGE_ORDER.indexOf(stage)
  for (const sp of mySpecs) {
    const workStarted = mine.some((t) => t.status !== 'todo' && specOfTask(t, specs)?.id === sp.id)
    const pastGates = reached > STAGE_ORDER.indexOf('kapilar') || workStarted
    if (pastGates) {
      for (const g of sp.gates) {
        if (REQUIRED_GATES[sp.lane].includes(g.name) && (g.status === 'pending' || g.status === 'failed')) skipped.push(`${g.name} kapısı (${sp.key})`)
      }
    }
    if (workStarted && blocksStart(sp)) skipped.push(`imza (${sp.key})`)
  }
  return { stage, lane, skipped, taskCount: mine.length, doneCount }
}

/* ---------- zaman çizelgesi ---------- */

const DAY = 86_400_000
export const toMs = (iso: string) => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10))

export interface GanttRange {
  start: number
  end: number
  days: number
}

/** Tüm satırların (faz, cycle) tarihlerini ve bugünü kapsayan aralık. */
export function roadmapRange(spans: Array<{ start: string; end: string }>, now: number): GanttRange {
  const all = [...spans.flatMap((p) => [toMs(p.start), toMs(p.end)]), now]
  const start = Math.min(...all) - 2 * DAY
  const end = Math.max(...all) + 2 * DAY
  return { start, end, days: Math.round((end - start) / DAY) }
}

/** Fazın ilerlemesi: bağlı işlerin tamamlanma oranı (iptaller sayılmaz); iş yoksa verilen yedek. */
export function completion(issues: Array<Pick<Task, 'status'>>, fallback = 0): number {
  const live = issues.filter((t) => t.status !== 'canceled')
  if (live.length === 0) return fallback
  return Math.round((live.filter((t) => t.status === 'done').length / live.length) * 100)
}

/** Geciken: bitişi geçmiş ve tamamlanmamış. */
export const isOverdue = (end: string, status: string, today: string) => status !== 'done' && status !== 'completed' && end < today

/** Aralık içinde yüzde konum ve genişlik. */
export function barBox(r: GanttRange, from: string, to: string) {
  const total = r.end - r.start
  const left = ((toMs(from) - r.start) / total) * 100
  const width = Math.max(((toMs(to) + DAY - toMs(from)) / total) * 100, 1.2)
  return { left, width }
}

export const posOf = (r: GanttRange, ms: number) => ((ms - r.start) / (r.end - r.start)) * 100

export function agentLane(agent: Agent, tasks: Task[], specs: Spec[]): string {
  const t = tasks.find((x) => x.id === agent.currentTaskId)
  const sp = t ? specOfTask(t, specs) : undefined
  if (sp) return `Lane ${sp.lane}`
  const byLabel = specs.find((s) => agent.currentLabel?.startsWith(s.key))
  return byLabel ? `Lane ${byLabel.lane}` : '—'
}

/** Faz (modül) ve cycle işlerinin /isler bağlantısı: proje ve süzgeç adreste. */
export const moduleHref = (projectId: string, moduleId: string) => `/isler?p=${projectId}&module=${moduleId}`
export const cycleHref = (projectId: string, cycleId: string) => `/isler?p=${projectId}&cycle=${cycleId}`

/* ---------- zaman ekseni hesapları ---------- */

export type AxisScale = 'month' | 'week' | 'day'
export type RoadZoom = 'hafta' | 'ay' | 'ceyrek'
/** Yakınlaştırma başına görünür gün sayısı (Ay ≈ 3 ay). */
export const ZOOM_DAYS: Record<RoadZoom, number> = { hafta: 45, ay: 90, ceyrek: 180 }
export const MIN_LABEL_GAP = 72

/** Aralığa göre eksen ölçeği: >4 ay ay, 1-4 ay hafta, <1 ay gün. */
export function axisScale(days: number): AxisScale {
  if (days > 122) return 'month'
  if (days >= 30) return 'week'
  return 'day'
}

/** Gün başına piksel: görünür alan zoom'un gün sayısını alır; en az 2px. */
export function pxPerDay(viewportPx: number, zoom: RoadZoom): number {
  return Math.max(2, viewportPx / ZOOM_DAYS[zoom])
}

export interface AxisTick {
  ms: number
  x: number
}

/** Etiketleri en az minGap piksel arayla seyrelt (soldan sağa, ilk etiket korunur). */
export function thinTicks(ticks: AxisTick[], minGap = MIN_LABEL_GAP): AxisTick[] {
  const out: AxisTick[] = []
  for (const t of ticks) if (out.length === 0 || t.x - out[out.length - 1].x >= minGap) out.push(t)
  return out
}

export interface MonthSeg {
  ms: number
  x: number
  width: number
}

/** Üst katman: aralığı kesen aylar (piksel konum ve genişlik). */
export function monthSegments(r: GanttRange, ppd: number): MonthSeg[] {
  const out: MonthSeg[] = []
  const s = new Date(r.start)
  let ms = Date.UTC(s.getUTCFullYear(), s.getUTCMonth(), 1)
  while (ms < r.end) {
    const d = new Date(ms)
    const next = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1)
    const a = Math.max(ms, r.start)
    const b = Math.min(next, r.end)
    out.push({ ms, x: ((a - r.start) / DAY) * ppd, width: ((b - a) / DAY) * ppd })
    ms = next
  }
  return out
}

/** Alt katman: ölçek gün ise her gün, değilse pazartesi başlı haftalar; seyreltilmiş. */
export function axisTicks(r: GanttRange, ppd: number, scale: AxisScale): AxisTick[] {
  const raw: AxisTick[] = []
  if (scale === 'day') {
    for (let ms = r.start; ms <= r.end; ms += DAY) raw.push({ ms, x: ((ms - r.start) / DAY) * ppd })
  } else {
    const dow = (new Date(r.start).getUTCDay() + 6) % 7
    let ms = r.start + ((7 - dow) % 7) * DAY
    for (; ms <= r.end; ms += 7 * DAY) raw.push({ ms, x: ((ms - r.start) / DAY) * ppd })
  }
  return thinTicks(raw)
}

/** Çubuğun piksel kutusu. */
export function barPx(r: GanttRange, from: string, to: string, ppd: number) {
  return { left: ((toMs(from) - r.start) / DAY) * ppd, width: Math.max(((toMs(to) + DAY - toMs(from)) / DAY) * ppd, 6) }
}

/** Çubuk içi etiket sığıyor mu (yaklaşık 6.4px/karakter + 14px dolgu). */
export const labelFits = (text: string, width: number) => text.length * 6.4 + 14 <= width
