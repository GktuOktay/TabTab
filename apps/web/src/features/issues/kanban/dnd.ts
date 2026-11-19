import type { Issue } from '@tabtab/domain'
import { issueSortKey } from '@tabtab/domain'

// Kanban sürükle-bırak mantığı: saf yardımcılar (test edilebilir) ve işaretçi hedef bulma. Bağımlılık yok; dokunma,
// fare ve klavye aynı `DropTarget` modeline iner.

export interface DropTarget {
  /** Yüzme şeridi kimliği (şerit yoksa `all`). */
  lane: string
  /** Sütun kimliği (grup anahtarı). */
  col: string
  /** Sürüklenen kart çıkarıldıktan sonraki listedeki ekleme dizini. */
  index: number
}

export const sortedByKey = (items: Issue[]): Issue[] => [...items].sort((a, b) => (issueSortKey(a) < issueSortKey(b) ? -1 : issueSortKey(a) > issueSortKey(b) ? 1 : a.sequence - b.sequence))

/**
 * Hedef sütundaki komşular: `list` sürüklenen kart çıkarılmış sütun listesidir. Aynı proje dışındaki komşular atlanır
 * (sunucu başka projenin komşusunu 422 ile reddeder): üstte en yakın, altta en yakın aynı proje kartı.
 */
export function neighbours(list: Issue[], index: number, projectId: string): { after: string | null; before: string | null } {
  let after: string | null = null
  for (let i = Math.min(index, list.length) - 1; i >= 0; i--) {
    if (list[i]!.projectId === projectId) {
      after = list[i]!.id
      break
    }
  }
  let before: string | null = null
  for (let i = Math.max(index, 0); i < list.length; i++) {
    if (list[i]!.projectId === projectId) {
      before = list[i]!.id
      break
    }
  }
  return { after, before }
}

/** Klavye taşıması: bir adım (sol/sağ sütun, yukarı/aşağı sıra). Sınırlar aşılmaz. */
export function stepTarget(cur: DropTarget, key: 'ArrowLeft' | 'ArrowRight' | 'ArrowUp' | 'ArrowDown', cols: Array<{ id: string; count: number }>): DropTarget {
  const ci = Math.max(0, cols.findIndex((c) => c.id === cur.col))
  if (key === 'ArrowUp') return { ...cur, index: Math.max(0, cur.index - 1) }
  if (key === 'ArrowDown') return { ...cur, index: Math.min(cols[ci]!.count, cur.index + 1) }
  const nc = Math.min(cols.length - 1, Math.max(0, ci + (key === 'ArrowRight' ? 1 : -1)))
  return { ...cur, col: cols[nc]!.id, index: Math.min(cur.index, cols[nc]!.count) }
}

const near = (v: number, lo: number, hi: number) => (v < lo ? lo - v : v > hi ? v - hi : 0)

/** İşaretçi konumundan hedef: en yakın sütun, içinde kartların orta çizgisine göre sıra. */
export function locate(root: HTMLElement, x: number, y: number, dragId: string): DropTarget | null {
  let best: { el: HTMLElement; d: number } | null = null
  for (const el of Array.from(root.querySelectorAll<HTMLElement>('[data-kb-col]'))) {
    const r = el.getBoundingClientRect()
    const d = near(x, r.left, r.right) ** 2 + near(y, r.top, r.bottom) ** 2
    if (!best || d < best.d) best = { el, d }
  }
  if (!best) return null
  const cards = Array.from(best.el.querySelectorAll<HTMLElement>('[data-kb-card]')).filter((c) => c.dataset.kbCard !== dragId)
  let index = 0
  for (const c of cards) {
    const r = c.getBoundingClientRect()
    if (r.top + r.height / 2 < y) index++
  }
  return { lane: best.el.dataset.kbLane ?? 'all', col: best.el.dataset.kbCol ?? '', index }
}

/** Kenara yaklaşınca otomatik kaydırma hızı (px/kare): kenardan `edge` px içindeyse, yaklaştıkça artar. */
export function edgeSpeed(pos: number, lo: number, hi: number, edge = 64, max = 18): number {
  const clamp = (n: number) => Math.min(1, Math.max(0, n))
  if (pos < lo + edge) return -Math.ceil(max * clamp((lo + edge - pos) / edge))
  if (pos > hi - edge) return Math.ceil(max * clamp((pos - (hi - edge)) / edge))
  return 0
}
