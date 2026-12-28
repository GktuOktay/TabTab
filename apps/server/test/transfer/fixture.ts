import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect } from 'vitest'
import { b3Env, PNG, type B3Env } from '../b3/env.js'
import { body, etagOf, type Json } from '../records/env.js'
import { asSystem } from '../helpers.js'
import { REGISTRY } from '../../src/transfer/registry.js'
import type { ActorCtx } from '../../src/transfer/service.js'

// Taşıma testleri için ortak kurulum: iki bağımsız kurulum (kaynak/hedef), her kayıt türünden örnek içeren proje, gidiş-dönüş yardımcıları.

export interface Pair {
  src: B3Env
  dst: B3Env
  dir: string
  close(): Promise<void>
}

export const ACTOR: ActorCtx = { principal: { kind: 'ceo', sessionId: '', customerView: false } as never, via: 'cli', requestId: null }

export async function pair(over: Record<string, string> = {}): Promise<Pair> {
  const dir = mkdtempSync(join(tmpdir(), 'tabtab-xfer-'))
  const src = await b3Env({ TABTAB_TRANSFER_DIR: join(dir, 'src-transfer'), ...over })
  const dst = await b3Env({ TABTAB_TRANSFER_DIR: join(dir, 'dst-transfer'), ...over })
  return {
    src,
    dst,
    dir,
    async close() {
      await src.env.services.transfer.close()
      await dst.env.services.transfer.close()
      await src.close()
      await dst.close()
      rmSync(dir, { recursive: true, force: true })
    },
  }
}

export interface Seed {
  project: Json
  issue: Json
  issue2: Json
  spec: Json
  signedBodyHash: string
  doc: Json
  diagram: Json
  fileSha: string
}

const ok = (r: { statusCode: number; body: string }, code = 201): void => expect(r.statusCode, r.body).toBe(code)

/** Bir projeyi her kayıt türünden örnekle doldurur (soru→karar→imzalı spec, iş, ilişki, yorum, belge, diyagram, dosya, sohbet, plan, sözlük…). */
export async function seed(w: B3Env, code = 'SR'): Promise<Seed> {
  const p = await w.project(code)
  const pid = p.id
  const spec = (await w.spec(pid, 1)).spec
  ok(await w.submit(spec.id), 200)
  const signed = await w.sign(spec.id)
  ok(signed, 200)
  const cur = (await w.getSpec(spec.id)).spec
  expect(cur.status).toBe('signed')

  const lab = await w.ceo('POST', '/labels', { body: { projectId: pid, name: 'öncelikli', color: '#ff0000' } })
  ok(lab, 201)
  const issue = body<Json>(await w.ceo('POST', '/issues', { body: { projectId: pid, title: 'Birinci iş', body: 'Açıklama ' + code + '-1 notu', labels: [body<Json>(lab).id] } }))
  expect(issue.id, JSON.stringify(issue)).toBeTruthy()
  const issue2 = body<Json>(await w.ceo('POST', '/issues', { body: { projectId: pid, title: 'İkinci iş', specRef: spec.id } }))
  expect(issue2.id, JSON.stringify(issue2)).toBeTruthy()
  ok(await w.ceo('POST', `/issues/${issue.id}/relations`, { body: { targetId: issue2.id, type: 'relates' } }), 201)
  ok(await w.ceo('POST', `/issues/${issue.id}/comments`, { body: { text: 'İş yorumu' } }))
  ok(await w.ceo('POST', '/expectations', { body: { projectId: pid, title: 'Beklenti', description: 'd' } }))
  ok(await w.ceo('POST', '/risks', { body: { projectId: pid, title: 'Risk', probability: 3, impact: 2 } }))
  ok(await w.ceo('POST', '/cycles', { body: { projectId: pid, name: 'C1', start: '2026-02-01', end: '2026-02-07' } }))
  ok(await w.ceo('POST', '/glossary', { body: { projectId: pid, term: 'Karne', definition: 'tanım' } }))
  ok(await w.ceo('POST', `/projects/${pid}/plans/items`, { body: { title: 'Plan kalemi', links: [{ type: 'issue', id: issue.id }] } }))
  ok(await w.ceo('POST', '/views', { body: { list: 'sorular', label: 'Cevap bekleyenler', query: `?project=${code}` } }))

  const doc = await w.doc(pid, { title: 'Mimari', body: '# Başlık\n\nilk sürüm' })
  const docEtag = etagOf(await w.ceo('GET', `/documents/${doc.id}`))
  ok(await w.ceoMatch('PATCH' as never, `/documents/${doc.id}`, docEtag, { body: '# Başlık\n\nikinci sürüm', summary: 'güncelleme' }), 200)
  const diagram = await w.diagram(pid)
  const pq = await w.ceo('POST', '/questions', { body: { projectId: pid, title: 'Pin sorusu', body: 'Bağlam', options: [{ label: 'A', pros: 'x', cons: 'y' }, { label: 'B', pros: 'x', cons: 'y' }] } })
  ok(pq, 201)
  ok(await w.ceo('POST', `/diagrams/${diagram.id}/pins`, { body: { nodeId: 'a', questionId: body<Json>(pq).id } }))
  ok(await w.ceo('POST', `/diagrams/${diagram.id}/marks`, { body: { nodeIds: ['a'], text: 'İşaret' } }))

  const up = await w.upload('/files', { name: 'logo.png', data: PNG }, { projectId: pid })
  ok(up, 201)
  const fileSha = body<Json>(up).sha256 as string

  // sohbet: proje kanalı mesajı + kayıt sohbeti
  const ch = body<{ items: Array<{ id: string; kind: string }> }>(await w.ceo('GET', '/chat/channels')).items.find((c) => c.kind === 'project')!
  ok(await w.ceo('POST', `/chat/channels/${ch.id}/messages`, { body: { text: 'Merhaba ekip' } }))
  const rc = await w.ceo('POST', '/chat/record-channels', { body: { recordType: 'issue', recordId: issue.id } })
  ok(rc, 200)
  ok(await w.ceo('POST', `/chat/channels/${body<Json>(rc).id}/messages`, { body: { text: 'Kayıt sohbeti' } }))

  return { project: p as unknown as Json, issue, issue2, spec: cur, signedBodyHash: cur.bodyHash as string, doc, diagram, fileSha }
}

