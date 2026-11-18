import type { Project } from '@tabtab/domain'

/** Logo üst sınırı: 512 KB (dosya boyutu). */
export const LOGO_MAX_BYTES = 512 * 1024
export const LOGO_TYPES = ['image/png', 'image/svg+xml', 'image/jpeg'] as const
export const PROJECTS_KEY = 'tabtab-projeler'

export const PROJECT_STATUS: Record<Project['status'], string> = { active: 'Aktif', paused: 'Beklemede', completed: 'Tamamlandı', archived: 'Arşiv' }

/** Logo dosyası kabul edilir mi? Hata metni ya da null. */
export function logoFileError(file: { type: string; size: number }): string | null {
  if (!(LOGO_TYPES as readonly string[]).includes(file.type)) return 'Yalnız PNG, SVG ya da JPG yüklenebilir.'
  if (file.size > LOGO_MAX_BYTES) return 'Logo en çok 512 KB olabilir.'
  return null
}

/** Store'a yalnız güvenli bir görsel dataURL'si girer (PNG/SVG/JPG, 512 KB'a sığan). */
export function isLogoDataUrl(v: unknown): v is string {
  return typeof v === 'string' && /^data:image\/(png|jpeg|svg\+xml)[;,]/.test(v) && v.length <= Math.ceil(LOGO_MAX_BYTES * 1.4) + 64
}

/** Ad ve kısa koddan benzersiz kimlik üretir. */
export function slugify(s: string): string {
  return s.toLowerCase().replace(/ç/g, 'c').replace(/ğ/g, 'g').replace(/ı/g, 'i').replace(/ö/g, 'o').replace(/ş/g, 's').replace(/ü/g, 'u').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'proje'
}

/** "Yeni Proje" → "YP". En çok iki harf, büyük. */
export function shortOf(title: string): string {
  const words = title.trim().split(/[\s._-]+/).filter(Boolean)
  const s = words.length > 1 ? words[0][0] + words[1][0] : (words[0] ?? 'P').slice(0, 2)
  return s.toLocaleUpperCase('tr-TR')
}

export const PROJECT_COLORS = ['#0C66E4', '#1F845A', '#A54800', '#206A83', '#5E4DB2', '#943D73', '#C9372C', '#626F86']

export function loadSavedProjects(): Project[] | null {
  try {
    const raw = localStorage.getItem(PROJECTS_KEY)
    if (!raw) return null
    const list = JSON.parse(raw) as unknown
    if (!Array.isArray(list)) return null
    return list.filter((p): p is Project => !!p && typeof p === 'object' && typeof (p as Project).id === 'string' && typeof (p as Project).title === 'string' && typeof (p as Project).short === 'string' && typeof (p as Project).color === 'string')
  } catch {
    return null
  }
}

export function saveProjects(list: Project[]) {
  try {
    localStorage.setItem(PROJECTS_KEY, JSON.stringify(list))
  } catch {
    /* depolama dolu ya da kapalı: değişiklik yalnız bu oturumda geçerli */
  }
}

export function clearSavedProjects() {
  try {
    localStorage.removeItem(PROJECTS_KEY)
  } catch {
    /* yok say */
  }
}
