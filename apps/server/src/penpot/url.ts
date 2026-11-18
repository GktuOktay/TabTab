// Penpot adres ayrıştırma ve SSRF koruması: yalnız yapılandırılmış Penpot origin'i kabul edilir (protokol + ana makine + port).
// Adres `#/workspace?team-id=…&file-id=…&page-id=…&board-id=…` ya da `#/view?…` biçimindedir; kalan her parametre atılır.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export interface ParsedPenpotUrl {
  /** Normalleştirilmiş adres (origin + hash yolu + yalnız bilinen parametreler). */
  url: string
  fileId: string
  pageId: string | null
  boardId: string | null
  teamId: string | null
}

export type PenpotUrlError = 'invalid_url' | 'host_mismatch' | 'not_a_file_link'

/** Taban adres: kimlik bilgisi/sorgu/hash yok, yalnız http(s). Geçersizse null. */
export function normalizeBase(raw: string | null | undefined): string | null {
  if (!raw) return null
  try {
    const u = new URL(raw)
    if ((u.protocol !== 'http:' && u.protocol !== 'https:') || u.username || u.password) return null
    return `${u.origin}${u.pathname.replace(/\/+$/, '')}`
  } catch {
    return null
  }
}

export function parsePenpotUrl(raw: string, base: string): { ok: true; value: ParsedPenpotUrl } | { ok: false; error: PenpotUrlError } {
  let u: URL
  let b: URL
  try {
    u = new URL(raw)
    b = new URL(base)
  } catch {
    return { ok: false, error: 'invalid_url' }
  }
  if ((u.protocol !== 'http:' && u.protocol !== 'https:') || u.username || u.password) return { ok: false, error: 'invalid_url' }
  // SSRF: başka ana makine/port/protokol reddedilir (URL sınıfı alt alan, IPv6 ve ondalık IP biçimlerini normalleştirir).
  if (u.origin !== b.origin) return { ok: false, error: 'host_mismatch' }
  const basePath = b.pathname.replace(/\/+$/, '')
  if (basePath && !(u.pathname === basePath || u.pathname.startsWith(`${basePath}/`))) return { ok: false, error: 'host_mismatch' }

  const hash = u.hash.replace(/^#/, '')
  const qi = hash.indexOf('?')
  const route = (qi === -1 ? hash : hash.slice(0, qi)).replace(/^\/+/, '')
  const params = new URLSearchParams(qi === -1 ? '' : hash.slice(qi + 1))
  for (const [k, v] of u.searchParams) if (!params.has(k)) params.set(k, v)
  const kind = route.startsWith('view') ? 'view' : route.startsWith('workspace') ? 'workspace' : null
  const pick = (k: string): string | null => {
    const v = params.get(k)
    return v !== null && UUID.test(v) ? v.toLowerCase() : null
  }
  const fileId = pick('file-id')
  if (!kind || !fileId) return { ok: false, error: 'not_a_file_link' }
  const pageId = pick('page-id')
  const boardId = pick('board-id')
  const teamId = pick('team-id')
  const out = new URLSearchParams()
  if (teamId) out.set('team-id', teamId)
  out.set('file-id', fileId)
  if (pageId) out.set('page-id', pageId)
  if (boardId) out.set('board-id', boardId)
  if (kind === 'view') out.set('section', 'interactions')
  return { ok: true, value: { url: `${b.origin}${basePath}/#/${kind}?${out.toString()}`, fileId, pageId, boardId, teamId } }
}
