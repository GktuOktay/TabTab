import { createHash } from 'node:crypto'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { readRepoSpecFile, readRepoSpecs } from '../../src/git/repo-specs.js'
import { body, problem } from '../work/env.js'
import { git, gitEnv, type GitEnv } from './helpers.js'

// WP-7 (AC-27, AC-28): D-2 salt okunur depo spec görünümü.

let w: GitEnv
afterEach(async () => w?.close())

const sha = (s: string | Buffer): string => createHash('sha256').update(s).digest('hex')
const sigName = (p: string): string => `approvals/${p.replaceAll('/', '__')}.sig.json`
type Item = { path: string; number: number | null; title: string | null; status: string | null; sizeBytes: number; tooLarge: boolean; signature: { state: string; sigPath: string | null } }
type List = { branch: string; commit: string; items: Item[]; truncated: boolean; skipped: number }

function put(dir: string, rel: string, data: string | Buffer): void {
  const full = join(dir, rel)
  mkdirSync(join(full, '..'), { recursive: true })
  writeFileSync(full, data)
}

async function connected(files: Record<string, string | Buffer>, links: Record<string, string> = {}) {
  w = await gitEnv()
  const p = await w.project('SR')
  const dir = w.repo('sr')
  for (const [rel, data] of Object.entries(files)) put(dir, rel, data)
  for (const [rel, target] of Object.entries(links)) {
    mkdirSync(join(dir, rel, '..'), { recursive: true })
    symlinkSync(target, join(dir, rel))
  }
  git(dir, 'add', '-A')
  git(dir, 'commit', '-q', '-m', 'specs')
  expect((await w.ceo('PUT', `/projects/${p.id}/git`, { body: { repoPath: dir } })).statusCode).toBe(200)
  return { p, dir }
}
const list = async (id: string): Promise<List> => body<List>(await w.ceo('GET', `/projects/${id}/git/specs`))

describe('AC-27 repo specs okuyucu', () => {
  it('imza durumları, boyut sınırları, symlink, boşluklu ad, başlık/status/numara', async () => {
    const a = '# A\n- Status: Signed\n'
    const b = '# B\n- Status: Draft\n'
    const c = '# C\n'
    const d = '# D\n'
    const e = '# E\n'
    const f = '# F\n'
    const files: Record<string, string> = {
      'specs/0001-a.md': a, [sigName('specs/0001-a.md')]: JSON.stringify({ spec: 'specs/0001-a.md', sha256: sha(a) }),
      'specs/0002-b.md': b, [sigName('specs/0002-b.md')]: JSON.stringify({ spec: 'specs/0002-b.md', sha256: sha('başka') }),
      'specs/0003-c.md': c, [sigName('specs/0003-c.md')]: JSON.stringify({ spec: 'specs/0009-x.md', sha256: sha('x') }),
      'specs/0004-d.md': d, [sigName('specs/0004-d.md')]: '{bozuk',
      'specs/0005-e.md': e, [sigName('specs/0005-e.md')]: JSON.stringify({ spec: 'specs/0005-e.md', sha256: sha(e), pad: 'x'.repeat(8192 - 70) }).padEnd(8193, ' '),
      'specs/0006-f.md': f, [sigName('specs/0006-f.md')]: JSON.stringify({ spec: 'specs/0006-f.md', sha256: sha(f) }).padEnd(8192, ' '),
      'specs/0007-none.md': '# N\n',
      'specs/boşluklu ad.md': '# S\n',
      'specs/0008-ok.md': `# Ok\n${'x'.repeat(262144 - 5)}`,
      'specs/0009-big.md': 'x'.repeat(262145),
      'specs/notes.txt': 'x',
      'specs/ba$d.md': 'x',
    }
    const { p, dir } = await connected(files, { 'specs/0010-link.md': 'x' })
    put(dir, 'specs/0001-a.md', '# EDIT\n') // commit edilmemiş değişiklik görünmez
    const headBefore = git(dir, 'rev-parse', 'HEAD').trim()
    const r = await list(p.id)
    expect(r.branch).toBe('main')
    expect(r.commit).toBe(headBefore)
    const by = Object.fromEntries(r.items.map((i) => [i.path, i]))
    expect(by['specs/0001-a.md']).toMatchObject({ number: 1, title: 'A', status: 'Signed', signature: { state: 'content_matches', sigPath: sigName('specs/0001-a.md') } })
    expect(by['specs/0002-b.md']!.signature.state).toBe('content_changed')
    expect(by['specs/0003-c.md']!.signature.state).toBe('path_mismatch')
    expect(by['specs/0004-d.md']!.signature.state).toBe('unreadable')
    expect(by['specs/0005-e.md']!.signature.state).toBe('unreadable')
    expect(by['specs/0006-f.md']!.signature.state).toBe('content_matches') // 8192 bayt ayrıştırılır
    expect(by['specs/0007-none.md']!.signature).toEqual({ state: 'none', sigPath: null })
    expect(by['specs/boşluklu ad.md']).toBeUndefined() // regex dışı (UTF-8) → skipped
    expect(by['specs/0008-ok.md']).toMatchObject({ sizeBytes: 262144, tooLarge: false })
    expect(by['specs/0009-big.md']).toMatchObject({ sizeBytes: 262145, tooLarge: true, title: null, status: null })
    expect(by['specs/0010-link.md']).toBeUndefined()
    expect(by['specs/notes.txt']).toBeUndefined()
    expect(r.skipped).toBeGreaterThanOrEqual(4) // symlink, notes.txt, ba$d.md, boşluklu ad
    expect(r.truncated).toBe(false)
    expect(git(dir, 'rev-parse', 'HEAD').trim()).toBe(headBefore)
    expect(git(dir, 'status', '--porcelain').trim()).toBe('M specs/0001-a.md')
  })

  it('ad boşluk içerir (ASCII regex): ayrıştırılır; sig yolu / → __', async () => {
    const { p } = await connected({ 'specs/a b/0011 x.md': '# Boş\n- Status: Draft\n' })
    const r = await list(p.id)
    expect(r.items.map((i) => i.path)).toEqual(['specs/a b/0011 x.md'])
    expect(r.items[0]).toMatchObject({ number: 11, title: 'Boş', status: 'Draft' })
  })

  it('501 spec → 500 + truncated', async () => {
    const files: Record<string, string> = {}
    for (let i = 0; i < 501; i++) files[`specs/${String(i).padStart(4, '0')}-s.md`] = '# s\n'
    const { p } = await connected(files)
    const r = await list(p.id)
    expect(r.items).toHaveLength(500)
    expect(r.truncated).toBe(true)
    expect(r.items[0]!.path).toBe('specs/0000-s.md')
  })

  it('dosya: içerik commit nesnesinden; çalışma ağacı değil', async () => {
    const { p, dir } = await connected({ 'specs/0001-a.md': '# A\n' })
    put(dir, 'specs/0001-a.md', '# KİRLİ\n')
    const r = body<{ path: string; commit: string; content: string }>(await w.ceo('GET', `/projects/${p.id}/git/specs/file?path=${encodeURIComponent('specs/0001-a.md')}`))
    expect(r).toMatchObject({ path: 'specs/0001-a.md', content: '# A\n' })
    expect(r.commit).toBe(git(dir, 'rev-parse', 'HEAD').trim())
    const miss = await w.ceo('GET', `/projects/${p.id}/git/specs/file?path=${encodeURIComponent('specs/yok.md')}`)
    expect(miss.statusCode).toBe(404)
  })
})

