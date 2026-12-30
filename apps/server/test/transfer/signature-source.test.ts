import { copyFileSync } from 'node:fs'
import { afterEach, describe, expect, it } from 'vitest'
import { ZipReader } from '../../src/transfer/zip.js'
import { asSystem } from '../helpers.js'
import { body, etagOf, type Json } from '../records/env.js'
import type { B3Env } from '../b3/env.js'
import { ACTOR, exportTo, pair, rezip, sha, type Pair } from './fixture.js'

// spec-0046 AC-10, AC-11: içe aktarmada imza kaynağı.
let p: Pair
afterEach(async () => p?.close())

let n = 0
type Source = 'tabtab' | 'git'
const setSource = (w: B3Env, id: string, source: Source): void => void w.env.db.prepare('UPDATE project SET spec_signature_source = ? WHERE id = ?').run(source, id)
const all = (w: B3Env, q: string, ...args: unknown[]): Array<Record<string, unknown>> => w.env.db.prepare(q).all(...args) as Array<Record<string, unknown>>
const sourceOf = (w: B3Env, id: string): unknown => all(w, 'SELECT spec_signature_source s FROM project WHERE id = ?', id)[0]?.s
const gitProjects = (w: B3Env): unknown[] => all(w, "SELECT code FROM project WHERE spec_signature_source = 'git'")
const payloads = (w: B3Env): Array<Record<string, unknown>> => w.env.auditRows("action='importBundle'").map((r) => JSON.parse(r.payload_json) as Record<string, unknown>)

async function load(path: string, action?: { projectId: string; action: 'new'; newCode: string }, dryRun = false) {
  const copy = `${p.dir}/u-${++n}.bin`
  copyFileSync(path, copy)
  const session = await asSystem(() => p.dst.env.services.transfer.prepareImport(copy, undefined))
  const res = await asSystem(() => p.dst.env.services.transfer.applyNow(session, action ? [action] : [], { dryRun, confirmMerge: true }, ACTOR))
  await p.dst.env.services.transfer.dropImport(session.id)
  return res.find((r) => r.action !== 'skip' && r.code !== null)!
}
const pack = (id: string): Promise<string> => exportTo(p.src, p.dir, [id], undefined, `p-${++n}.tabtab`)

const submitted = async (w: B3Env, pid: string): Promise<Json> => {
  const spec = (await w.spec(pid, 1)).spec
  const r = await w.submit(spec.id)
  expect(r.statusCode, r.body).toBe(200)
  return spec
}
const issueFor = async (w: B3Env, pid: string, title: string, specId: string): Promise<string> => {
  const r = await w.ceo('POST', '/issues', { body: { projectId: pid, title, specRef: specId } })
  expect(r.statusCode, r.body).toBe(201)
  return body<Json>(r).id
}
const move = async (w: B3Env, issueId: string, status: string) => w.ceoMatch('POST', `/issues/${issueId}:move`, etagOf(await w.ceo('GET', `/issues/${issueId}`)), { status })
const moved = async (w: B3Env, issueId: string, ...path: string[]): Promise<void> => {
  for (const status of path) {
    const r = await move(w, issueId, status)
    expect(r.statusCode, r.body).toBe(200)
  }
}
const reject = async (w: B3Env, specId: string): Promise<void> => {
  const r = await w.ceoMatch('POST', `/specs/${specId}:reject`, (await w.getSpec(specId)).etag, { reason: 'vazgeçildi', confirm: true })
  expect(r.statusCode, r.body).toBe(200)
}

/** `git` projesi: imzasız spec'e bağlı `doing` ve `done` iş; reddedilmiş spec'e bağlı `done` iş. */
async function gitProject() {
  p = await pair()
  const project = await p.src.project('GT')
  setSource(p.src, project.id, 'git')
  const open = await submitted(p.src, project.id)
  const dropped = await submitted(p.src, project.id)
  const doing = await issueFor(p.src, project.id, 'süren', open.id)
  const done = await issueFor(p.src, project.id, 'biten', open.id)
  const old = await issueFor(p.src, project.id, 'eski', dropped.id)
  await moved(p.src, doing, 'todo', 'doing')
  await moved(p.src, done, 'todo', 'doing', 'review', 'done')
  await moved(p.src, old, 'todo', 'doing', 'review', 'done')
  await reject(p.src, dropped.id)
  return { id: project.id, open, dropped, doing, done, old }
}

