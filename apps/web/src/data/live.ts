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
export const invalidateData = (qc: QueryClient): Promise<void> => qc.invalidateQueries({ predicate: (q) => q.queryKey[0] !== keys.me[0] })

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

  const flush = (): void => {
    flushTimer = undefined
    const batch = [...pending.values()]
    pending.clear()
    for (const k of batch) void qc.invalidateQueries({ queryKey: k })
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
          // Arşivleme/geri alma her modülün listesini, ayrıntısını, özetini ve sayacını değiştirir (sunucu arşivlileri gizler).
          queue(['list'])
          queue(['detail'])
          queue(['sum'])
          queue(keys.counters)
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
