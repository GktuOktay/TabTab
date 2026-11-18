// Satır tabanlı fark (imza ekranı: önceki sürümle karşılaştırma). LCS; çok büyük girdide ortak baş/son kırpılıp kalan
// blok sil+ekle olarak verilir (sınır: n*m > 4M).

export interface DiffLine {
  op: 'eq' | 'add' | 'del'
  text: string
}

const MAX_CELLS = 4_000_000

export function diffLines(a: string, b: string): DiffLine[] {
  const x = a.split('\n')
  const y = b.split('\n')
  let start = 0
  while (start < x.length && start < y.length && x[start] === y[start]) start++
  let endX = x.length
  let endY = y.length
  while (endX > start && endY > start && x[endX - 1] === y[endY - 1]) {
    endX--
    endY--
  }
  const out: DiffLine[] = x.slice(0, start).map((text) => ({ op: 'eq', text }))
  const mx = x.slice(start, endX)
  const my = y.slice(start, endY)
  if (mx.length * my.length > MAX_CELLS) {
    out.push(...mx.map((text) => ({ op: 'del' as const, text })), ...my.map((text) => ({ op: 'add' as const, text })))
  } else {
    const w = my.length + 1
    const t = new Uint32Array((mx.length + 1) * w)
    for (let i = mx.length - 1; i >= 0; i--) for (let j = my.length - 1; j >= 0; j--) t[i * w + j] = mx[i] === my[j] ? t[(i + 1) * w + j + 1]! + 1 : Math.max(t[(i + 1) * w + j]!, t[i * w + j + 1]!)
    let i = 0
    let j = 0
    while (i < mx.length && j < my.length) {
      if (mx[i] === my[j]) {
        out.push({ op: 'eq', text: mx[i]! })
        i++
        j++
      } else if (t[(i + 1) * w + j]! >= t[i * w + j + 1]!) out.push({ op: 'del', text: mx[i++]! })
      else out.push({ op: 'add', text: my[j++]! })
    }
    while (i < mx.length) out.push({ op: 'del', text: mx[i++]! })
    while (j < my.length) out.push({ op: 'add', text: my[j++]! })
  }
  out.push(...x.slice(endX).map((text) => ({ op: 'eq' as const, text })))
  return out
}
