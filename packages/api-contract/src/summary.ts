import { z, Ulid, IsoDate, Visibility } from './common.js'
import { ProjectFilter } from './pagination.js'
import { ListDecisionsQuery, ListQuestionsQuery } from './questions.js'

// WP-18 kalanları: tüm kayıtları istemciye çekmeden özet sayfaları (Projeler, Proje özeti, Plan, Döngüler, Modüller),
// Soru/Karar detayında önceki/sonraki ve bağ çözümü, Teslim ayrıntısı. Sayılar SQL toplamıdır (COUNT/GROUP BY); görünürlük ve
// kapsam sunucuda uygulanır (müşteri görünümünde yalnız müşteriye açık kayıtlar sayılır).

const Count = z.number().int().min(0)

/** `?project=` (kod ya da id, virgüllü); boşsa görünür tüm projeler. */
export const SummaryQuery = z.strictObject({ project: ProjectFilter.optional() }).openapi('SummaryQuery')

export const GroupCounts = z.strictObject({ backlog: Count, unstarted: Count, started: Count, completed: Count, canceled: Count }).openapi('GroupCounts')

/* ---------- Projeler ---------- */

export const ProjectSummaryItem = z
  .strictObject({
    projectId: Ulid,
    phase: z.strictObject({ id: Ulid, title: z.string(), status: z.enum(['planned', 'active', 'done']), progress: Count, end: IsoDate }).nullable(),
    openIssues: Count,
    questions: Count,
    signatures: Count,
    approvals: Count,
    riskCount: Count,
    /** Açık risklerin en yüksek olasılık x etki puanı (yüksek >= 15, orta >= 8). */
    maxRisk: Count,
  })
  .openapi('ProjectSummaryItem')
export const ProjectsSummary = z.strictObject({ items: z.array(ProjectSummaryItem) }).openapi('ProjectsSummary')

/* ---------- Proje özeti ---------- */

export const ProjectOverviewPhase = z
  .strictObject({
    id: Ulid,
    key: z.string(),
    title: z.string(),
    status: z.enum(['planned', 'active', 'done']),
    progress: Count,
    customerSummary: z.string(),
    workPackages: Count,
    issueTotal: Count,
    issueDone: Count,
    issueOverdue: Count,
  })
  .openapi('ProjectOverviewPhase')

export const ProjectOverview = z
  .strictObject({
    projectId: Ulid,
    phases: z.array(ProjectOverviewPhase),
    /** Neden zinciri sayıları (görünür kayıtlar). */
    chain: z.strictObject({ goals: Count, requirements: Count, questions: Count, decisions: Count, specs: Count, issues: Count, deliveries: Count }),
    issues: z.strictObject({ groups: GroupCounts, mine: Count, blocked: Count, overdue: Count }),
    cycle: z.strictObject({ id: Ulid, name: z.string(), end: IsoDate, done: Count, total: Count }).nullable(),
  })
  .openapi('ProjectOverview')

/* ---------- Döngüler / Modüller ---------- */

export const WindowSummaryItem = z.strictObject({ id: Ulid, total: Count, done: Count, groups: GroupCounts }).openapi('WindowSummaryItem')
export const CyclesSummary = z.strictObject({ items: z.array(WindowSummaryItem) }).openapi('CyclesSummary')
export const ModulesSummary = z.strictObject({ items: z.array(WindowSummaryItem) }).openapi('ModulesSummary')

/* ---------- Plan (yol haritası + liste) ---------- */

export const PlanRow = z
  .strictObject({
    id: Ulid,
    kind: z.enum(['faz', 'cycle']),
    projectId: Ulid,
    name: z.string(),
    start: IsoDate,
    end: IsoDate,
    status: z.string(),
    /** Bağlı (arşivsiz) iş sayısı; `live` iptaller hariç, `done` tamamlananlar. */
    total: Count,
    live: Count,
    done: Count,
    /** Yalnız `faz` satırı: bağlı fazın kayıtlı ilerlemesi (iş yoksa yedek). */
    phaseProgress: Count.nullable(),
  })
  .openapi('PlanRow')
export const PlanSummary = z.strictObject({ rows: z.array(PlanRow) }).openapi('PlanSummary')

/* ---------- Soru / Karar: önceki ve sonraki ---------- */

/** Liste ile aynı süzgeç ve sıralama (imleç ve limit hariç); yanıt o listedeki konumu verir. */
export const QuestionNeighborsQuery = ListQuestionsQuery.omit({ cursor: true, limit: true }).openapi('QuestionNeighborsQuery')
export const DecisionNeighborsQuery = ListDecisionsQuery.omit({ cursor: true, limit: true }).openapi('DecisionNeighborsQuery')
export const NeighborRef = z.strictObject({ id: Ulid, key: z.string(), title: z.string() }).openapi('NeighborRef')
export const Neighbors = z
  .strictObject({
    /** 1 tabanlı sıra; kayıt süzgece uymuyorsa 0. */
    index: Count,
    total: Count,
    prev: NeighborRef.nullable(),
    next: NeighborRef.nullable(),
  })
  .openapi('Neighbors')

/* ---------- bağ çözümü ---------- */

export const REF_KINDS = ['question', 'decision', 'spec', 'doc', 'issue', 'requirement', 'goal', 'delivery', 'risk', 'report'] as const
const IdList = z
  .string()
  .min(1)
  .max(4000)
  .transform((v) => v.split(',').map((x) => x.trim()).filter((x) => x.length > 0))
  .pipe(z.array(z.string().max(40)).min(1).max(100))
export const RefsQuery = z.strictObject({ ids: IdList.openapi({ type: 'string', description: 'Virgüllü kimlik ya da anahtar (en çok 100).' }) }).openapi('RefsQuery')
export const RefItem = z
  .strictObject({ id: Ulid, key: z.string(), title: z.string(), kind: z.enum(REF_KINDS), projectId: Ulid, visibility: Visibility, archived: z.boolean().optional().openapi({ description: 'Kaydın projesi arşivliyse true (yalnız CEO yanıtında; ajan ve müşteri için bağ hiç dönmez).' }) })
  .openapi('RefItem')
export const RefsResolved = z.strictObject({ items: z.array(RefItem) }).openapi('RefsResolved')

/* ---------- Teslim ayrıntısı ---------- */

export const DeliveryContext = z
  .strictObject({
    issues: z.array(z.strictObject({ id: Ulid, key: z.string(), title: z.string() })),
    /** Bu teslime bağlı isterlerin başlıkları (müşteri sürüm notu). */
    requirements: z.array(z.string()),
    /** Aynı proje ve fazdaki raporların ekleri (müşteri görünümünde boş). */
    evidence: z.array(z.string()),
  })
  .openapi('DeliveryContext')
