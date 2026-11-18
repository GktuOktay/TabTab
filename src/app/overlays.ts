import { create } from 'zustand'
import type { NotificationTab } from '../ui'

export function isNarrow(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia('(max-width: 860px)').matches
}

interface OverlayState {
  paletteOpen: boolean
  ncOpen: boolean
  ncTab: NotificationTab
  quickOpen: boolean
  quickText: string
  projectForm: { open: boolean; id: string | null }
  sideCollapsed: boolean
  mobSideOpen: boolean
  setPalette: (open: boolean) => void
  openNotifications: (tab?: NotificationTab) => void
  closeNotifications: () => void
  setNcTab: (tab: NotificationTab) => void
  openQuick: (text?: string) => void
  closeQuick: () => void
  /** Proje formu: `id` verilirse düzenleme, verilmezse yeni proje. */
  openProjectForm: (id?: string | null) => void
  closeProjectForm: () => void
  /** Geniş ekranda daralt/genişlet, dar ekranda çekmeceyi aç/kapat. */
  toggleSide: () => void
  closeMobSide: () => void
}

export const useOverlays = create<OverlayState>((set, get) => ({
  paletteOpen: false,
  ncOpen: false,
  ncTab: 'all',
  quickOpen: false,
  quickText: '',
  projectForm: { open: false, id: null },
  sideCollapsed: false,
  mobSideOpen: false,
  setPalette: (paletteOpen) => set({ paletteOpen }),
  openNotifications: (tab = 'all') => set({ ncOpen: true, ncTab: tab, paletteOpen: false }),
  closeNotifications: () => set({ ncOpen: false }),
  setNcTab: (ncTab) => set({ ncTab }),
  openQuick: (quickText = '') => set({ quickOpen: true, quickText, paletteOpen: false, ncOpen: false }),
  closeQuick: () => set({ quickOpen: false }),
  openProjectForm: (id = null) => set({ projectForm: { open: true, id }, paletteOpen: false, ncOpen: false }),
  closeProjectForm: () => set({ projectForm: { open: false, id: null } }),
  toggleSide: () => (isNarrow() ? set({ mobSideOpen: !get().mobSideOpen }) : set({ sideCollapsed: !get().sideCollapsed })),
  closeMobSide: () => set({ mobSideOpen: false }),
}))
