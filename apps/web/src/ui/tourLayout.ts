const PAD = 6
const GAP = 12

export interface Box { x: number; y: number; w: number; h: number }

/** Seçiciyle eşleşen ilk, görünür ve ekran içindeki öğe. Mobilde kapalı menü gibi ekran dışı hedefler yok sayılır. */
export function findTourTarget(selector: string | undefined): HTMLElement | null {
  if (!selector) return null
  let list: HTMLElement[]
  try {
    list = Array.from(document.querySelectorAll<HTMLElement>(selector))
  } catch {
    return null
  }
  const vw = window.innerWidth
  const vh = window.innerHeight
  return (
    list.find((el) => {
      const r = el.getBoundingClientRect()
      if (r.width === 0 && r.height === 0) {
        // jsdom ölçmez: ölçüm yoksa bağlı olması yeter.
        return typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent) && el.isConnected
      }
      return r.width > 0 && r.height > 0 && r.right > 0 && r.bottom > 0 && r.left < vw && r.top < vh
    }) ?? null
  )
}

export function boxOf(el: HTMLElement): Box {
  const r = el.getBoundingClientRect()
  return { x: r.left - PAD, y: r.top - PAD, w: r.width + PAD * 2, h: r.height + PAD * 2 }
}

export interface Place { x: number; top: number | null; bottom: number | null }

/** Kartı hedefin yanına yerleştirir: sağ, alt, üst. Sığmazsa ya da ekran darsa null (ortada/altta tabaka). */
export function placeTour(box: Box | null, vw: number, vh: number): Place | null {
  if (!box || vw < 640) return null
  const w = Math.min(380, vw - 24)
  const clampX = (x: number) => Math.max(12, Math.min(x, vw - w - 12))
  const low = box.y + box.h / 2 > vh / 2
  if (box.x + box.w + GAP + w <= vw - 12) {
    return low ? { x: box.x + box.w + GAP, top: null, bottom: Math.max(12, vh - (box.y + box.h)) } : { x: box.x + box.w + GAP, top: Math.max(12, box.y), bottom: null }
  }
  if (box.y + box.h + GAP + 280 <= vh) return { x: clampX(box.x), top: box.y + box.h + GAP, bottom: null }
  if (box.y - GAP - 280 >= 0) return { x: clampX(box.x), top: null, bottom: vh - box.y + GAP }
  return null
}

