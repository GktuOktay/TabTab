import { useEffect } from 'react'
import { useQueryClient, type QueryClient } from '@tanstack/react-query'
import { create } from 'zustand'
import { DATA_SOURCE } from '../repo'
import { chatKeys, keys } from './keys'
import { useTyping } from './typing'

// Gerçek zamanlı olaylar (spec-0002 K-45/K-46, ADR-0006): `GET /api/v1/events` (SSE). Olay yükü yalnız kimlik/tür taşır;
// ilgili sorgular geçersiz kılınır ve sunucudan yeniden okunur (görünürlük süzgeci sunucuda kalır). Bağlantı yokken
// (`status !== 'live'`) 30 sn'lik yedek yoklama devreye girer; bağlanınca durur.

export type LiveStatus = 'off' | 'connecting' | 'live' | 'down'
export const useLiveStatus = create<{ status: LiveStatus }>(() => ({ status: 'off' }))
const setStatus = (status: LiveStatus): void => useLiveStatus.setState({ status })

/** Yedek yoklama aralığı (ms). SSE canlıyken yoklama yoktur. */
export const FALLBACK_POLL_MS = 30_000
/** `refetchInterval` işlevi: http modunda ve SSE canlı değilken yoklar. */
export const fallbackInterval = (): number | false => (DATA_SOURCE === 'http' && useLiveStatus.getState().status !== 'live' ? FALLBACK_POLL_MS : false)

export interface LiveEventMsg {
  id: string
  type: string
  data: Record<string, unknown>
}

const listeners = new Set<(e: LiveEventMsg) => void>()
/** Ham olay aboneliği (tarayıcı bildirimi vb.). */
export const onLiveEvent = (fn: (e: LiveEventMsg) => void): (() => void) => {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}

/** Kayıt türü → liste/ayrıntı anahtarı. */
const PLAN_TYPES = new Set(['plan_item', 'document', 'phase', 'requirement', 'delivery', 'decision', 'risk', 'goal', 'issue', 'project'])
const PLURAL: Record<string, string> = { issue: 'issues', question: 'questions', decision: 'decisions', spec: 'specs', approval: 'approvals', expectation: 'expectations', notification: 'notifications' }
const META_TYPES = new Set(['label', 'cycle', 'module', 'project', 'issue_state'])
const EVENT_NAMES = ['counter', 'notification', 'message', 'record.changed', 'maintenance', 'runner.started', 'runner.finished', 'ready', 'reset'] as const

/**
 * Her şeyi yenile, AMA oturum sorgusunu (`me`) değil: `GET /me` CSRF belirtecini döndürür (rotateCsrf); olay kaynaklı toplu
 * yenileme bunu tetiklerse aynı oturumu paylaşan diğer istemcilerin belirteci düşer.
 */
export const invalidateData = (qc: QueryClient): Promise<void> => qc.invalidateQueries({ predicate: (q) => q.queryKey[0] !== keys.me[0] && q.queryKey[0] !== keys.auditVerify[0] })

/** Arşivleme/geri alma/oluşturma her modülün listesini, ayrıntısını, özetini ve sayacını değiştirir (sunucu arşivlileri gizler). */
/** Yalnız belge `[[bağ]]` sorguları (`['b3','doc',id,'links',n]`): belge gövdesi, sürümler ve diyagramlar değişmez. */
const DOC_LINKS = 'b3:doc-links'
const docLinksFilter = { queryKey: ['b3', 'doc'] as readonly unknown[], predicate: (q: { queryKey: readonly unknown[] }) => q.queryKey[0] === 'b3' && q.queryKey[1] === 'doc' && q.queryKey[3] === 'links' }
const WIDE_KEYS: ReadonlyArray<readonly unknown[]> = [['list'], ['detail'], ['sum'], keys.counters]

type ProjState = { state: string; list: boolean }
type ProjSnap = Map<string, ProjState>

