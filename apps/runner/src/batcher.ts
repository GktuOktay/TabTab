import type { Batch, InboxEvent } from './types.js'

// Debounce/toplu işleme: aynı iş kaydına ait olaylar ilk olaydan itibaren `debounceMs` boyunca toplanır; pencere dolunca tek
// çalışma olarak verilir. Olay kimlikleri tekilleştirilir (sunucu imleci güvenlik payıyla geri sarar, aynı olay yeniden gelebilir).

const key = (e: Pick<InboxEvent, 'itemKind' | 'itemId'>): string => `${e.itemKind}:${e.itemId}`

export class Batcher {
  private readonly pending = new Map<string, Batch>()
  private readonly done = new Set<string>()
  private readonly doneOrder: string[] = []

  constructor(private readonly doneLimit = 5000) {}

  /** Yeni (daha önce görülmemiş) olay sayısı. */
  add(events: readonly InboxEvent[], nowMs: number): number {
    let added = 0
    for (const e of events) {
      if (this.done.has(e.id)) continue
      const k = key(e)
      let b = this.pending.get(k)
      if (!b) {
        b = { itemKind: e.itemKind, itemId: e.itemId, itemKey: e.itemKey, projectId: e.projectId, events: [], firstSeenMs: nowMs, labels: [] }
        this.pending.set(k, b)
      }
      if (b.events.some((x) => x.id === e.id)) continue
      b.events.push(e)
      for (const l of e.labels) if (!b.labels.includes(l)) b.labels.push(l)
      added++
    }
    return added
  }

  /** Penceresi dolmuş (ilk olaydan beri `debounceMs` geçmiş) iş kayıtları; kaldırmaz. */
  due(nowMs: number, debounceMs: number): Batch[] {
    return [...this.pending.values()].filter((b) => nowMs - b.firstSeenMs >= debounceMs).sort((a, b) => a.firstSeenMs - b.firstSeenMs)
  }

  /** Bir sonraki pencerenin dolmasına kalan ms (bekleyen yoksa null). */
  nextDueIn(nowMs: number, debounceMs: number): number | null {
    let min: number | null = null
    for (const b of this.pending.values()) {
      const left = Math.max(b.firstSeenMs + debounceMs - nowMs, 0)
      if (min === null || left < min) min = left
    }
    return min
  }

  /** İşlenen iş kaydını kaldırır ve olay kimliklerini "görüldü" olarak işaretler. */
  complete(b: Batch): void {
    this.pending.delete(key(b))
    for (const e of b.events) {
      if (this.done.has(e.id)) continue
      this.done.add(e.id)
      this.doneOrder.push(e.id)
    }
    while (this.doneOrder.length > this.doneLimit) this.done.delete(this.doneOrder.shift()!)
  }

  /** Henüz işlenmemiş en eski olay zamanı (imleç onayı için). */
  earliestPendingAt(): string | null {
    let min: string | null = null
    for (const b of this.pending.values()) for (const e of b.events) if (min === null || e.at < min) min = e.at
    return min
  }

  get size(): number {
    return this.pending.size
  }
}
