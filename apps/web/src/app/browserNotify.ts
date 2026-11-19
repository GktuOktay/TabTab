import { useEffect, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { useRawProjects, useRecords } from '../data'
import { DATA_SOURCE } from '../repo'
import { keys } from '../data/keys'
import { onLiveEvent, useLiveStatus } from '../data/live'
import { usePreferences } from './preferences'
import { browserAllowed, useServerNotifyPrefs } from './notifyPrefs'

/** Tarayıcı (Web Notifications) bildirimleri: CEO'yu bekleyen yeni soru ve imza/onay için. */

export type BrowserNotifyKind = 'question' | 'imza' | 'approval'
export interface PendingItem {
  id: string
  kind: BrowserNotifyKind
  code: string
  title: string
  href: string
  /** WP-13: proje susturma ve sessiz saat kararı için. */
  projectId?: string
}

export const SEEN_KEY = 'tabtab-bildirim-gorulen'
const SEEN_MAX = 500
const POLL_MS = 30_000

export const KIND_TITLE: Record<BrowserNotifyKind, string> = { question: 'Yeni soru', imza: 'İmza bekliyor', approval: 'Onay bekliyor' }

export type PermissionState = 'granted' | 'denied' | 'default' | 'unsupported'
export function permissionState(): PermissionState {
  return typeof Notification === 'undefined' ? 'unsupported' : Notification.permission
}

/** Ajan metni güvenilmez: düz metin, tek satır, kısaltılmış. (Notification gövdesi HTML yorumlamaz; yine de kontrol karakterlerini atarız.) */
export function plainShort(s: string, max = 120): string {
  // eslint-disable-next-line no-control-regex
  const t = s.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim()
  return t.length > max ? `${t.slice(0, max - 1)}…` : t
}

export function readSeen(): string[] | null {
  try {
    const raw = localStorage.getItem(SEEN_KEY)
    if (raw === null) return null
    const v: unknown = JSON.parse(raw)
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []
  } catch {
    return []
  }
}
function writeSeen(ids: string[]) {
  try {
    localStorage.setItem(SEEN_KEY, JSON.stringify(ids.slice(-SEEN_MAX)))
  } catch {
    /* depolama kapalı: bu oturumdaki bellek kümesi yeter */
  }
}

export function pageIsBackground(): boolean {
  return document.hidden || (typeof document.hasFocus === 'function' && !document.hasFocus())
}

export interface NotifyOptions {
  enabled: boolean
  questions: boolean
  approvals: boolean
  navigate: (to: string) => void
  /** WP-13: sunucu tercihleri yüklüyse kanal/proje/sessiz saat kararı (bu cihazdaki soru/onay anahtarlarına EK olarak). */
  allow?: (item: PendingItem) => boolean
}

/**
 * Yeni öğeleri bulur, görülmüşe ekler, uygunsa bildirim gösterir.
 * `seen` null ise ilk yükleme: eldeki birikim yalnız tohumlanır, bildirim çıkmaz.
 * Sekmeler arası tekrar: bildirimden hemen önce localStorage'daki küme yeniden okunur (en iyi çaba).
 */
export function processItems(items: PendingItem[], memory: Set<string>, seeded: boolean, opts: NotifyOptions): void {
  const stored = readSeen()
  const known = new Set([...memory, ...(stored ?? [])])
  const fresh = items.filter((i) => !known.has(i.id))
  if (fresh.length === 0 && stored !== null) return
  fresh.forEach((i) => memory.add(i.id))
  writeSeen([...known, ...fresh.map((i) => i.id)])
  if (!seeded || stored === null) return
  if (!opts.enabled || permissionState() !== 'granted' || !pageIsBackground()) return
  for (const i of fresh) {
    if (i.kind === 'question' ? !opts.questions : !opts.approvals) continue
    if (opts.allow && !opts.allow(i)) continue
    try {
      const n = new Notification(KIND_TITLE[i.kind], { body: plainShort(`${i.code} · ${i.title}`), icon: '/favicon.svg', tag: i.id })
      n.onclick = () => {
        window.focus()
        opts.navigate(i.href)
        n.close()
      }
    } catch {
      /* bazı tarayıcılar yapıcıyı reddeder (ör. mobil): sessizce geç */
    }
  }
}

/**
 * http: SSE canlıyken (spec-0002) sorgular olaylarla yenilenir, yoklama yoktur; bağlantı yokken yedek olarak yalnız açıkken
 * 30 sn'de bir geçersiz kıl. mock'ta store canlı, yoklama gerekmez.
 */
function useHttpPoll(enabled: boolean) {
  const qc = useQueryClient() // yalnız http'de (QueryClientProvider orada var) çağrılır
  const live = useLiveStatus((s) => s.status === 'live')
  useEffect(() => {
    if (!enabled || live) return
    const t = setInterval(() => {
      void qc.invalidateQueries({ queryKey: keys.list('questions') })
      void qc.invalidateQueries({ queryKey: keys.list('approvals') })
    }, POLL_MS)
    return () => clearInterval(t)
  }, [qc, enabled, live])
}
const usePoll: (enabled: boolean) => void = DATA_SOURCE === 'http' ? useHttpPoll : () => {}

const MSG_SEEN_MAX = 200

/** Ajan mesajı SSE ile geldiğinde (sekme arka plandaysa) tarayıcı bildirimi; gövdede mesaj metni yok, yalnız yazar. */
function useMessageNotify(opts: { enabled: boolean; navigate: (to: string) => void }) {
  const serverPrefs = useServerNotifyPrefs((s) => s.prefs)
  const prefsRef = useRef(serverPrefs)
  const ref = useRef(opts)
  useEffect(() => {
    ref.current = opts
    prefsRef.current = serverPrefs
  })
  const seen = useRef(new Set<string>())
  useEffect(
    () =>
      onLiveEvent((e) => {
        const { enabled, navigate } = ref.current
        // Sunucu 'notification' olayı (bahsedilme, ajan raporu): teslim kararı sunucuda yazım anında verildi (`browser`).
        if (e.type === 'notification') {
          const ch = e.data.channel
          if (e.data.browser !== true || (ch !== 'bahsedilme' && ch !== 'ajan_raporu')) return
          if (!enabled || permissionState() !== 'granted' || !pageIsBackground()) return
          if (e.id) {
            if (seen.current.has(e.id)) return
            seen.current.add(e.id)
          }
          try {
            const n = new Notification(ch === 'bahsedilme' ? 'Senden bahsedildi' : 'Yeni ajan raporu', { icon: '/favicon.svg', tag: e.id || `nt-${String(ch)}` })
            n.onclick = () => {
              window.focus()
              navigate(ch === 'bahsedilme' ? '/sohbet' : '/raporlar')
              n.close()
            }
          } catch {
            /* bazı tarayıcılar yapıcıyı reddeder: sessizce geç */
          }
          return
        }
        if (e.type !== 'message' || typeof e.data.author !== 'string' || e.data.author === 'ceo') return
        if (!enabled || permissionState() !== 'granted' || !pageIsBackground()) return
        // WP-13: sohbet kanalı + proje susturma + sessiz saat (sunucu tercihleri yüklüyse).
        const sp = prefsRef.current
        if (sp && !browserAllowed(sp, { channel: 'sohbet', projectId: typeof e.data.projectId === 'string' ? e.data.projectId : null, urgentApproval: false })) return
        if (e.id) {
          if (seen.current.has(e.id)) return
          seen.current.add(e.id)
          if (seen.current.size > MSG_SEEN_MAX) seen.current.delete(seen.current.values().next().value as string)
        }
        try {
          const n = new Notification('Yeni mesaj', { body: plainShort(`${e.data.author} yazdı`), icon: '/favicon.svg', tag: e.id || `msg-${e.data.author as string}` })
          n.onclick = () => {
            window.focus()
            navigate('/sohbet')
            n.close()
          }
        } catch {
          /* bazı tarayıcılar yapıcıyı reddeder: sessizce geç */
        }
      }),
    [],
  )
}

/** AppShell'de bağlanır. İzni kendisi istemez; yalnız Ayarlar'daki anahtar ister. */
export function useBrowserNotify() {
  const navigate = useNavigate()
  const { browserNotify } = usePreferences()
  // Tarayıcı bildirimi kapalıyken tüm soru/onay listelerini çekmeyiz (http: her sayfada yüzlerce istek); açılınca ilk okuma yalnız tohumlar.
  const questions = useRecords('questions', browserNotify.enabled)
  const approvals = useRecords('approvals', browserNotify.enabled)
  const projects = useRawProjects().data
  const memory = useRef(new Set<string>())
  const seeded = useRef(false)
  const serverPrefs = useServerNotifyPrefs((s) => s.prefs)
  const loadPrefs = useServerNotifyPrefs((s) => s.load)
  useEffect(() => {
    void loadPrefs()
  }, [loadPrefs])

  usePoll(browserNotify.enabled)
  useMessageNotify({ enabled: browserNotify.enabled, navigate })

  useEffect(() => {
    if (questions.status !== 'ready' || approvals.status !== 'ready') return
    const code = (projectId: string) => projects.find((p) => p.id === projectId)?.key ?? ''
    const items: PendingItem[] = [
      ...questions.data
        .filter((q) => q.status === 'open')
        // Netleştirme sonrası ajan yanıtı soruyu yeniden "cevap bekliyor" yapar: bekleme turu (yorum sayısı) kimliğe girer.
        .map((q): PendingItem => ({ id: `${q.id}#${q.comments.length}`, kind: 'question', code: code(q.projectId), title: q.title, href: `/sorular/${q.id}`, projectId: q.projectId })),
      ...approvals.data
        .filter((a) => a.status === 'pending')
        .map((a): PendingItem => ({
          id: a.id,
          kind: a.type === 'imza' ? 'imza' : 'approval',
          code: code(a.projectId),
          title: a.title || a.action,
          href: a.type === 'imza' && a.specId ? `/specler/${a.specId}` : '/onaylar',
          projectId: a.projectId,
        })),
    ]
    // WP-13: sunucu tercihleri (kanal, proje susturma, sessiz saat; acil onay istisnası) yüklüyse karar onlarındır.
    const allow = serverPrefs ? (i: PendingItem) => browserAllowed(serverPrefs, { channel: i.kind === 'question' ? 'soru' : 'onay', projectId: i.projectId ?? null, urgentApproval: i.kind !== 'question' }) : undefined
    processItems(items, memory.current, seeded.current, { ...browserNotify, navigate, ...(allow ? { allow } : {}) })
    seeded.current = true
  }, [questions.data, questions.status, approvals.data, approvals.status, projects, browserNotify, navigate, serverPrefs])
}
