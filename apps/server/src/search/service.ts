import type { Principal } from '@tabtab/domain'
import { asAsync, asyncOf, type AsyncDb } from '../db/async.js'
import type { Db } from '../db/connection.js'
import { placeholders } from '../core/rowops.js'
import type { Scope } from '../core/scope.js'
import { namedScopeAsync } from '../work/named-scope.js'
import type { WorkRepo } from '../work/repo.js'
import { inList } from '../db/dialect.js'
import { isOneChar, makeSnippet, markText, queryTerms } from './highlight.js'

// FTS5 arama (spec-0003 S-7). Dizin yalnız (başlık, gövde) tutar; görünürlük ve proje kapsamı HER sorguda kaynak tablodan
// `Scope` ile uygulanır (varsayılan-red): müşteri görünümü iç kaydı hiç görmez, ajan yalnız token projelerini görür.
// Kullanıcı sorgusu FTS operatörü olarak yorumlanmaz: yalnız harf/rakam sözcükleri, tırnaklı, son sözcük önek.
// Genel arama (0900): sohbet mesajı (müşteri görünümü ve system hiç görmez; ajan yalnız token projeleri ve kendi DM'i) ve
// diyagram iğnesi (diyagramın VE iğnelenen sorunun görünürlüğü). Sıra: bm25 (0,1 duyarlıkla), eşitlikte en yeni önce.
// Vurgu özgün metinde yapılır (highlight.ts): dizin ı/İ katlıdır, gösterilen parça katlı olmaz.
//
// Aday sınırı (spec-0018 K-5): her türde bütün süzgeçlerden geçen EN YENİ `SEARCH_CANDIDATE_CAP` eşleşme aday olur; yalnız
// adaylar sıralanır, sayfalanır ve sayılır. "En yeni" = kaydın gösterilen tarihi (`updated_at`; sohbet ve iğnede oluşturma),
// rowid değil: rowid oluşturma sırasıdır, bugün güncellenen eski kayıt rowid ile kaçardı. Kesilen tür varsa `capped: true`.
// Yürütme (better-sqlite3 eşzamanlıdır, pahalı olan FTS eşleşme listesini her geçişte baştan kurmaktır; tür başına sorgu yok):
//  1. az eşleşme: bütün eşleşmeler tek geçişte alınır, süzgeç onların üzerinde çalışır;
//  2. çok eşleşme: her türün en yeni süzülmüş kayıtlarından bir pencere tarih dizininden alınır, hepsi TEK FTS geçişinde sınanır;
//  3. pencere sınırı doldurmadıysa isabet oranına göre bir kez büyütülür; tür hâlâ seyrekse 1. yol yalnız o türe uygulanır.
// Üç yol da aynı aday kümesini verir (test/archive/search-cap.test.ts yalın tanımla karşılaştırır).

export type SearchType = 'issue' | 'question' | 'decision' | 'spec' | 'document' | 'diagram' | 'chat' | 'pin'
export const SEARCH_TYPES: readonly SearchType[] = ['issue', 'question', 'decision', 'spec', 'document', 'diagram', 'chat', 'pin']

/** Tür başına en çok aday (K-5). Ölçüm gerektirirse indirilebilir, 500'ün altına inmez. */
export const SEARCH_CANDIDATE_CAP = 2000

export interface SearchHit {
  type: SearchType
  id: string
  key: string
  projectId: string | null
  title: string
  titleMarked: string
  snippet: string
  rank: number
  status: string | null
  date: string
  parentId: string | null
}

export interface SearchInput {
  q: string
  project?: string[] | undefined
  type?: SearchType[] | undefined
  status?: string[] | undefined
  from?: string | undefined
  to?: string | undefined
  sort?: 'relevance' | 'recent' | undefined
  limit?: number | undefined
  offset?: number | undefined
}

export interface SearchResult {
  items: SearchHit[]
  /** Seçili türlerdeki aday sayısı; `capped` ise alt sınırdır. */
  total: number
  counts: Record<string, number>
  /** Süzgeçlerden geçen eşleşmesi sınırı aşan (sayısı sınırda duran) en az bir tür var. */
  capped: boolean
  /** Eşleşmesi kesilen TÜM türler (seçili olsun olmasın): sekme sayısı bunlarda alt sınırdır. */
  cappedTypes: SearchType[]
}

