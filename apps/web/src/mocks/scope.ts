import { useCallback, useEffect, useMemo, useRef } from 'react'
import { useParams, useSearchParams } from 'react-router-dom'
import { useStore, type MockData } from './store'
import { useRawProjects } from '../data/allProjects'
import { useCustomerView, useSource, type SourceKey } from '../data/records'
import { isVisible } from './selectors'
import type { Project, Visibility } from '@tabtab/domain'

/** `?p=` parametresi: virgülle ayrılmış proje id'leri (`?p=sr,ia`). Yok ya da boş = tüm projeler. */
export const SCOPE_PARAM = 'p'

const key = (ids: string[]) => ids.join(',')

function parseScope(raw: string | null, projects: Project[]): string[] {
  if (!raw) return []
  return [...new Set(raw.split(',').filter((id) => projects.some((p) => p.id === id)))]
}

export interface ScopeApi {
  /** Seçili proje id'leri; boş = tüm projeler. */
  scope: string[]
  /** Kapsamdaki proje id'leri (boşsa hepsi). Süzgeçte bunu kullanın. */
  ids: string[]
  /** Kapsamdaki projeler. */
  projects: Project[]
  isAll: boolean
  /** Birden çok proje görünüyor: Proje sütunu ve rozet gösterilmeli. */
  multi: boolean
  /** Tek proje görünüyorsa id'si. */
  single: string | null
  setScope: (ids: string[]) => void
  /** Bir projeyi kapsama ekler/çıkarır. Hepsi seçilirse "tüm projeler"e döner. */
  toggle: (id: string) => void
}

/** Global kapsam (store + URL). Okuma ve yazma; URL senkronu AppShell'deki `useScopeSync` yapar. */
export function useScope(): ScopeApi {
  const scope = useStore((s) => s.scope)
  const all = useRawProjects().data
  const setScopeRaw = useStore((s) => s.setScope)
  const projects = useMemo(() => (scope.length ? all.filter((p) => scope.includes(p.id)) : all), [scope, all])
  const ids = useMemo(() => projects.map((p) => p.id), [projects])
  const setScope = useCallback((next: string[]) => setScopeRaw(next.length >= all.length ? [] : next), [setScopeRaw, all.length])
  const toggle = useCallback(
    (id: string) => {
      const cur = scope.length ? scope : all.map((p) => p.id)
      const next = cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]
      // Hiçbiri kalmazsa son seçili proje kalır: boş kapsam "tümü" demektir.
      setScope(next.length ? next : [id])
    },
    [scope, all, setScope],
  )
  return { scope, ids, projects, isAll: scope.length === 0, multi: ids.length > 1, single: ids.length === 1 ? ids[0] : null, setScope, toggle }
}

/** Adresteki `?p=` kapsama işlendi mi? İşlenmeden kapsama bağlı istek atılırsa süzgeçsiz bir ilk istek gider. */
export function useScopeSettled(): boolean {
  const [params] = useSearchParams()
  const projects = useRawProjects().data
  const scope = useStore((s) => s.scope)
  return key(parseScope(params.get(SCOPE_PARAM), projects)) === key(scope)
}

/**
 * Kapsam ile URL `?p=` iki yönlü eşitlenir (AppShell bir kez çağırır).
 * URL'ye gelen dolu `?p=` kazanır (bağlantı paylaşımı, geri tuşu); `?p=` olmayan bir adrese gidilirse mevcut kapsam adrese yazılır;
 * kapsam menüden değişirse adres güncellenir. Diğer sorgu parametreleri (süzgeç, sıralama) korunur.
 */
