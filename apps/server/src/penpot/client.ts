import { readFileSync } from 'node:fs'
import { assertOutsideTx } from '../db/async.js'

// Penpot API istemcisi (yalnız sunucu): zaman ve boyut sınırlı, yönlendirme izlemez, yalnız yapılandırılmış origin'e gider.
// Erişim belirteci yalnız `authorization` başlığında Penpot'a gider; ne bir yanıta ne bir günlüğe yazılır.

export type FetchFn = (input: string, init?: RequestInit) => Promise<Response>

export const META_TIMEOUT_MS = 5_000
export const META_MAX_BYTES = 8 * 1024 * 1024
export const THUMB_MAX_BYTES = 512 * 1024

export interface PenpotMeta {
  fileName: string | null
  pageName: string | null
  boardName: string | null
  thumb: { bytes: Buffer; type: 'image/png' | 'image/jpeg' | 'image/webp' } | null
}

/** Yalnız içerik imzasına (sihirli bayt) göre tür; istemcinin söylediği `content-type` dikkate alınmaz. SVG ve gif bilerek yok. */
export function sniffImage(b: Buffer): 'image/png' | 'image/jpeg' | 'image/webp' | null {
  if (b.length >= 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png'
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg'
  if (b.length >= 12 && b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp'
  return null
}

async function readCapped(res: Response, max: number): Promise<Buffer | null> {
  const len = Number(res.headers.get('content-length') ?? '0')
  if (len > max) return null
  if (!res.body) return Buffer.alloc(0)
  const chunks: Uint8Array[] = []
  let total = 0
  const reader = res.body.getReader()
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.byteLength
    if (total > max) {
      await reader.cancel().catch(() => undefined)
      return null
    }
    chunks.push(value)
  }
  return Buffer.concat(chunks)
}

const obj = (v: unknown): Record<string, unknown> | null => (v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null)
const str = (v: unknown): string | null => (typeof v === 'string' && v.length > 0 ? v.slice(0, 200) : null)
/** Penpot JSON anahtarları sürüme göre camelCase ya da kebab-case gelir. */
const pick = (o: Record<string, unknown> | null, ...keys: string[]): unknown => {
  if (!o) return undefined
  for (const k of keys) if (k in o) return o[k]
  return undefined
}

export class PenpotClient {
  constructor(
    private readonly baseOf: () => Promise<string | null>,
    private readonly fetchFn: FetchFn,
    private readonly token: () => string | null,
  ) {}

  /** Belirteç dosyası/ortam: her çağrıda okunur (dönüşüm yeniden başlatma istemez). */
  static tokenFrom(file: string | undefined, env: string | undefined): () => string | null {
    return () => {
      if (file) {
        try {
          const v = readFileSync(file, 'utf8').trim()
          if (v) return v
        } catch {
          /* dosya yok: ortam değişkenine düş */
        }
      }
      return env ?? null
    }
  }

  private async call(base: string, path: string, body: unknown): Promise<unknown | null> {
    assertOutsideTx('penpot')
    const headers: Record<string, string> = { accept: 'application/json', 'content-type': 'application/json' }
    const t = this.token()
    if (t) headers.authorization = `Token ${t}`
    const url = new URL(`${base}${path}`)
    if (url.origin !== new URL(base).origin) return null
    const res = await this.fetchFn(url.href, { method: 'POST', headers, body: JSON.stringify(body), redirect: 'manual', signal: AbortSignal.timeout(META_TIMEOUT_MS) })
    if (!res.ok) return null
    const buf = await readCapped(res, META_MAX_BYTES)
    if (!buf) return null
    try {
      return JSON.parse(buf.toString('utf8')) as unknown
    } catch {
      return null
    }
  }

  private async image(base: string, uri: string): Promise<PenpotMeta['thumb']> {
    assertOutsideTx('penpot')
    let bytes: Buffer | null
    if (uri.startsWith('data:')) {
      const m = /^data:image\/(?:png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/.exec(uri)
      if (!m || m[1]!.length > THUMB_MAX_BYTES * 2) return null
      bytes = Buffer.from(m[1]!, 'base64')
    } else {
      // Yalnız aynı origin; göreli yol taban adrese çözülür.
      const u = new URL(uri, `${base}/`)
      if (u.origin !== new URL(base).origin) return null
      const res = await this.fetchFn(u.href, { redirect: 'manual', signal: AbortSignal.timeout(META_TIMEOUT_MS), headers: this.token() ? { authorization: `Token ${this.token()}` } : {} })
      if (!res.ok) return null
      bytes = await readCapped(res, THUMB_MAX_BYTES)
    }
    if (!bytes || bytes.length === 0 || bytes.length > THUMB_MAX_BYTES) return null
    const type = sniffImage(bytes)
    return type ? { bytes, type } : null
  }

  /** Dosya adı, sayfa/pano adı ve küçük resim. Ulaşılamazsa `null` (çağıran "unavailable" yazar). */
  async metadata(fileId: string, pageId: string | null, boardId: string | null): Promise<PenpotMeta | null> {
    const base = await this.baseOf()
    if (!base) return null
    try {
      const file = obj(await this.call(base, '/api/rpc/command/get-file', { id: fileId }))
      if (!file) return null
      const fileName = str(file.name)
      const data = obj(file.data)
      const pages = obj(pick(data, 'pagesIndex', 'pages-index'))
      const pageOrder = pick(data, 'pages')
      const pid = pageId ?? (Array.isArray(pageOrder) ? str(pageOrder[0]) : null)
      const page = pid && pages ? obj(pages[pid]) : null
      const pageName = str(page?.name)
      let boardName: string | null = null
      if (boardId && page) {
        const o = obj(page.objects)
        boardName = str(obj(o?.[boardId])?.name)
      }
      let thumb: PenpotMeta['thumb'] = null
      if (boardId) {
        const th = obj(await this.call(base, '/api/rpc/command/get-file-object-thumbnails', { fileId, file_id: fileId }).catch(() => null))
        const uri = th ? th[`${pid ?? ''}/${boardId}`] ?? th[boardId] : null
        if (typeof uri === 'string') thumb = await this.image(base, uri).catch(() => null)
      }
      return { fileName, pageName, boardName, thumb }
    } catch {
      return null
    }
  }
}