/** Türkçe noktasız/noktalı i: dizin ve sorgu aynı biçime indirilir (tetikleyiciler SQL'de aynısını yapar). */
export const foldTr = (s: string): string => s.replace(/ı/g, 'i').replace(/İ/g, 'I')

/** `Merhaba, "dünya" OR x*` -> `"merhaba" "dünya" "or" "x"*` (AND, son sözcük önek). */
export function toMatchQuery(q: string): string | null {
  const tokens = foldTr(q.normalize('NFC')).match(/[\p{L}\p{N}]+/gu)?.slice(0, 8)
  if (!tokens?.length) return null
  // CB-6: sorgunun TAMAMI tek belirteç ve tek karakterse (vekil çift = 1) tam sözcük; "plan a" gibi sorgular önek kalır.
  if (tokens.length === 1 && isOneChar(tokens[0]!)) return `"${tokens[0]}"`
  return tokens.map((t, i) => `"${t}"${i === tokens.length - 1 ? '*' : ''}`).join(' ')
}

/** Tür tanımı: `from` birincil tablo `t` (+ birleşimler); sütun ifadeleri bu takma adlarla yazılır. */
interface Def {
  from: string
  key: string
  project: string
  visibility?: string
  title: string
  body: string
  status: string | null
  date: string
  /** FTS başlık sütunu görünen başlıkla aynı mı (vurgu başlığa uygulanır). */
  ftsTitle: boolean
  parent: string | null
  archived?: string
  /** Müşteri görünümünde ek koşul (iğne: soru da müşteriye açık olmalı). */
  customerExtra?: string
}

const vBody = (table: string, id: string, ver: string, col: string): string => `(SELECT ${col} FROM ${table} WHERE ${id} = t.id AND n = t.${ver})`
const REC = (table: string, body: string, status: string | null = 'status'): Def => ({
  from: `${table} t`,
  key: 't.key',
  project: 't.project_id',
  visibility: 't.visibility',
  title: 't.title',
  body,
  status: status ? `t.${status}` : null,
  date: 't.updated_at',
  ftsTitle: true,
  parent: null,
  archived: 't.archived_at IS NULL',
})

const DEFS: Record<SearchType, Def> = {
  issue: REC('issue', 't.body'),
  question: REC('question', 't.body'),
  decision: REC('decision', 't.context'),
  spec: REC('spec', vBody('spec_version', 'spec_id', 'current_version', 'body')),
  document: REC('document', vBody('document_version', 'document_id', 'current_version', 'search_text')),
  diagram: REC('diagram', vBody('diagram_version', 'diagram_id', 'current_version', 'search_text'), null),
  chat: {
    from: 'chat_message t JOIN chat_channel c ON c.id = t.channel_id',
    key: "CASE WHEN c.kind IN ('project', 'record') THEN (SELECT code FROM project WHERE id = c.project_id) ELSE 'DM' END",
    project: 'c.project_id',
    title: "t.author || ' · ' || CASE WHEN c.kind IN ('project', 'record') THEN (SELECT code FROM project WHERE id = c.project_id) ELSE 'DM' END",
    body: 't.body',
    status: null,
    date: 't.created_at',
    ftsTitle: false,
    parent: 'c.id',
  },
  pin: {
    from: 'diagram_pin t JOIN diagram d ON d.id = t.diagram_id JOIN question qq ON qq.id = t.question_id',
    key: 'd.key',
    project: 'd.project_id',
    visibility: 'd.visibility',
    title: 'qq.title',
    body: 'qq.body',
    status: 'qq.status',
    date: 't.at',
    ftsTitle: true,
    parent: 'd.id',
    archived: 'd.archived_at IS NULL',
    customerExtra: "qq.visibility = 'customer'",
  },
}

interface Row {
  id: string
  key: string
  project_id: string | null
  title: string
  status: string | null
  parent: string | null
  body: string | null
}

