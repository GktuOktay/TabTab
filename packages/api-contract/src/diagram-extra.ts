import { z, Ulid, IsoDateTime, Actor } from './common.js'

// WP-6: diyagram tuvali ek sözleşmeleri. İğne konuşma dizisi (CEO ve ajan), CEO işaretleri (iş üretir), öneri katmanı verisi.
// Serbest metin (soru başlığı, mesaj, işaret metni) ajan/CEO yazımıdır: ekranda ve MCP'de yalnız düz metin ve `untrusted`.

const Id = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[A-Za-z0-9_.:-]+$/)

export const PinMessage = z.strictObject({ id: Ulid, pinId: Ulid, by: Actor, role: z.enum(['ceo', 'agent']), text: z.string(), at: IsoDateTime }).openapi('PinMessage')
export const CreatePinMessageInput = z.strictObject({ text: z.string().trim().min(1).max(4000) }).openapi('CreatePinMessageInput')

export const DiagramPinThread = z
  .strictObject({
    id: Ulid,
    diagramId: Ulid,
    nodeId: z.string().nullable(),
    edgeId: z.string().nullable(),
    by: Actor,
    at: IsoDateTime,
    question: z.strictObject({ id: Ulid, key: z.string(), title: z.string(), status: z.string() }),
    messages: z.array(PinMessage),
  })
  .openapi('DiagramPinThread')
export const DiagramPinThreadList = z.array(DiagramPinThread).openapi('DiagramPinThreadList')

export const CreateDiagramMarkInput = z
  .strictObject({ nodeIds: z.array(Id).min(1).max(50), text: z.string().trim().min(1).max(2000) })
  .refine((v) => new Set(v.nodeIds).size === v.nodeIds.length, { message: 'duplicate_node' })
  .openapi('CreateDiagramMarkInput')
export const DiagramMark = z
  .strictObject({
    id: Ulid,
    diagramId: Ulid,
    nodeIds: z.array(z.string()),
    text: z.string(),
    by: Actor,
    at: IsoDateTime,
    baseVersion: z.number().int().min(1),
    issueId: Ulid,
    issueKey: z.string(),
    issueStatus: z.string(),
  })
  .openapi('DiagramMark')
export const DiagramMarkList = z.array(DiagramMark).openapi('DiagramMarkList')

/* ---------- öneri katmanı (F-54): mevcut sürüm ile önerilen gövde arasındaki yapısal fark ---------- */

export type OverlayKind = 'added' | 'removed' | 'changed'
export interface DiagramOverlay {
  nodes: Record<string, OverlayKind>
  edges: Record<string, OverlayKind>
  counts: { added: number; removed: number; changed: number }
}
interface OverlayBody {
  nodes: ReadonlyArray<{ id: string }>
  edges: ReadonlyArray<{ id: string }>
}

const canon = (v: unknown): string => JSON.stringify(v, (_k, x: unknown) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : 1))) : x))

/** Eklenen yeşil, silinen kırmızı, değişen kehribar: tuval her öğeyi bu haritayla boyar. Saf fonksiyon (sunucu ve ön yüz aynısını kullanır). */
export function diagramOverlay(current: OverlayBody, proposed: OverlayBody): DiagramOverlay {
  const out: DiagramOverlay = { nodes: {}, edges: {}, counts: { added: 0, removed: 0, changed: 0 } }
  const walk = (a: ReadonlyArray<{ id: string }>, b: ReadonlyArray<{ id: string }>, into: Record<string, OverlayKind>) => {
    const am = new Map(a.map((x) => [x.id, canon(x)]))
    const bm = new Map(b.map((x) => [x.id, canon(x)]))
    for (const [id, c] of bm) {
      const k: OverlayKind | null = !am.has(id) ? 'added' : am.get(id) !== c ? 'changed' : null
      if (k) {
        into[id] = k
        out.counts[k]++
      }
    }
    for (const id of am.keys())
      if (!bm.has(id)) {
        into[id] = 'removed'
        out.counts.removed++
      }
  }
  walk(current.nodes, proposed.nodes, out.nodes)
  walk(current.edges, proposed.edges, out.edges)
  return out
}