/** `records/project.jsonl` içindeki satırları değiştirir; manifest özeti yenilenir. */
async function rewriteProject(path: string, f: (row: Record<string, unknown>) => void | 'drop'): Promise<string> {
  const zip = await ZipReader.open(path)
  const data = Buffer.from((await zip.read('records/project.jsonl')).toString('utf8').split('\n').filter(Boolean).map((l) => {
    const row = JSON.parse(l) as Record<string, unknown>
    return f(row) === 'drop' ? '' : `${JSON.stringify(row)}\n`
  }).join(''))
  const manifest = JSON.parse((await zip.read('manifest.json')).toString('utf8')) as { entries: Record<string, { sha256: string; size: number }> }
  manifest.entries['records/project.jsonl'] = { sha256: sha(data), size: data.length }
  return rezip(path, `${p.dir}/r-${++n}.tabtab`, (name) => (name === 'manifest.json' ? Buffer.from(JSON.stringify(manifest)) : name === 'records/project.jsonl' ? data : undefined))
}

describe('spec-0046 AC-10: yeni proje olarak aktarma', { timeout: 180_000 }, () => {
  it.each(['git', 'tabtab'] as const)('%s paketi: başlamış işler ve reddedilmiş spec aktarılır, sonuç tabtab', async (source) => {
    const s = await gitProject()
    setSource(p.src, s.id, source)
    const res = await load(await pack(s.id))
    expect(res, res.error).toMatchObject({ status: 'applied' })
    expect(sourceOf(p.dst, s.id)).toBe('tabtab')
    expect(all(p.dst, 'SELECT id, status FROM spec ORDER BY id').map((r) => r.status)).toEqual(['awaiting_signature', 'rejected'])
    expect([s.doing, s.done, s.old].map((id) => all(p.dst, 'SELECT status FROM issue WHERE id = ?', id)[0]!.status)).toEqual(['doing', 'done', 'done'])
    const next = await move(p.dst, s.doing, 'review')
    expect((next.json() as { subcode?: string }).subcode, next.body).toBe('spec_unsigned')
    expect(all(p.dst, "SELECT COUNT(*) c FROM approval WHERE status = 'pending'")).toEqual([{ c: 0 }])
    expect(payloads(p.dst)).toMatchObject([{ bundleSignatureSource: source, startedUnsignedIssues: 3 }])
  })

  it('yeni kodla aktarma da tabtab olur; var olan başka projenin ayarı değişmez', async () => {
    const s = await gitProject()
    const other = await p.dst.project('AB')
    setSource(p.dst, other.id, 'git')
    const res = await load(await pack(s.id), { projectId: s.id, action: 'new', newCode: 'YN' })
    expect(res, res.error).toMatchObject({ status: 'applied', resultCode: 'YN' })
    expect(sourceOf(p.dst, res.projectId!)).toBe('tabtab')
    expect(gitProjects(p.dst)).toEqual([{ code: 'AB' }])
    expect(all(p.dst, 'SELECT status FROM spec WHERE project_id = ? ORDER BY id', res.projectId).map((r) => r.status)).toEqual(['awaiting_signature', 'rejected'])
  })

  it('sütunu olmayan eski paket tabtab olur', async () => {
    const s = await gitProject()
    const res = await load(await rewriteProject(await pack(s.id), (row) => void delete row.spec_signature_source))
    expect(res, res.error).toMatchObject({ status: 'applied' })
    expect(sourceOf(p.dst, s.id)).toBe('tabtab')
  })

  it('aktarım ortada hata verirse ve kuru çalıştırmada geçici değer kalmaz', async () => {
    const s = await gitProject()
    const path = await pack(s.id)
    expect(await load(path, undefined, true)).toMatchObject({ status: 'dry_run' })
    expect(all(p.dst, 'SELECT COUNT(*) c FROM project')).toEqual([{ c: 0 }])
    p.dst.env.db.exec("CREATE TRIGGER test_stop BEFORE INSERT ON record_link BEGIN SELECT RAISE(ABORT, 'test_stop'); END")
    expect(await load(path)).toMatchObject({ status: 'failed', error: expect.stringContaining('test_stop') })
    expect(all(p.dst, 'SELECT COUNT(*) c FROM project')).toEqual([{ c: 0 }])
    expect(gitProjects(p.dst)).toEqual([])
  })

  it('geçici değer tam bir satırda geri çevrilemezse grup hata verir', async () => {
    const s = await gitProject()
    p.dst.env.db.exec("CREATE TRIGGER test_skip BEFORE UPDATE OF spec_signature_source ON project WHEN NEW.spec_signature_source = 'tabtab' BEGIN SELECT RAISE(IGNORE); END")
    expect(await load(await pack(s.id))).toMatchObject({ status: 'failed' })
    expect(all(p.dst, 'SELECT COUNT(*) c FROM project')).toEqual([{ c: 0 }])
  })
})