export function useScopeSync() {
  const [params, setParams] = useSearchParams()
  const projects = useRawProjects().data
  const scope = useStore((s) => s.scope)
  const setScope = useStore((s) => s.setScope)
  const lastUrl = useRef<string | null>(null)
  const raw = params.get(SCOPE_PARAM)

  useEffect(() => {
    // http modunda projeler yüklenene kadar adres kapsamı korunur (yüklenmeden doğrulanamaz).
    if (!projects.length) return
    // Arşivlenen (ya da artık görünmeyen) proje kapsamdan düşer (spec-0018 REQ-4): önce depodaki kapsam temizlenir, sonra adres eşitlenir.
    const live = scope.filter((id) => projects.some((p) => p.id === id))
    if (live.length !== scope.length) {
      setScope(live)
      return
    }
    const urlKey = key(parseScope(raw, projects))
    const storeKey = key(scope)
    const urlChanged = lastUrl.current !== urlKey
    lastUrl.current = urlKey
    if (urlKey === storeKey) return
    if (urlChanged && urlKey) {
      setScope(parseScope(raw, projects))
      return
    }
    // Adres boş ya da kapsam değişti: kapsamı adrese yaz.
    setParams(
      (prev) => {
        const p = new URLSearchParams(prev)
        if (scope.length) p.set(SCOPE_PARAM, key(scope))
        else p.delete(SCOPE_PARAM)
        return p
      },
      { replace: true },
    )
  }, [raw, scope, projects, setScope, setParams])
}

type ScopedKey =
  | 'issues'
  | 'questions'
  | 'decisions'
  | 'specs'
  | 'approvals'
  | 'requirements'
  | 'risks'
  | 'deliveries'
  | 'reports'
  | 'docs'
  | 'phases'
  | 'workPackages'
  | 'cycles'
  | 'modules'
  | 'labels'
  | 'goals'
  | 'expectations'

/**
 * Kapsamdaki projelerin kayıtları. Müşteri görünümü uygulanır; arşivli işler (`issues`) gizlenir.
 * Örn. `useScopedRecords('questions')`.
 */
/**
 * Kapsamdaki projelerin kayıtları. Müşteri görünümü uygulanır; arşivli işler (`issues`) gizlenir.
 * Taşınan türler (§12.2) veri katmanından (mock: store, http: sunucu) gelir; B2 türleri mock store'dadır (http'de boş).
 * Örn. `useScopedRecords('questions')`.
 */
export function useScopedRecords<K extends ScopedKey>(type: K) {
  const source = useSource(type as SourceKey)
  const customerView = useCustomerView()
  const { ids } = useScope()
  return useMemo(() => {
    let rows = (source as Array<{ projectId: string; visibility?: Visibility; archived?: boolean }>).filter((r) => isVisible(r, { customerView, scope: ids }))
    if (type === 'issues') rows = rows.filter((r) => !r.archived)
    return rows as unknown as MockData[K]
  }, [source, ids, customerView, type])
}

/**
 * Geçiş kancası (eski `useParams().projectId` yerine): kayıt detay adresinde (`:id`) kaydın projesi,
 * aksi hâlde kapsamın ilk projesi, o da yoksa son aktif proje. Yeni ekranlar `useScope`/`useScopedRecords` kullanmalı.
 */
export function useScopeProjectId(): string {
  const { id } = useParams()
  const fromRecord = useStore((s) => {
    if (!id) return undefined
    return (
      s.questions.find((x) => x.id === id) ??
      s.decisions.find((x) => x.id === id) ??
      s.specs.find((x) => x.id === id) ??
      s.docs.find((x) => x.id === id) ??
      s.issues.find((x) => x.id === id)
    )?.projectId
  })
  const scope = useStore((s) => s.scope)
  const active = useStore((s) => s.activeProjectId)
  return fromRecord ?? scope[0] ?? active
}

/** Adrese kapsamı ekler: `useScopedTo()('/sorular')` → `/sorular?p=sr,ia` (kapsam boşsa `?p=` yok). */
export function useScopedTo(): (path: string) => string {
  const scope = useStore((s) => s.scope)
  return useCallback((path: string) => (scope.length ? `${path}${path.includes('?') ? '&' : '?'}${SCOPE_PARAM}=${key(scope)}` : path), [scope])
}