const stateOf = (r: { archivedAt?: unknown; status?: unknown }): string => `${typeof r.archivedAt === 'string' ? r.archivedAt : ''}:${typeof r.status === 'string' ? r.status : ''}`
const idOf = (x: unknown): { id: string; state: string } | null => {
  if (typeof x !== 'object' || x === null) return null
  const r = x as { id?: unknown; archivedAt?: unknown; status?: unknown }
  return typeof r.id === 'string' ? { id: r.id, state: stateOf(r) } : null
}
const isProjectDetailKey = (k: readonly unknown[]): boolean => k[0] === keys.projects[0] && k[1] === 'detail' && typeof k[2] === 'string'

/** Önbellekteki proje sorgularından (liste + tek proje ayrıntıları) id -> durum; liste kaydı ayrıntıya üstündür. */
function projectSnapshot(qc: QueryClient): { snap: ProjSnap; hasList: boolean } {
  const snap: ProjSnap = new Map()
  let hasList = false
  for (const [key, d] of qc.getQueriesData<unknown>({ queryKey: keys.projects })) {
    if (key.length === 1 && Array.isArray(d)) {
      hasList = true
      for (const x of d) {
        const e = idOf(x)
        if (e) snap.set(e.id, { state: e.state, list: true })
      }
    }
  }
  for (const [key, d] of qc.getQueriesData<unknown>({ queryKey: keys.projects })) {
    if (!isProjectDetailKey(key)) continue
    const e = idOf(d)
    if (e && !snap.has(e.id)) snap.set(e.id, { state: e.state, list: false })
  }
  return { snap, hasList }
}

/**
 * Görünür proje kümesi ya da bir projenin arşiv durumu değişti mi? Yeni bağlanan bir ayrıntı sorgusu (tek başına) değişiklik
 * sayılmaz; listede olmayan (yeni) proje, kaybolan proje ya da durumu farklı proje sayılır.
 */
function projectsChanged(base: ProjSnap, now: ProjSnap): boolean {
  for (const [id, b] of base) {
    const n = now.get(id)
    if (!n || n.state !== b.state) return true
  }
  for (const [id, n] of now) if (n.list && !base.has(id)) return true
  return false
}

export interface ConnectOptions {
  url?: string
  EventSourceImpl?: typeof EventSource
  /** Geçersiz kılma birleştirme gecikmesi (ms); olay fırtınasında istek sayısını sınırlar. */
  flushMs?: number
  /** Kalıcı kapanmada (HTTP hatası) yeniden bağlanma gecikmesi (ms). */
  reconnectMs?: number
}

