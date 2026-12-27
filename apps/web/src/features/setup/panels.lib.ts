import { Archive, Bell, Cpu, Database, FolderPlus, Gauge, Palette, PartyPopper, UserRound, type LucideIcon } from 'lucide-react'
import type { StepKey } from './setupText'

/** Adım başlığındaki simge (renkli yuvarlak). */
export const STEP_ICON: Record<StepKey, LucideIcon> = { admin: UserRound, ortam: Gauge, yedek: Archive, proje: FolderPlus, ajan: Cpu, bildirim: Bell, aktarim: Database, penpot: Palette, bitti: PartyPopper }
