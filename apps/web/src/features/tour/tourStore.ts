import { create } from 'zustand'

interface TourState {
  open: boolean
  start: () => void
  close: () => void
}

/** Başlangıç turunun açık/kapalı durumu; Yardım sayfası, hesap menüsü ve "?" açıklamaları buradan başlatır. */
export const useTour = create<TourState>((set) => ({
  open: false,
  start: () => set({ open: true }),
  close: () => set({ open: false }),
}))
