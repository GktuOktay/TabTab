import { BookA, Bot, Kanban, Box, ChartColumn, CircleDot, FileText, Folder, FolderKanban, MessageCircle, Network, Route, Scale, TriangleAlert, User, CircleHelp, type LucideIcon } from 'lucide-react'

export interface NavItem {
  /** Mutlak adres (kapsam `?p=` sidebar'da eklenir). */
  to: string
  label: string
  icon: LucideIcon
  /** Menü sayacı: kapsamdaki açık sorular / imza bekleyen spec'ler. */
  count?: 'questions' | 'specs'
}

export interface NavGroup {
  id: string
  title: string
  items: NavItem[]
}

/** v2 gruplu global menü: modüller tektir, proje bir filtredir (kapsam). Sıra menü sırasıdır. */
export const NAV_GROUPS: NavGroup[] = [
  {
    id: 'calisma',
    title: 'Çalışma',
    items: [
      { to: '/isler', label: 'İşler', icon: CircleDot },
      { to: '/isler?v=kanban', label: 'Kanban', icon: Kanban },
      { to: '/plan', label: 'Plan', icon: Route },
      { to: '/ajanlar', label: 'Ajanlar', icon: Bot },
      { to: '/sohbet', label: 'Sohbet', icon: MessageCircle },
    ],
  },
  {
    id: 'bilgi',
    title: 'Bilgi',
    items: [
      { to: '/sorular', label: 'Sorular', icon: CircleHelp, count: 'questions' },
      { to: '/kararlar', label: 'Kararlar', icon: Scale },
      { to: '/specler', label: "Spec'ler", icon: FileText, count: 'specs' },
      { to: '/belgeler', label: 'Belgeler', icon: Folder },
      { to: '/mimari', label: 'Mimari', icon: Network },
      { to: '/raporlar', label: 'Raporlar', icon: ChartColumn },
      { to: '/sozluk', label: 'Sözlük', icon: BookA },
    ],
  },
  {
    id: 'musteri',
    title: 'Müşteri',
    items: [
      { to: '/isterler', label: 'İsterler', icon: User },
      { to: '/teslimler', label: 'Teslimler', icon: Box },
      { to: '/riskler', label: 'Riskler', icon: TriangleAlert },
    ],
  },
  {
    id: 'projeler',
    title: 'Projeler',
    items: [{ to: '/projeler', label: 'Projeler', icon: FolderKanban }],
  },
]

/** Eski `/p/:projectId/<bölüm>` adreslerinin yeni karşılığı olan bölümler. */
export const LEGACY_SECTIONS = ['isterler', 'sorular', 'kararlar', 'specler', 'mimari', 'plan', 'ajanlar', 'sohbet', 'raporlar', 'sozluk', 'teslimler', 'riskler', 'belgeler']