export function connectLive(qc: QueryClient, o: ConnectOptions = {}): () => void {
  const ES = o.EventSourceImpl ?? (typeof EventSource !== 'undefined' ? EventSource : undefined)
  if (!ES) {
    setStatus('down')
    return () => undefined
  }
  const base = o.url ?? `${(import.meta.env.VITE_API_BASE as string | undefined) ?? '/api/v1'}/events`
  const flushMs = o.flushMs ?? 250
  let disposed = false
  let es: EventSource | null = null
  let lastId = ''
  let wasLive = false
  let flushTimer: ReturnType<typeof setTimeout> | undefined
  let retryTimer: ReturnType<typeof setTimeout> | undefined
  const pending = new Map<string, readonly unknown[]>()

  // Proje olayı git/CI/belge eşitlemesinde de gelir: geniş yenileme yalnız görünür proje kümesi ya da bir projenin
  // archivedAt/durumu gerçekten değiştiyse yapılır (liste yenilendikten sonra önbellekteki imza karşılaştırılır).
  let projectCheck = false
  // Taban: bağlanırken ve her geniş yenilemede önbellekteki proje durumu. Liste başka bir yerde (odak, yeni bağlanma) önce
  // yenilenmiş olsa bile olay anında taban ile karşılaştırılır; böylece eski liste/ayrıntı/özet/sayaç kalmaz.
  let projBase: ProjSnap = projectSnapshot(qc).snap
  let baseHasList = projectSnapshot(qc).hasList
  // Bağlandıktan sonra listeden tabana ilk kez giren proje kimlikleri: bu projenin `project` olayı geniş yenilemeyi TEK kez
  // zorlar (yeni proje; belge bağları dahil), kimlik düşer. Bağlanırken tabanda olan projeler buraya girmez.
  const newIds = new Set<string>()
  let forceWide = false
  const unsub = qc.getQueryCache().subscribe((ev) => {
    const q = ev.query
    // Ilk veri: liste tabana ilk kez giriyorsa ya da yeni bir ayrıntı sorgusu bağlandıysa tabana yalnız eklenir (geniş yenileme yok).
    if (ev.type !== 'updated' || q.state.data === undefined) return
    const k = q.queryKey
    if (k.length === 1 && k[0] === keys.projects[0] && !baseHasList && Array.isArray(q.state.data)) {
      const cur = projectSnapshot(qc)
      baseHasList = cur.hasList
      for (const [id, v] of cur.snap) {
        if (projBase.has(id)) continue
        projBase.set(id, v)
        if (v.list) newIds.add(id)
      }
    } else if (isProjectDetailKey(k)) {
      const e = idOf(q.state.data)
      if (e && !projBase.has(e.id)) projBase.set(e.id, { state: e.state, list: false })
    }
  })
  const flush = (): void => {
    flushTimer = undefined
    const batch = [...pending.values()]
    pending.clear()
    const check = projectCheck
    projectCheck = false
    const force = forceWide
    forceWide = false
    const runs = batch.map((k) => (k[0] === DOC_LINKS ? qc.invalidateQueries(docLinksFilter) : qc.invalidateQueries({ queryKey: k })))
    if (!check) return
    void Promise.all(runs).then(() => {
      if (disposed) return
      const cur = projectSnapshot(qc)
      // Liste yenilemesi başarısızsa (eski veri kalır) kontrol kaybolmasın: tabana dokunulmaz, geniş yenileme yapılır.
      const failed = qc.getQueryState(keys.projects)?.status === 'error'
      if (failed || force || !baseHasList || projectsChanged(projBase, cur.snap)) {
        for (const k of WIDE_KEYS) void qc.invalidateQueries({ queryKey: k })
        void qc.invalidateQueries(docLinksFilter) // arşivlenen hedef çözümden düşer: bağ düz metne döner
        if (!failed) {
          newIds.clear() // geniş yenileme her şeyi tazeledi
          projBase = cur.snap
          baseHasList = cur.hasList
        }
      }
    })
  }
  const queue = (key: readonly unknown[]): void => {
    pending.set(JSON.stringify(key), key)
    flushTimer ??= setTimeout(flush, flushMs)
  }

  const handle = (type: string, ev: MessageEvent<string>): void => {
    let data: Record<string, unknown> = {}
    try {
      data = (JSON.parse(ev.data || '{}') as Record<string, unknown>) ?? {}
    } catch {
      /* bozuk yük: yine de ilgili sayaç yenilenir */
    }
    if (ev.lastEventId) lastId = ev.lastEventId
    if (type === 'ready') {
      setStatus('live')
      wasLive = true
      return
    }
    for (const l of [...listeners]) l({ id: ev.lastEventId, type, data })
    if (type === 'reset') {
      useTyping.getState().clear()
      void invalidateData(qc)
      return
    }
    if (type === 'runner.started' || type === 'runner.finished') {
      const rt = data.recordType
      const rid = data.recordId
      if (typeof rt === 'string' && typeof rid === 'string') {
        if (type === 'runner.started') useTyping.getState().start(rt, rid)
        else useTyping.getState().finish(rt, rid)
      }
      return
    }
    if (type === 'counter') {
      queue(keys.counters)
      queue(['dashboard'])
    } else if (type === 'notification') {
      queue(keys.list('notifications'))
      queue(keys.counters)
      queue(['dashboard'])
    } else if (type === 'message') {
      queue(chatKeys.channels)
      if (typeof data.channelId === 'string') queue(chatKeys.messages(data.channelId))
    } else if (type === 'record.changed') {
      const t = String(data.type ?? '')
      const id = String(data.id ?? '')
      if (t === 'issue' || t === 'spec' || t === 'document') queue([DOC_LINKS]) // bağ hedefi oluştu/adı değişti/arşivlendi
      queue(['dashboard']) // Pano özeti kayıt değişikliklerinden (soru, onay, beklenen, iş, teslim...) etkilenir
      if (t === 'channel') queue(chatKeys.channels)
      // WP-4: iş kilidi/ajan değişince Ajanlar masası ve iş satırı rozetleri yenilenir.
      if (t === 'issue_claim' || t === 'agent' || t === 'agent_work_setting' || t === 'issue') queue(['agentwork'])
      // spec-0007: Runner ayarı/ölçümü değişince Runner kartı yenilenir.
      if (t.startsWith('runner_')) queue(['runner'])
      // WP-8: plan kalemi ya da müşteri özetine giren kayıt değişince Plan sayfasının sorguları yenilenir.
      if (PLAN_TYPES.has(t)) queue(['plans'])
      const pl = PLURAL[t]
      if (pl) {
        queue(keys.list(pl))
        if (id) queue(['detail', pl, id])
      } else if (META_TYPES.has(t)) {
        queue(keys.issueMeta)
        if (t === 'project') {
          queue(keys.projects)
          projectCheck = true
          if (id && newIds.delete(id)) forceWide = true
        }
      }
    }
  }

  const open = (): void => {
    if (disposed) return
    if (useLiveStatus.getState().status === 'off') setStatus('connecting')
    es = new ES(lastId ? `${base}?lastEventId=${encodeURIComponent(lastId)}` : base, { withCredentials: true })
    es.addEventListener('open', () => {
      if (!wasLive) return
      // Kopuktan dönüş: sunucu kaçırılanları oynatır; ayrıca güvenlik ağı olarak veri sorguları yenilenir.
      void invalidateData(qc)
    })
    for (const name of EVENT_NAMES) es.addEventListener(name, (ev) => handle(name, ev as MessageEvent<string>))
    es.addEventListener('error', () => {
      const was = useLiveStatus.getState().status === 'live'
      setStatus('down')
      // Akış koptu: kaçan "bitti" olayı yüzünden göstergenin takılı kalmaması için boşaltılır (canlı akış yeniden başlayınca gelir).
      useTyping.getState().clear()
      // Canlıdan düşüşte tek seferlik yenileme: sorgular yedek yoklama aralığını bu yenilemeden sonra kurar.
      if (was) void invalidateData(qc)
      if (es && es.readyState === 2 /* CLOSED: tarayıcı yeniden denemez (401/403/ağ) */) {
        es.close()
        es = null
        retryTimer = setTimeout(open, o.reconnectMs ?? 5000)
      }
    })
  }
  open()

  return () => {
    disposed = true
    unsub()
    if (flushTimer) clearTimeout(flushTimer)
    if (retryTimer) clearTimeout(retryTimer)
    es?.close()
    setStatus('off')
  }
}

/** AppShell'de bir kez bağlanır (yalnız http modunda ve oturum açıkken render edilir). */
function useHttpLiveEvents(): void {
  const qc = useQueryClient()
  useEffect(() => connectLive(qc), [qc])
}
/** Mock modunda QueryClientProvider yoktur ve olay akışı da yoktur: hiçbir şey yapmaz. */
export const useLiveEvents: () => void = DATA_SOURCE === 'http' ? useHttpLiveEvents : () => undefined
