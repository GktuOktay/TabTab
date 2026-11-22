import { create } from 'zustand'
import type { NotificationTab } from '../ui'

export function isNarrow(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia('(max-width: 860px)').matches
}

interface OverlayState {
  paletteOpen: boolean
  ncOpen: boolean
  ncTab: NotificationTab
  sideCollapsed: boolean
  mobSideOpen: boolean
  setPalette: (open: boolean) => void
  openNotifications: (tab?: NotificationTab) => void
  closeNotifications: () => void
  setNcTab: (tab: NotificationTab) => void
  /** Geniş ekranda daralt/genişlet, dar ekranda çekmeceyi aç/kapat. */
  toggleSide: () => void
  closeMobSide: () => void
}

export const useOverlays = create<OverlayState>((set, get) => ({
  paletteOpen: false,
  ncOpen: false,
  ncTab: 'all',
  sideCollapsed: false,
  mobSideOpen: false,
  setPalette: (paletteOpen) => set({ paletteOpen }),
  openNotifications: (tab = 'all') => set({ ncOpen: true, ncTab: tab, paletteOpen: false }),
  closeNotifications: () => set({ ncOpen: false }),
  setNcTab: (ncTab) => set({ ncTab }),
  toggleSide: () => (isNarrow() ? set({ mobSideOpen: !get().mobSideOpen }) : set({ sideCollapsed: !get().sideCollapsed })),
  closeMobSide: () => set({ mobSideOpen: false }),
}))
