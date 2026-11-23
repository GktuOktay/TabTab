import {
  Archive, ArrowRightLeft, Bell, Bot, BookOpen, Cable, CircleCheck, CircleHelp, Clock, Compass, Copy, Database, Download, Eye, FileText, Flag, Folder, GitBranch, Globe, Hand, House,
  KeyRound, Laptop, LayoutDashboard, Lightbulb, ListChecks, Lock, MousePointerClick, Package, PenLine, PenTool, Play, Plug, Power, RefreshCw, RotateCcw, Rocket, Save, Search, Send,
  Settings, ShieldCheck, Smartphone, Terminal, Trash2, TriangleAlert, Upload, UserCheck, UserRound, Workflow, Wrench, Zap, Info, Check, Circle,
  type LucideIcon,
} from 'lucide-react'

/** Kılavuzlarda `:ikon-adı:` ile kullanılabilen simgeler (lucide, tek tek içe aktarılır). Bilinmeyen ad düz daire olur. */
export const HELP_ICONS: Record<string, LucideIcon> = {
  archive: Archive, 'arrow-right-left': ArrowRightLeft, bell: Bell, bot: Bot, 'book-open': BookOpen, cable: Cable, 'circle-check': CircleCheck, 'circle-help': CircleHelp, clock: Clock,
  compass: Compass, copy: Copy, database: Database, download: Download, eye: Eye, 'file-text': FileText, flag: Flag, folder: Folder, 'git-branch': GitBranch, globe: Globe, hand: Hand,
  house: House, 'key-round': KeyRound, laptop: Laptop, 'layout-dashboard': LayoutDashboard, lightbulb: Lightbulb, 'list-checks': ListChecks, lock: Lock,
  'mouse-pointer-click': MousePointerClick, package: Package, 'pen-line': PenLine, 'pen-tool': PenTool, play: Play, plug: Plug, power: Power, 'refresh-cw': RefreshCw,
  'rotate-ccw': RotateCcw, rocket: Rocket, save: Save, search: Search, send: Send, settings: Settings, 'shield-check': ShieldCheck, smartphone: Smartphone, terminal: Terminal,
  'trash-2': Trash2, 'triangle-alert': TriangleAlert, upload: Upload, 'user-check': UserCheck, 'user-round': UserRound, workflow: Workflow, wrench: Wrench, zap: Zap, info: Info, check: Check,
}

export const iconOf = (name?: string): LucideIcon => (name && HELP_ICONS[name]) || Circle