describe('AC-28 repo specs rotalar', () => {
  it('bağlantı yok 409, dal yok 409, müşteri görünümü 404, yetkisiz ajan 404', async () => {
    w = await gitEnv()
    const p = await w.project('SR')
    const none = await w.ceo('GET', `/projects/${p.id}/git/specs`)
    expect(none.statusCode).toBe(409)
    expect(problem(none).subcode).toBe('git_not_connected')

    const dir = w.repo('sr')
    expect((await w.ceo('PUT', `/projects/${p.id}/git`, { body: { repoPath: dir } })).statusCode).toBe(200)
    expect((await w.ceo('GET', `/projects/${p.id}/git/specs`)).statusCode).toBe(200)
    git(dir, 'branch', '-m', 'main', 'other')
    const gone = await w.ceo('GET', `/projects/${p.id}/git/specs`)
    expect(gone.statusCode).toBe(409)
    expect(problem(gone).subcode).toBe('git_ref_missing')
    git(dir, 'branch', '-m', 'other', 'main')

    const other = await w.project('XY')
    const ok = await w.agent('reader', ['read'], [p.id])
    expect((await ok.req('GET', `/projects/${p.id}/git/specs`)).statusCode).toBe(200)
    expect((await ok.req('GET', `/projects/${other.id}/git/specs`)).statusCode).toBe(404)
    const noRead = await w.agent('writer', ['write:comments'], [p.id])
    expect((await noRead.req('GET', `/projects/${p.id}/git/specs`)).statusCode).toBe(403)

    expect((await w.ceo('PUT', '/me/customer-view', { body: { on: true } })).statusCode).toBe(200)
    expect((await w.ceo('GET', `/projects/${p.id}/git/specs`)).statusCode).toBe(404)
    expect((await w.ceo('GET', `/projects/${p.id}/git/specs/file?path=specs/a.md`)).statusCode).toBe(404)
  })

  it('geçersiz path 422', async () => {
    const { p } = await connected({ 'specs/0001-a.md': '# A\n' })
    for (const bad of ['../x', 'src/a.md', 'approvals/../../x', 'specs/../x.md', 'specs/a.txt', '']) {
      const r = await w.ceo('GET', `/projects/${p.id}/git/specs/file?path=${encodeURIComponent(bad)}`)
      expect(r.statusCode, bad).toBe(422)
    }
  })

  it('klon dışarıdaki symlink ile değiştirilirse ya da .git dosya olursa 502 git_read_failed', async () => {
    const { p, dir } = await connected({ 'specs/0001-a.md': '# A\n' })
    const outside = mkdtempSync(join(tmpdir(), 'tabtab-outside-'))
    renameSync(dir, `${dir}-moved`)
    symlinkSync(outside, dir)
    const r1 = await w.ceo('GET', `/projects/${p.id}/git/specs`)
    expect(r1.statusCode).toBe(502)
    expect(problem(r1).subcode).toBe('git_read_failed')
    expect((await w.ceo('GET', `/projects/${p.id}/git/specs/file?path=specs/0001-a.md`)).statusCode).toBe(502)
    rmSync(dir)
    renameSync(`${dir}-moved`, dir)
    renameSync(join(dir, '.git'), join(dir, '.git-real'))
    writeFileSync(join(dir, '.git'), `gitdir: ${join(dir, '.git-real')}\n`)
    const r2 = await w.ceo('GET', `/projects/${p.id}/git/specs`)
    expect(r2.statusCode).toBe(502)
    expect(problem(r2).subcode).toBe('git_read_failed')
    rmSync(outside, { recursive: true, force: true })
  })

  it('klon kök dışındaki GERÇEK bir klona (.git dizini, aynı dal) symlink olursa 502 git_read_failed (yalnız kök denetimi yakalar)', async () => {
    const { p, dir } = await connected({ 'specs/0001-a.md': '# A\n' })
    expect((await w.ceo('GET', `/projects/${p.id}/git/specs`)).statusCode).toBe(200)
    const outside = mkdtempSync(join(tmpdir(), 'tabtab-outside-clone-'))
    const clone = join(outside, 'sr')
    renameSync(dir, clone) // kök dışında, geçerli `.git` dizini ve `main` dalı olan gerçek klon
    symlinkSync(clone, dir)
    try {
      const r1 = await w.ceo('GET', `/projects/${p.id}/git/specs`)
      expect(r1.statusCode).toBe(502)
      expect(problem(r1).subcode).toBe('git_read_failed')
      const r2 = await w.ceo('GET', `/projects/${p.id}/git/specs/file?path=specs/0001-a.md`)
      expect(r2.statusCode).toBe(502)
    } finally {
      rmSync(dir)
      renameSync(clone, dir)
      rmSync(outside, { recursive: true, force: true })
    }
  })
})