/** Sınır içindeki eşleşme: `doc` = search_doc.id = search_fts.rowid. */
interface Candidate {
  doc: number
  type: SearchType
  date: string
  rank: number
}
/** Türün süzgeçleri (FTS koşulu hariç). */
interface TypeFilter {
  type: SearchType
  sql: string
  params: unknown[]
}
interface Picked {
  rows: Candidate[]
  capped: boolean
}

const typeOrder = Object.fromEntries(SEARCH_TYPES.map((t, i) => [t, i])) as Record<SearchType, number>
/** Aynı puan ve tarihte kararlı sıra (sayfalama): tür, sonra dizin sırası. */
const stable = (a: Candidate, b: Candidate): number => typeOrder[a.type] - typeOrder[b.type] || a.doc - b.doc
const byRecent = (a: Candidate, b: Candidate): number => b.date.localeCompare(a.date) || a.rank - b.rank || stable(a, b)
const byRelevance = (a: Candidate, b: Candidate): number => Math.round(a.rank * 10) - Math.round(b.rank * 10) || b.date.localeCompare(a.date) || stable(a, b)

/** `chat_message t JOIN ...` -> `chat_message t ON t.id = sd.record_id JOIN ...` (kaynak tabloya dizin satırından gidiş). */
const fromDoc = (d: Def): string => d.from.replace(/^(\w+) t/, '$1 t ON t.id = sd.record_id')

export class SearchService {
  /** Eşleşme sayısı bunu aşmıyorsa hepsi tek geçişte işlenir (1. yol). */
  private readonly directMax: number
  /** Tarih penceresinin ilk ve en büyük boyu (2. ve 3. yol). */
  private readonly windowMin: number
  private readonly windowMax: number

  constructor(
    private readonly conn: Db,
    private readonly repo: WorkRepo,
    private readonly cap: number = SEARCH_CANDIDATE_CAP,
  ) {
    this.directMax = cap * 10
    this.windowMin = cap * 2
    this.windowMax = cap * 20
  }

  private get db(): AsyncDb {
    return asyncOf(this.conn)
  }

  /** Bu kimlik bu türü hiç görebilir mi (sohbet: yalnız CEO tam görünümü ve ajan). */
  private typeAllowed(p: Principal, type: SearchType): boolean {
    if (type !== 'chat') return true
    if (p.kind === 'ceo') return !p.customerView
    return p.kind === 'agent'
  }

  private where(p: Principal, scope: Scope, type: SearchType, d: Def, f: { projects: string[] | undefined; status: string[] | undefined; from: string | undefined; to: string | undefined }): TypeFilter | null {
    const w = scope.where({ project: d.project, ...(d.visibility ? { visibility: d.visibility } : {}) })
    const parts = [w.sql]
    const params: unknown[] = [...w.params]
    if (d.archived) parts.push(d.archived)
    if (type === 'chat' && p.kind === 'agent') {
      // ajan: token projelerinin kanalları (kapsam) YA DA yalnız kendi DM'i; başkasının DM'i asla
      parts[0] = `((c.kind = 'project' AND ${w.sql}) OR (c.kind = 'dm' AND c.agent_id = ?))`
      params.splice(w.params.length, 0, p.agentId)
    }
    if (scope.customer && d.customerExtra) parts.push(d.customerExtra)
    if (f.projects) {
      parts.push(f.projects.length ? `${d.project} IN (${placeholders(f.projects.length)})` : '0 = 1')
      params.push(...f.projects)
    }
    if (f.status?.length) {
      if (!d.status) return null // durumu olmayan tür bu süzgeçle elenir
      parts.push(`${d.status} IN (${placeholders(f.status.length)})`)
      params.push(...f.status)
    }
    if (f.from) {
      parts.push(`${d.date} >= ?`) // ISO metin: gün öneki karşılaştırması, tarih dizini kullanılabilir
      params.push(f.from)
    }
    if (f.to) {
      parts.push(`${d.date} < ?`)
      params.push(`${f.to}U`) // 'T'den sonraki harf: o günün bütün anları dahil
    }
    return { type, sql: parts.join(' AND '), params }
  }

