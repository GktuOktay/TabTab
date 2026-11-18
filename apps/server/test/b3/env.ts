import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { LightMyRequestResponse } from 'fastify'
import { body, etagOf, idemKey, recEnv, type Agent, type Json, type RecEnv } from '../records/env.js'

// B3 testleri için ortak kurulum: geçici dosya deposu + belge/diyagram/yükleme yardımcıları (CEO ve ajan).

export { body, etagOf, idemKey }
export type { Agent, Json }

export interface B3Env extends RecEnv {
  filesDir: string
  /** multipart yükleme (CEO oturumu ya da ajan). */
  upload(path: string, file: { name: string; data: Buffer | string }, fields?: Record<string, string>, as?: Agent): Promise<LightMyRequestResponse>
  /** CEO belge oluşturur. */
  doc(projectId: string, over?: Json): Promise<Json>
  diagram(projectId: string, over?: Json): Promise<Json>
}

export const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c6360000000020001e221bc330000000049454e44ae426082', 'hex')
export const JPEG = Buffer.concat([Buffer.from('ffd8ffe000104a46494600010100000100010000', 'hex'), Buffer.alloc(64, 1), Buffer.from('ffd9', 'hex')])
export const PDF = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n')
/** Windows PE başlığı (MZ). */
export const EXE = Buffer.concat([Buffer.from('MZ', 'latin1'), Buffer.alloc(128, 0)])

export const DIAGRAM = {
  nodes: [
    { id: 'a', label: 'Başla', kind: 'süreç', status: 'done', x: 0, y: 0 },
    { id: 'b', label: 'Karar ver', kind: 'karar', status: null, x: 120, y: 0 },
  ],
  edges: [{ id: 'e1', source: 'a', target: 'b', label: 'sonra' }],
  steps: [],
}

export async function b3Env(over: Record<string, string> = {}): Promise<B3Env> {
  const dir = mkdtempSync(join(tmpdir(), 'tabtab-files-'))
  const w = (await recEnv({ TABTAB_FILES_DIR: dir, ...over })) as B3Env
  w.filesDir = dir
  const close = w.close
  w.close = async () => {
    await close()
    rmSync(dir, { recursive: true, force: true })
  }
  w.upload = (path, file, fields = {}, as) => {
    const boundary = '----tabtabtest' + Math.random().toString(16).slice(2)
    const parts: Buffer[] = []
    for (const [k, v] of Object.entries(fields)) parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`))
    parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${file.name}"\r\nContent-Type: application/octet-stream\r\n\r\n`), Buffer.isBuffer(file.data) ? file.data : Buffer.from(file.data), Buffer.from(`\r\n--${boundary}--\r\n`))
    const headers = { 'content-type': `multipart/form-data; boundary=${boundary}` }
    const payload = Buffer.concat(parts)
    if (as) return as.req('POST', path, { body: payload, headers })
    return w.env.req('POST', path, { session: w.session, body: payload, headers })
  }
  w.doc = async (projectId, over = {}) => {
    const r = await w.ceo('POST', '/documents', { body: { projectId, title: 'Mimari notu', body: '# Başlık\n\nilk sürüm', ...over } })
    if (r.statusCode !== 201) throw new Error(`doc ${r.statusCode}: ${r.body}`)
    return body<Json>(r)
  }
  w.diagram = async (projectId, over = {}) => {
    const r = await w.ceo('POST', '/diagrams', { body: { projectId, title: 'Akış', body: DIAGRAM, ...over } })
    if (r.statusCode !== 201) throw new Error(`diagram ${r.statusCode}: ${r.body}`)
    return body<Json>(r)
  }
  return w
}
