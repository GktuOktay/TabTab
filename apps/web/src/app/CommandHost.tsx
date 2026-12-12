import { useCallback, useMemo } from 'react'
import { useNavigate } from 'react-router-dom'
import { Bell, CircleHelp, Eye, LifeBuoy, FileText, Folder, LayoutGrid, PanelLeft, Palette, Activity, Scale, Settings, ShieldCheck, SquareCheck, Boxes, Inbox } from 'lucide-react'
import { CommandPalette, type PaletteCommand } from '../ui'
import { useScope } from '../mocks/scope'
import { useActions, useAllProjects, useCustomerView, useRecords } from '../data'
import { isVisible } from '../mocks/selectors'
import { MOTION_LABEL, THEME_LABEL, usePreferences, type Motion, type Theme } from './preferences'
import { useOverlays } from './overlays'
import { NAV_GROUPS } from './nav'
import { DATA_SOURCE, repo, type SpecView } from '../repo'
import type { Decision, Issue, Question } from '@tabtab/domain'

interface PaletteRecords {
  questions: Question[]
  specs: SpecView[]
  decisions: Decision[]
  tasks: Issue[]
}
const NO_RECORDS: PaletteRecords = { questions: [], specs: [], decisions: [], tasks: [] }
function usePaletteRecordsMock(open: boolean): PaletteRecords {
  return {
    questions: useRecords('questions', open).data,
    specs: useRecords('specs', open).data,
    decisions: useRecords('decisions', open).data,
    tasks: useRecords('issues', open).data,
  }
}
const usePaletteRecordsHttp = (): PaletteRecords => NO_RECORDS
const usePaletteRecords: (open: boolean) => PaletteRecords = DATA_SOURCE === 'http' ? usePaletteRecordsHttp : usePaletteRecordsMock