  /** Verilen türlerdeki bütün eşleşmeler (az eşleşme ya da seyrek tür), puanıyla. */
  private async allMatches(match: string, types: readonly SearchType[]): Promise<Map<SearchType, Map<number, number>>> {
    const rows = await this.db.all(`SELECT sd.id AS doc, sd.type AS type, bm25(search_fts, 4.0, 1.0) AS rank FROM search_fts CROSS JOIN search_doc sd ON sd.id = search_fts.rowid WHERE search_fts MATCH ? AND sd.type IN (${placeholders(types.length)})`, [match, ...types]) as Array<{ doc: number; type: SearchType; rank: number }>
    const out = new Map<SearchType, Map<number, number>>(types.map((t) => [t, new Map()]))
    for (const r of rows) out.get(r.type)!.set(r.doc, r.rank)
    return out
  }

  /** 1. yol: verilen türlerin bütün eşleşmelerinden süzgeçten geçen en yeniler. */
  private async fromMatches(match: string, filters: readonly TypeFilter[], out: Map<SearchType, Picked>): Promise<void> {
    const matches = await this.allMatches(match, filters.map((f) => f.type))
    for (const f of filters) {
      const ranks = matches.get(f.type)!
      if (!ranks.size) continue
      const d = DEFS[f.type]
      const rows = await this.db.all(`SELECT sd.id AS doc, ${d.date} AS date FROM ${inList('?')} j CROSS JOIN search_doc sd ON sd.id = j.value CROSS JOIN ${fromDoc(d)} WHERE ${f.sql} ORDER BY ${d.date} DESC, t.id LIMIT ?`, [JSON.stringify([...ranks.keys()]), ...f.params, this.cap + 1]) as Array<{ doc: number; date: string }>
      out.set(f.type, this.pick(f.type, rows, ranks))
    }
  }

  /** Tarih sırasındaki satırlardan eşleşenlerin ilk `cap` tanesi. */
  private pick(type: SearchType, rows: ReadonlyArray<{ doc: number; date: string }>, ranks: ReadonlyMap<number, number>): Picked {
    const hits: Candidate[] = []
    for (const r of rows) {
      const rank = ranks.get(r.doc)
      if (rank === undefined) continue
      if (hits.length === this.cap) return { rows: hits, capped: true }
      hits.push({ doc: r.doc, type, date: r.date, rank })
    }
    return { rows: hits, capped: false }
  }

  /** 2. ve 3. yol: çok eşleşen sorguda tarih penceresi; dolmayan ve bitmeyen tür için pencere bir kez büyür, sonra 1. yol. */
  private async fromWindows(match: string, filters: readonly TypeFilter[], out: Map<SearchType, Picked>): Promise<void> {
    const sparse: TypeFilter[] = []
    let pending = filters.map((f) => ({ f, size: this.windowMin }))
    for (let round = 0; pending.length && round < 2; round++) {
      const windows = []
      for (const { f, size } of pending) {
        const d = DEFS[f.type]
        // CROSS JOIN: kaynak tablo tarih (ya da proje/durum) dizininden gezilir, dizin satırı sonra bulunur
        const rows = await this.db.all(`SELECT sd.id AS doc, ${d.date} AS date FROM ${d.from} CROSS JOIN search_doc sd ON sd.type = '${f.type}' AND sd.record_id = t.id WHERE ${f.sql} ORDER BY ${d.date} DESC, t.id LIMIT ?`, [...f.params, size]) as Array<{ doc: number; date: string }>
        windows.push({ f, size, rows })
      }
      const ranks = await this.ranksOf(match, windows.flatMap((x) => x.rows.map((r) => r.doc)))
      pending = []
      for (const { f, size, rows } of windows) {
        const got = this.pick(f.type, rows, ranks)
        if (got.capped || rows.length < size) {
          out.set(f.type, got) // sınır doldu ya da süzülmüş kayıtların tamamı görüldü
          continue
        }
        const next = got.rows.length ? Math.ceil(((size * this.cap) / got.rows.length) * 1.5) : Infinity
        if (round === 0 && next <= this.windowMax) pending.push({ f, size: next })
        else sparse.push(f)
      }
    }
    if (sparse.length) await this.fromMatches(match, sparse, out)
  }