/** İki kurulumda aynı proje: imzasız spec ve ona bağlı `backlog` iş. */
async function shared() {
  p = await pair()
  const project = await p.src.project('GT')
  const spec = await submitted(p.src, project.id)
  const issue = await issueFor(p.src, project.id, 'iş', spec.id)
  const res = await load(await pack(project.id))
  expect(res, res.error).toMatchObject({ status: 'applied' })
  return { id: project.id, spec, issue }
}
const later = (w: B3Env, table: 'project' | 'issue' | 'spec', id: string): void => void w.env.db.prepare(`UPDATE ${table} SET updated_at = '2027-01-01T00:00:00.000Z' WHERE id = ?`).run(id)
const startInSrc = async (s: { id: string; issue: string }): Promise<void> => {
  setSource(p.src, s.id, 'git')
  await moved(p.src, s.issue, 'todo', 'doing')
  later(p.src, 'issue', s.issue)
  later(p.src, 'project', s.id)
}

describe('spec-0046 AC-11: birleştirmede yerel ayar geçerlidir', { timeout: 180_000 }, () => {
  it('git paketi yerel tabtab projede başlamış işi alamaz; grup geri alınır', async () => {
    const s = await shared()
    await startInSrc(s)
    expect(await load(await pack(s.id))).toMatchObject({ status: 'failed', error: expect.stringContaining('spec_unsigned') })
    expect(sourceOf(p.dst, s.id)).toBe('tabtab')
    expect(all(p.dst, 'SELECT status FROM issue WHERE id = ?', s.issue)).toEqual([{ status: 'backlog' }])
  })

  it('tabtab paketi daha yeni süren işle yerel git projeye birleşir', async () => {
    const s = await shared()
    setSource(p.dst, s.id, 'git')
    await startInSrc(s)
    setSource(p.src, s.id, 'tabtab')
    const res = await load(await pack(s.id))
    expect(res, res.error).toMatchObject({ status: 'applied' })
    expect(res.updated).toMatchObject({ project: 1, issue: 1 })
    expect(sourceOf(p.dst, s.id)).toBe('git')
    expect(all(p.dst, 'SELECT status FROM issue WHERE id = ?', s.issue)).toEqual([{ status: 'doing' }])
    expect(payloads(p.dst).at(-1)).toMatchObject({ bundleSignatureSource: 'tabtab', startedUnsignedIssues: 1 })
  })

  it('git paketi yerel tabtab projeye birleşince ayar tabtab kalır', async () => {
    const s = await shared()
    setSource(p.src, s.id, 'git')
    later(p.src, 'project', s.id)
    const res = await load(await pack(s.id))
    expect(res, res.error).toMatchObject({ status: 'applied', updated: { project: 1 } })
    expect(sourceOf(p.dst, s.id)).toBe('tabtab')
  })

  it('yerelde reddedilmiş spec, daha yeni paket sürümüne rağmen reddedilmiş kalır', async () => {
    const s = await shared()
    setSource(p.dst, s.id, 'git')
    await reject(p.dst, s.spec.id)
    const revised = await p.src.ceoMatch('POST', `/specs/${s.spec.id}/versions`, (await p.src.getSpec(s.spec.id)).etag, { body: 'Yeni gövde', note: 'v2' })
    expect(revised.statusCode, revised.body).toBeLessThan(300)
    later(p.src, 'spec', s.spec.id)
    const res = await load(await pack(s.id))
    expect(res, res.error).toMatchObject({ status: 'applied' })
    expect(res.conflicts.join(' ')).toContain('yerelde reddedilmiş')
    expect(all(p.dst, 'SELECT status, current_version FROM spec WHERE id = ?', s.spec.id)).toEqual([{ status: 'rejected', current_version: 1 }])
    expect(all(p.dst, 'SELECT COUNT(*) c FROM spec_version WHERE spec_id = ?', s.spec.id)).toEqual([{ c: 1 }])
  })
})

