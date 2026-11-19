import { useEffect, useMemo } from 'react'
import { create } from 'zustand'
import { useAgentList, useIssueMeta, useProject } from '../../data'
import { useScope } from '../../mocks/scope'
import type { FilterState } from '../../ui'
import { DEFAULT_PROPS, normalizeLayout, type Ctx, type DisplayLike } from './model'

/** Kapsama göre durum, etiket, cycle, modül, ajan listeleri. */
export function useIssueCtx(): Ctx {
  const { ids, projects, multi } = useScope()
  const { data: meta } = useIssueMeta()
  const agents = useAgentList()
  return useMemo(() => {
    const set = new Set(ids)
    const mine = <T extends { projectId: string }>(xs: T[]) => xs.filter((x) => set.has(x.projectId))
    return { states: mine(meta.states), labels: mine(meta.labels), cycles: mine(meta.cycles), modules: mine(meta.modules), agents, projects, multi }
  }, [ids, projects, multi, meta, agents])
}

/** Tüm projelerin bağlamı (detay sayfası, tek kayıt için). */
export function useCtxForProject(projectId: string): Ctx {
  const { data: meta } = useIssueMeta()
  const agents = useAgentList()
  const project = useProject(projectId)
  return useMemo(() => {
    const mine = <T extends { projectId: string }>(xs: T[]) => xs.filter((x) => x.projectId === projectId)
    return { states: mine(meta.states), labels: mine(meta.labels), cycles: mine(meta.cycles), modules: mine(meta.modules), agents, projects: project ? [project] : [], multi: false }
  }, [projectId, meta, agents, project])
}

/* ---------- görünüm ayarları (kalıcı) ---------- */

const DISPLAY_KEY = 'tabtab-isler-gorunum'

export type DisplayState = DisplayLike
interface DisplayStore extends DisplayState {
  set: (patch: Partial<DisplayState>) => void
}

export const DISPLAY_DEFAULT: DisplayState = { layout: 'list', group: 'state', subGroup: 'none', showSub: true, props: DEFAULT_PROPS }

function loadDisplay(): DisplayState {
  try {
    const raw = localStorage.getItem(DISPLAY_KEY)
    if (!raw) return DISPLAY_DEFAULT
    const v = { ...DISPLAY_DEFAULT, ...(JSON.parse(raw) as Partial<DisplayState>) }
    return { ...v, layout: normalizeLayout(v.layout) }
  } catch {
    return DISPLAY_DEFAULT
  }
}

export const useDisplay = create<DisplayStore>()((set, get) => ({
  ...loadDisplay(),
  set: (patch) => {
    set(patch)
    const { layout, group, subGroup, showSub, props } = get()
    try {
      localStorage.setItem(DISPLAY_KEY, JSON.stringify({ layout, group, subGroup, showSub, props }))
    } catch {
      /* yazılamazsa oturumda kalır */
    }
  },
}))

/* ---------- kayıtlı görünümler (kalıcı) ---------- */

const VIEWS_KEY = 'tabtab-isler-kayitli'

export interface SavedIssueView {
  id: string
  label: string
  state: FilterState
  display: DisplayState
  sort: string
}
interface ViewsStore {
  views: SavedIssueView[]
  add: (v: Omit<SavedIssueView, 'id'>) => SavedIssueView
  remove: (id: string) => void
}

function loadViews(): SavedIssueView[] {
  try {
    const raw = localStorage.getItem(VIEWS_KEY)
    return raw ? (JSON.parse(raw) as SavedIssueView[]).map((v) => ({ ...v, display: { ...v.display, layout: normalizeLayout(v.display.layout) } })) : []
  } catch {
    return []
  }
}
const saveViews = (views: SavedIssueView[]) => {
  try {
    localStorage.setItem(VIEWS_KEY, JSON.stringify(views))
  } catch {
    /* yazılamazsa oturumda kalır */
  }
}

export const useSavedViews = create<ViewsStore>()((set, get) => ({
  views: loadViews(),
  add: (v) => {
    const view = { ...v, id: `v-${Date.now().toString(36)}` }
    const views = [...get().views, view]
    saveViews(views)
    set({ views })
    return view
  },
  remove: (id) => {
    const views = get().views.filter((x) => x.id !== id)
    saveViews(views)
    set({ views })
  },
}))

/* ---------- kısayol: C ---------- */

function isTyping(el: Element | null): boolean {
  if (!el) return false
  const tag = el.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (el as HTMLElement).isContentEditable
}

/** `C` tuşuyla iş oluştur. Yazı alanındayken ya da bir katman açıkken çalışmaz. IssuesPage'de etkinleştirilir. */
export function useCreateShortcut(open: () => void, enabled = true) {
  useEffect(() => {
    if (!enabled) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== 'c' || e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented) return
      if (isTyping(document.activeElement) || document.querySelector('[role="dialog"][aria-modal="true"]')) return
      e.preventDefault()
      open()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [open, enabled])
}