  /** Verilen dizin satırlarından eşleşenler ve puanları, tek FTS geçişinde. */
  private async ranksOf(match: string, docs: readonly number[]): Promise<Map<number, number>> {
    if (!docs.length) return new Map()
    const rows = await this.db.all('SELECT rowid AS doc, bm25(search_fts, 4.0, 1.0) AS rank FROM search_fts WHERE search_fts MATCH ? AND +rowid IN (SELECT value FROM json_each(?))', [match, JSON.stringify(docs)]) as Array<{ doc: number; rank: number }>
    return new Map(rows.map((r) => [r.doc, r.rank]))
  }

  /** Tür başına adaylar (K-5). */
  private async candidates(match: string, filters: readonly TypeFilter[]): Promise<Map<SearchType, Picked>> {
    const out = new Map<SearchType, Picked>()
    if (!filters.length) return out
    const seen = (await this.db.get('SELECT COUNT(*) AS c FROM (SELECT 1 FROM search_fts WHERE search_fts MATCH ? LIMIT ?)', [match, this.directMax + 1]) as { c: number }).c
    if (seen === 0) return out
    if (seen <= this.directMax) await this.fromMatches(match, filters, out)
    else await this.fromWindows(match, filters, out)
    return out
  }

  async search(p: Principal, q: SearchInput): Promise<SearchResult> {
    const match = toMatchQuery(q.q)
    if (!match) return { items: [], total: 0, counts: Object.fromEntries(SEARCH_TYPES.map((t) => [t, 0])), capped: false, cappedTypes: [] }
    // Tek okuma işlemi: aday, puan ve ayrıntı sorguları aynı anlık görüntüyü görür.
    return this.db.readTx(() => this.run(p, q, match))
  }

  private async run(p: Principal, q: SearchInput, match: string): Promise<SearchResult> {
    const limit = Math.min(Math.max(q.limit ?? 20, 1), 50)
    const offset = Math.min(Math.max(q.offset ?? 0, 0), 500)
    // Arşivli proje yalnız CEO tek başına adlandırınca açılır (REQ-4); `projects` ayrıca süzülür: ajanın DM kolu kapsam SQL'inin dışındadır.
    const { scope, ids: projects } = await namedScopeAsync(asAsync(this.repo), p, q.project)
    const selected = new Set(q.type?.length ? q.type : SEARCH_TYPES)
    const input = { projects, status: q.status, from: q.from, to: q.to }
    const filters = SEARCH_TYPES.filter((t) => this.typeAllowed(p, t)).flatMap((t) => this.where(p, scope, t, DEFS[t], input) ?? [])
    const picked = await this.candidates(match, filters)
    const counts: Record<string, number> = Object.fromEntries(SEARCH_TYPES.map((t) => [t, picked.get(t)?.rows.length ?? 0]))
    const rows = SEARCH_TYPES.filter((t) => selected.has(t)).flatMap((t) => picked.get(t)?.rows ?? [])
    const total = rows.length
    rows.sort(q.sort === 'recent' ? byRecent : byRelevance)
    const terms = queryTerms(q.q)
    const items = await Promise.all(rows.slice(offset, offset + limit).map(async (c): Promise<SearchHit> => {
      const d = DEFS[c.type]
      const r = await this.db.get(`SELECT t.id AS id, ${d.key} AS key, ${d.project} AS project_id, ${d.title} AS title, ${d.status ?? 'NULL'} AS status, ${d.parent ?? 'NULL'} AS parent, ${d.body} AS body FROM search_doc sd CROSS JOIN ${fromDoc(d)} WHERE sd.id = ?`, [c.doc]) as Row
      return {
        type: c.type,
        id: r.id,
        key: r.key,
        projectId: r.project_id,
        title: r.title,
        titleMarked: d.ftsTitle ? markText(r.title, terms) : r.title,
        snippet: makeSnippet(r.body ?? '', terms),
        rank: c.rank,
        status: r.status,
        date: c.date,
        parentId: r.parent,
      }
    }))
    const cappedTypes = SEARCH_TYPES.filter((t) => picked.get(t)?.capped === true)
    return { items, total, counts, capped: cappedTypes.some((t) => selected.has(t)), cappedTypes }
  }
}