describe('spec-0046 REQ-10: birleştirmede yalnız `implements` bağıyla gelen başlamış iş', { timeout: 180_000 }, () => {
  async function incoming(kind: 'implements' | 'spec_ref') {
    const s = await shared()
    setSource(p.src, s.id, 'git')
    const made = await issueFor(p.src, s.id, 'yeni', s.spec.id)
    await moved(p.src, made, 'todo', 'doing')
    if (kind === 'implements') p.src.env.db.prepare('UPDATE issue SET spec_ref = NULL WHERE id = ?').run(made)
    return { ...s, made }
  }

  it.each(['implements', 'spec_ref'] as const)('%s bağı: yerel tabtab projede grup spec_unsigned ile geri alınır', async (kind) => {
    const s = await incoming(kind)
    expect(await load(await pack(s.id))).toMatchObject({ status: 'failed', error: expect.stringContaining('spec_unsigned') })
    expect(all(p.dst, 'SELECT id FROM issue WHERE id = ?', s.made)).toEqual([])
  })

  it('yerel git projede ve yeni proje olarak aktarmada uygulanır', async () => {
    const s = await incoming('implements')
    setSource(p.dst, s.id, 'git')
    const path = await pack(s.id)
    expect(await load(path)).toMatchObject({ status: 'applied' })
    const copy = await load(path, { projectId: s.id, action: 'new', newCode: 'YN' })
    expect(copy, copy.error).toMatchObject({ status: 'applied' })
    expect(sourceOf(p.dst, copy.projectId!)).toBe('tabtab')
  })
})


describe('spec-0049 J-1: birleştirmede başlama kuralı yazılan tüm işlerde bağlarla birlikte geçerlidir', { timeout: 180_000 }, () => {
  const link = (w: B3Env, specId: string, issueId: string): void => void w.env.db.prepare("INSERT INTO record_link (id, from_type, from_id, to_type, to_id, kind, created_by, created_at) VALUES (?, 'spec', ?, 'issue', ?, 'implements', 'ceo', '2027-01-01T00:00:00.000Z')").run(`lnk-${++n}`, specId, issueId)

  /** İki kurulumda da bağsız duran iş, pakette yalnız `implements` bağıyla başlamış gelir. */
  async function existingIncoming() {
    const s = await shared()
    const made = await w0(p.src, s.id)
    expect(await load(await pack(s.id))).toMatchObject({ status: 'applied' })
    setSource(p.src, s.id, 'git')
    link(p.src, s.spec.id, made)
    await moved(p.src, made, 'todo', 'doing')
    later(p.src, 'issue', made)
    return { ...s, made }
  }
  const w0 = async (w: B3Env, pid: string): Promise<string> => {
    const r = await w.ceo('POST', '/issues', { body: { projectId: pid, title: 'bağsız' } })
    expect(r.statusCode, r.body).toBe(201)
    return body<Json>(r).id
  }
  const expectDropped = async (path: string, made: string): Promise<void> => {
    expect(await load(path)).toMatchObject({ status: 'failed', error: expect.stringContaining('spec_unsigned') })
    expect(all(p.dst, 'SELECT status FROM issue WHERE id = ?', made)).toEqual([{ status: 'backlog' }])
  }

  it('K-1 var olan bağsız iş yalnız implements ile gelirse grup düşer', async () => {
    const s = await existingIncoming()
    await expectDropped(await pack(s.id), s.made)
  })

  it('K-1 proje satırı olmayan pakette de düşer', async () => {
    const s = await existingIncoming()
    await expectDropped(await rewriteProject(await pack(s.id), () => 'drop'), s.made)
  })

  it('K-2 yerel git, reddedilmiş spec, yalnız implements: grup düşer', async () => {
    const s = await shared()
    setSource(p.dst, s.id, 'git')
    await reject(p.dst, s.spec.id)
    setSource(p.src, s.id, 'git')
    const made = await issueFor(p.src, s.id, 'yeni', s.spec.id)
    await moved(p.src, made, 'todo', 'doing')
    p.src.env.db.prepare('UPDATE issue SET spec_ref = NULL WHERE id = ?').run(made)
    expect(await load(await pack(s.id))).toMatchObject({ status: 'failed', error: expect.stringContaining('spec_unsigned') })
    expect(all(p.dst, 'SELECT id FROM issue WHERE id = ?', made)).toEqual([])
  })
})