/** Kayıt tablolarının (`REGISTRY`) projeye ait satırları: tablo → sıralı JSON satırlar. */
export function snapshot(w: B3Env, ids: string[] | 'all'): Map<string, Array<Record<string, unknown>>> {
  const out = new Map<string, Array<Record<string, unknown>>>()
  for (const t of REGISTRY) {
    const rows = w.env.db.prepare(t.select).all({ p: JSON.stringify(ids === 'all' ? (w.env.db.prepare('SELECT id FROM project').all() as Array<{ id: string }>).map((r) => r.id) : ids), all: ids === 'all' ? 1 : 0 }) as Array<Record<string, unknown>>
    out.set(t.table, rows)
  }
  return out
}

export const exportTo = async (src: B3Env, dir: string, ids: string[] | 'all', pass?: string, name = 'p.tabtab'): Promise<string> => {
  const path = join(dir, name)
  await asSystem(() => src.env.services.transfer.exportToFile(ids, path, pass, ACTOR))
  return path
}

import { Readable } from 'node:stream'
import { createHash } from 'node:crypto'
import { ZipReader, ZipWriter } from '../../src/transfer/zip.js'

/** Paketi yeniden yazar: `mutate` girdiyi değiştirir (null = sil); `extra` yeni girdiler ekler. Manifest özetleri çağıranca düzeltilir. */
export async function rezip(path: string, out: string, mutate: (name: string, data: Buffer) => Buffer | null | undefined, extra: Record<string, Buffer> = {}): Promise<string> {
  const z = await ZipReader.open(path)
  const w = new ZipWriter(out)
  for (const name of z.entries.keys()) {
    const data = await z.read(name)
    const r = mutate(name, data)
    if (r === null) continue
    await w.addBuffer(name, r ?? data)
  }
  for (const [name, data] of Object.entries(extra)) await w.addBuffer(name, data)
  await w.close()
  return out
}

export const sha = (b: Buffer): string => createHash('sha256').update(b).digest('hex')
export const streamOf = (it: AsyncIterable<Buffer>): Readable => Readable.from(it)