/** ⌘K paleti: sayfalar, bölümler, projeler, kayıtlar ve ayar komutları. */
export function CommandHost() {
  const navigate = useNavigate()
  const { paletteOpen, setPalette, openNotifications, toggleSide } = useOverlays()
  const projects = useAllProjects().data
  // http: kayıt listeleri hiç çekilmez; yazılan metin sunucu aramasına gider (`remote`, FTS5). mock: store'dan, palet açıkken.
  const { questions, specs, decisions, tasks } = usePaletteRecords(paletteOpen)
  const customerView = useCustomerView()
  const { scope, setScope } = useScope()
  const { setCustomerView } = useActions()
  const setTheme = usePreferences((s) => s.setTheme)
  const setMotion = usePreferences((s) => s.setMotion)

  const commands = useMemo<PaletteCommand[]>(() => {
    const go = (to: string) => () => navigate(to)
    // Müşteri görünümünde iç kayıt başlıkları (soru, spec, karar, iş) palette sızmaz: tek seçici `isVisible`.
    const vis = <T extends { projectId?: string; visibility?: 'customer' | 'internal' }>(r: T[]) => r.filter((x) => isVisible(x, { customerView, scope }))
    const list: PaletteCommand[] = [
      { id: 'g-waiting', label: 'Pano', group: 'Git', icon: Inbox, run: go('/') },
      { id: 'g-projects', label: 'Tüm projeler', group: 'Git', icon: LayoutGrid, run: go('/projeler') },
      { id: 'g-soru', label: 'Sorular (gelen kutusu)', group: 'Git', icon: CircleHelp, run: () => openNotifications('soru') },
      { id: 'g-onay', label: 'Onaylar', group: 'Git', icon: ShieldCheck, run: go('/onaylar') },
      { id: 'g-bildirim', label: 'Bildirimler', group: 'Git', icon: Bell, run: () => openNotifications('all') },
      { id: 'g-ayar', label: 'Ayarlar', group: 'Ayar', icon: Settings, run: go('/ayarlar') },
      { id: 'g-yardim', label: 'Yardım', group: 'Git', icon: LifeBuoy, keywords: 'kılavuz kullanım kurulum sss yardim rehber', run: go('/yardim') },
      { id: 'g-yardim-mcp', label: 'Yardım: MCP bağlantısı', group: 'Git', icon: LifeBuoy, keywords: 'ajan token claude mcp bağlanma', run: go('/yardim/mcp-baglantisi') },
      { id: 'g-kit', label: 'Bileşen kitabı (geliştirici)', group: 'Git', icon: Boxes, keywords: 'kit ui', run: go('/_kit') },
      ...NAV_GROUPS.flatMap((g) => g.items.filter((i) => i.to !== '/projeler').map((i) => ({ id: `sec-${i.to}`, label: i.label, group: 'Git', icon: i.icon, run: go(i.to) }))),
      ...projects.map((p) => ({ id: `proj-${p.id}`, label: `${p.title} proje sayfası`, group: 'Proje', icon: Folder, run: go(`/projeler/${p.id}`) })),
      ...projects.map((p) => ({ id: `scope-${p.id}`, label: `Kapsam: yalnız ${p.title}`, group: 'Proje', icon: LayoutGrid, run: () => setScope([p.id]) })),
      { id: 'scope-all', label: 'Kapsam: tüm projeler', group: 'Proje', icon: LayoutGrid, run: () => setScope([]) },
      { id: 'side', label: 'Sol menüyü daralt', group: 'Komut', icon: PanelLeft, run: toggleSide },
      { id: 'cust', label: customerView ? 'Müşteri görünümünü kapat' : 'Müşteri görünümünü aç', group: 'Komut', icon: Eye, run: () => void setCustomerView(!customerView) },
      ...(['light', 'system', 'dark'] as Theme[]).map((t) => ({ id: `theme-${t}`, label: `Tema: ${THEME_LABEL[t]}`, group: 'Ayar', icon: Palette, run: () => setTheme(t) })),
      ...(['full', 'reduced', 'off'] as Motion[]).map((m) => ({ id: `motion-${m}`, label: `Hareket: ${MOTION_LABEL[m]}`, group: 'Ayar', icon: Activity, run: () => setMotion(m) })),
      ...vis(questions).map((q) => ({ id: `q-${q.id}`, label: `${q.key} · ${q.title}`, group: 'Soru', icon: CircleHelp, run: go(`/sorular/${q.id}`) })),
      ...vis(specs).map((s) => ({ id: `sp-${s.id}`, label: `${s.key} · ${s.title}`, group: 'Spec', icon: FileText, run: go(`/specler/${s.id}`) })),
      ...vis(decisions).map((d) => ({ id: `d-${d.id}`, label: `${d.key} · ${d.title}`, group: 'Karar', icon: Scale, run: go(`/kararlar/${d.id}`) })),
      ...vis(tasks).map((t) => ({ id: `t-${t.id}`, label: `${t.key} · ${t.title}`, group: 'Görev', icon: SquareCheck, run: go(`/isler/${t.id}`) })),
    ]
    return list
  }, [navigate, setScope, scope, projects, questions, specs, decisions, tasks, customerView, openNotifications, toggleSide, setCustomerView, setTheme, setMotion])

  // http modu: yazılan metin sunucu aramasına (FTS5) gider; görünürlük ve proje kapsamı sunucuda uygulanır (müşteri görünümü dahil).
  const remote = useCallback(async (q: string): Promise<PaletteCommand[]> => {
    const r = await repo.search.query(q)
    if (!r.ok) return []
    const ROUTE = { issue: ['/isler/', 'Görev', SquareCheck], question: ['/sorular/', 'Soru', CircleHelp], decision: ['/kararlar/', 'Karar', Scale], spec: ['/specler/', 'Spec', FileText], document: ['/belgeler/', 'Belge', FileText], diagram: ['/mimari?d=', 'Diyagram', Folder], pin: ['/mimari?d=', 'İğne', Folder] } as const
    return r.data.flatMap((h) => (h.type === 'chat' ? [] : [{ ...h, type: h.type }])).map((h) => {
      const [to, group, icon] = ROUTE[h.type]
      const target = h.type === 'pin' ? (h.parentId ?? h.id) : h.id
      return { id: `srv-${h.type}-${h.id}`, label: `${h.key} · ${h.title}`, group, icon, run: () => navigate(`${to}${target}`) }
    })
  }, [navigate])

  return <CommandPalette open={paletteOpen} onClose={() => setPalette(false)} commands={commands} {...(DATA_SOURCE === 'http' ? { remote, onSeeAll: (q: string) => navigate(`/ara?q=${encodeURIComponent(q)}`) } : {})} />
}