describe('S-12 repo spec okuma: parça parça, en çok 2 eşzamanlı', () => {
  it('4 MiB parça sınırını aşan dal: her spec ve imzası doğru özetlenir', async () => {
    const files: Record<string, string> = {}
    for (let i = 0; i < 20; i++) {
      const path = `specs/${String(1000 + i)}-big.md`
      const text = `# Büyük ${i}\n- Status: Signed\n${'x'.repeat(250_000)}\n`
      files[path] = text
      files[sigName(path)] = JSON.stringify({ spec: path, sha256: i === 7 ? '0'.repeat(64) : sha(text) })
    }
    const { p } = await connected(files)
    const r = await list(p.id)
    expect(r.items).toHaveLength(20)
    r.items.forEach((it, i) => {
      expect(it.title).toBe(`Büyük ${i}`)
      expect(it.status).toBe('Signed')
      expect(it.signature.state).toBe(i === 7 ? 'content_changed' : 'content_matches')
    })
  })

  it('süreç başına en çok 2 okuma aynı anda git çalıştırır; hepsi tamamlanır', async () => {
    const base = mkdtempSync(join(tmpdir(), 'tabtab-sem-'))
    try {
      const repo = join(base, 'r')
      mkdirSync(join(repo, 'specs'), { recursive: true })
      git(repo, 'init', '-q')
      git(repo, 'checkout', '-q', '-b', 'main')
      writeFileSync(join(repo, 'specs', '0001-a.md'), '# A\n')
      git(repo, 'add', '-A')
      git(repo, 'commit', '-q', '-m', 'a')
      const log = join(base, 'LOG')
      const wrap = join(base, 'git-slow.sh')
      writeFileSync(wrap, `#!/bin/sh\necho S >> ${log}\nsleep 0.15\ngit "$@"\nrc=$?\necho E >> ${log}\nexit $rc\n`)
      chmodSync(wrap, 0o755)
      const jobs = [
        // eslint-disable-next-line tabtab/promise-handled -- eşzamanlılık sınaması: bilerek başlatılır, sonra beklenir
        ...Array.from({ length: 4 }, () => readRepoSpecs(repo, 'main', wrap)),
        // eslint-disable-next-line tabtab/promise-handled -- eşzamanlılık sınaması: bilerek başlatılır, sonra beklenir
        ...Array.from({ length: 2 }, () => readRepoSpecFile(repo, 'main', 'specs/0001-a.md', wrap)),
      ]
      const out = await Promise.all(jobs)
      expect(out).toHaveLength(6)
      let now = 0
      let peak = 0
      for (const l of readFileSync(log, 'utf8').trim().split('\n')) {
        now += l === 'S' ? 1 : -1
        peak = Math.max(peak, now)
      }
      expect(now).toBe(0)
      expect(peak).toBeGreaterThan(1)
      expect(peak).toBeLessThanOrEqual(2)
    } finally {
      rmSync(base, { recursive: true, force: true })
    }
  })
})
