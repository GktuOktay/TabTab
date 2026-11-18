import { fileTypeFromBuffer } from 'file-type'
import { ALLOWED_MIME, LOGO_MIME } from '@tabtab/api-contract'

// Dosya türü içerikten (sihirli bayt) belirlenir (spec-0003 V-6). İstemcinin Content-Type'ı hiç kullanılmaz;
// dosya adı uzantısı yalnız tutarlılık denetimidir (çelişirse red). SVG'de sihirli bayt yoktur: metin `<svg` ile başlar.

export type Mime = (typeof ALLOWED_MIME)[number]

const EXT: Record<Mime, readonly string[]> = {
  'image/png': ['png'],
  'image/jpeg': ['jpg', 'jpeg'],
  'image/gif': ['gif'],
  'image/webp': ['webp'],
  'application/pdf': ['pdf'],
  'image/svg+xml': ['svg'],
}

const SVG_HEAD = /^(?:\ufeff)?\s*(?:<\?xml[^>]*\?>\s*)?(?:<!--[\s\S]*?-->\s*)*(?:<!DOCTYPE[^>[]*(?:\[[\s\S]*?\])?[^>]*>\s*)?(?:<!--[\s\S]*?-->\s*)*<svg[\s>]/i

export type Detected = { ok: true; mime: Mime } | { ok: false; reason: 'forbidden_file_type' | 'type_mismatch' | 'empty_file' }

export async function detectFileType(buf: Buffer, filename: string): Promise<Detected> {
  if (buf.length === 0) return { ok: false, reason: 'empty_file' }
  let mime: Mime | null = null
  const ft = await fileTypeFromBuffer(buf)
  if (ft) {
    if (!(ALLOWED_MIME as readonly string[]).includes(ft.mime)) return { ok: false, reason: 'forbidden_file_type' }
    mime = ft.mime as Mime
  } else if (SVG_HEAD.test(buf.subarray(0, 4096).toString('utf8'))) mime = 'image/svg+xml'
  if (!mime) return { ok: false, reason: 'forbidden_file_type' }
  const ext = /\.([A-Za-z0-9]{1,8})$/.exec(filename)?.[1]?.toLowerCase()
  if (ext !== undefined && !EXT[mime].includes(ext)) return { ok: false, reason: 'type_mismatch' }
  return { ok: true, mime }
}

export const isLogoMime = (m: Mime): boolean => (LOGO_MIME as readonly string[]).includes(m)

/** Kullanıcı dosya adını güvenli, kısa bir düz ada indirger (yol ayracı, denetim karakteri yok). */
export function cleanFileName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? ''
  // eslint-disable-next-line no-control-regex
  const s = base.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, '').replace(/\s+/g, ' ').trim().slice(0, 120)
  return s === '' || s === '.' || s === '..' ? 'dosya' : s
}
