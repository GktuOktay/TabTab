import { createHash } from 'node:crypto'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { ALL_SCOPES } from '../mcp/env.js'
import { body, problem } from '../work/env.js'
import { git, gitEnv, type GitEnv } from './helpers.js'

// spec-0046 AC-2 (bu uç), AC-13: `GET /specs/{id}/git-signature` dosya bulma ve taşınan spec'in imzası.

let w: GitEnv
afterEach(async () => w?.close())

type State = {
  source: 'tabtab' | 'git'
  status: 'not_connected' | 'read_failed' | 'not_found' | 'ambiguous' | 'matched'
  match: 'content' | 'title' | null
  path: string | null
  branch: string | null
  commit: string | null
  signature: 'none' | 'content_matches' | 'content_changed' | 'path_mismatch' | 'unreadable' | null
}
const sha = (s: string): string => createHash('sha256').update(s).digest('hex')
const sigName = (p: string): string => `approvals/${p.replaceAll('/', '__')}.sig.json`
const sig = (p: string, text: string): string => JSON.stringify({ spec: p, sha256: sha(text) })

async function setup(connectGit = true) {
  w = await gitEnv()
  const p = await w.project('SR')
  const id = ((await w.spec(p.id, 1)).spec as { id: string }).id
  const { spec } = await w.getSpec(id)
  const { body: text, title } = spec as unknown as { body: string; title: string }
  const dir = w.repo('sr')
  if (connectGit) expect((await w.ceo('PUT', `/projects/${p.id}/git`, { body: { repoPath: dir } })).statusCode).toBe(200)
  /** Deponun `specs/` ve `approvals/` içeriğini verilen dosyalarla değiştirir. */
  const commit = (files: Record<string, string>): string => {
    for (const d of ['specs', 'approvals']) rmSync(join(dir, d), { recursive: true, force: true })
    for (const [rel, data] of Object.entries(files)) {
      mkdirSync(join(dir, rel, '..'), { recursive: true })
      writeFileSync(join(dir, rel), data)
    }
    git(dir, 'add', '-A')
    git(dir, 'commit', '-q', '--allow-empty', '-m', 'specs')
    return git(dir, 'rev-parse', 'HEAD').trim()
  }
  const read = async (): Promise<State> => {
    const r = await w.ceo('GET', `/specs/${id}/git-signature`)
    expect(r.statusCode, r.body).toBe(200)
    return body<State>(r)
  }
  const after = async (files: Record<string, string>): Promise<State> => {
    commit(files)
    return read()
  }
  const setTitle = (t: string): void => void w.env.db.prepare('UPDATE spec SET title = ? WHERE id = ?').run(t, id)
  return { p, id, dir, text, title, commit, read, after, setTitle }
}

const none = { match: null, path: null, signature: null }

describe('spec-0046 REQ-12: dosya bulma', () => {
  it('aynı bayt: yol, dal, commit ve eşleşme türü', async () => {
    const s = await setup()
    const head = s.commit({ 'specs/0001-a.md': s.text, 'specs/0002-b.md': `# ${s.title}\nbaşka metin\n` })
    expect(await s.read()).toEqual({ source: 'tabtab', status: 'matched', match: 'content', path: 'specs/0001-a.md', branch: 'main', commit: head, signature: 'none' })
  })

  it('yalnız başlık: iki yandaki "Spec NNNN:" ve "Spec NNNN —" öneki sayılmaz', async () => {
    const s = await setup()
    expect(await s.after({ 'specs/a.md': `ön not\n# Spec 0046:  ${s.title}  \nbaşka\n` })).toMatchObject({ status: 'matched', match: 'title', path: 'specs/a.md' })
    expect(await s.after({ 'specs/b.md': `# Spec 0046 — ${s.title}\nbaşka\n` })).toMatchObject({ match: 'title', path: 'specs/b.md' })
    s.setTitle('Spec 0007: İmza kartı')
    expect(await s.after({ 'specs/c.md': '# İmza kartı\n' })).toMatchObject({ match: 'title', path: 'specs/c.md' })
    s.setTitle('Spec 0007 — İmza kartı')
    expect(await s.after({ 'specs/d.md': '# Spec 0012: İmza kartı\n' })).toMatchObject({ match: 'title', path: 'specs/d.md' })
    // yalnız ilk `# ` satırı başlıktır
    expect(await s.after({ 'specs/e.md': '# Başka\n# İmza kartı\n' })).toEqual({ source: 'tabtab', status: 'not_found', ...none, branch: 'main', commit: expect.any(String) })
  })

  it('200 karakteri aşan başlık aynı sınırda karşılaştırılır', async () => {
    const s = await setup()
    const long = 'u'.repeat(230)
    s.setTitle(long)
    expect(await s.after({ 'specs/a.md': `# Spec 0046: ${long} devamı farklı\n` })).toMatchObject({ match: 'title', path: 'specs/a.md' })
  })

  it('aynı metin: done tek dosyaysa done; done yoksa active tek dosyaysa active', async () => {
    const s = await setup()
    const t = s.text
    expect(await s.after({ 'specs/active/a.md': t, 'specs/done/a.md': t, 'specs/x.md': t })).toMatchObject({ status: 'matched', match: 'content', path: 'specs/done/a.md' })
    expect(await s.after({ 'specs/active/a.md': t, 'specs/x.md': t })).toMatchObject({ status: 'matched', path: 'specs/active/a.md' })
    const u = `# ${s.title}\nbaşka\n`
    expect(await s.after({ 'specs/active/a.md': u, 'specs/done/a.md': u })).toMatchObject({ status: 'matched', match: 'title', path: 'specs/done/a.md' })
  })

  it('birden çok aday', async () => {
    const s = await setup()
    const t = s.text
    const many = { source: 'tabtab', status: 'ambiguous', ...none, branch: 'main', commit: expect.any(String) }
    expect(await s.after({ 'specs/done/a.md': t, 'specs/done/b.md': t, 'specs/active/a.md': t })).toEqual(many)
    expect(await s.after({ 'specs/x/a.md': t, 'specs/y/a.md': t })).toEqual(many)
    expect(await s.after({ 'specs/active/a.md': t, 'specs/active/b.md': t })).toEqual(many)
    expect(await s.after({ 'specs/done/a.md': `# ${s.title}\nbir\n`, 'specs/active/a.md': `# ${s.title}\niki\n` })).toEqual(many)
  })

  it('hiç eşleşme yok', async () => {
    const s = await setup()
    expect(await s.after({ 'specs/a.md': '# Bambaşka\n' })).toMatchObject({ status: 'not_found', ...none })
    expect(await s.after({})).toMatchObject({ status: 'not_found', ...none })
  })

  it('kesilmiş liste: eşleşen dosya görünse de okunamadı', async () => {
    const s = await setup()
    const files: Record<string, string> = { 'specs/0000-a.md': s.text }
    for (let i = 1; i <= 500; i++) files[`specs/${String(i).padStart(4, '0')}-s.md`] = '# s\n'
    expect(await s.after(files)).toMatchObject({ status: 'read_failed', ...none })
  })

  it('çok büyük dosya aday değildir: başka aday yoksa okunamadı, varsa o', async () => {
    const s = await setup()
    const big = `# ${s.title}\n${'x'.repeat(262_145)}`
    expect(await s.after({ 'specs/big.md': big, 'specs/a.md': '# Bambaşka\n' })).toMatchObject({ status: 'read_failed', ...none })
    expect(await s.after({ 'specs/big.md': big, 'specs/a.md': s.text })).toMatchObject({ status: 'matched', match: 'content', path: 'specs/a.md' })
    expect(await s.after({ 'specs/big.md': big, 'specs/a.md': `# ${s.title}\n` })).toMatchObject({ status: 'matched', match: 'title', path: 'specs/a.md' })
  })
})

describe('spec-0046 REQ-13: taşınan spec', () => {
  const from = 'specs/active/a.md'
  const to = 'specs/done/a.md'

  it('kendi yolundaki imza okunur', async () => {
    const s = await setup()
    expect(await s.after({ [to]: s.text, [sigName(to)]: sig(to, s.text), [sigName(from)]: sig(from, 'eski') })).toMatchObject({ path: to, signature: 'content_matches' })
  })

  it('taşınan spec\'in imzası bulunur; metin değişmişse ve gövde yolu tutmuyorsa söylenir', async () => {
    const s = await setup()
    expect(await s.after({ [to]: s.text, [sigName(from)]: sig(from, s.text) })).toMatchObject({ path: to, signature: 'content_matches' })
    expect(await s.after({ [to]: s.text, [sigName(from)]: sig(from, 'eski metin') })).toMatchObject({ signature: 'content_changed' })
    expect(await s.after({ [to]: s.text, [sigName(from)]: sig(to, s.text) })).toMatchObject({ signature: 'path_mismatch' })
    expect(await s.after({ [to]: s.text, [sigName(from)]: '{bozuk' })).toMatchObject({ signature: 'unreadable' })
  })

  it('kendi yolunda bozuk ya da yolu tutmayan imza varken eski yola bakılmaz', async () => {
    const s = await setup()
    const old = { [to]: s.text, [sigName(from)]: sig(from, s.text) }
    expect(await s.after({ ...old, [sigName(to)]: '{bozuk' })).toMatchObject({ signature: 'unreadable' })
    expect(await s.after({ ...old, [sigName(to)]: sig(from, s.text) })).toMatchObject({ signature: 'path_mismatch' })
  })

  it('geri düşüş yalnız tam specs/done/<ad>.md → specs/active/<ad>.md', async () => {
    const s = await setup()
    const miss = async (at: string, old: string) => expect(await s.after({ [at]: s.text, [sigName(old)]: sig(old, s.text) }), at).toMatchObject({ path: at, signature: 'none' })
    await miss('specs/done/x/a.md', 'specs/active/x/a.md')
    await miss('specs/x/done/a.md', 'specs/x/active/a.md')
    await miss('specs/active/a.md', 'specs/done/a.md')
    await miss('specs/done/a.md', 'specs/a.md')
  })

  it('depo spec listesi değişmez: taşınan dosyada "imza yok"', async () => {
    const s = await setup()
    s.commit({ [to]: s.text, [sigName(from)]: sig(from, s.text) })
    const list = body<{ items: Array<{ signature: { state: string } }> }>(await w.ceo('GET', `/projects/${s.p.id}/git/specs`))
    expect(list.items.map((i) => i.signature.state)).toEqual(['none'])
  })
})

describe('spec-0046: durumlar ve erişim', () => {
  const empty = { ...none, branch: null, commit: null }

  it('bağlantı yok 200 içinde durumdur; kaynak projenin ayarıdır', async () => {
    const s = await setup(false)
    expect(await s.read()).toEqual({ source: 'tabtab', status: 'not_connected', ...empty })
    w.env.db.prepare("UPDATE project SET spec_signature_source = 'git' WHERE id = ?").run(s.p.id)
    expect(await s.read()).toEqual({ source: 'git', status: 'not_connected', ...empty })
  })

  it('okuma hatası 200 içinde durumdur; hata metni ve depo yolu dönmez', async () => {
    const s = await setup()
    s.commit({ 'specs/a.md': s.text })
    git(s.dir, 'branch', '-m', 'main', 'other')
    expect(await s.read()).toEqual({ source: 'tabtab', status: 'read_failed', ...empty })
    git(s.dir, 'branch', '-m', 'other', 'main')
    expect((await s.read()).status).toBe('matched')
    rmSync(join(s.dir, '.git'), { recursive: true, force: true })
    expect(await s.read()).toEqual({ source: 'tabtab', status: 'read_failed', ...empty })
  })

  it('veri değiştirmez: spec, imza ve denetim aynı kalır', async () => {
    const s = await setup()
    s.commit({ 'specs/done/a.md': s.text, [sigName('specs/done/a.md')]: sig('specs/done/a.md', s.text) })
    const snap = () => [w.env.db.prepare('SELECT * FROM spec').all(), w.count('signature', '1 = 1'), w.env.auditRows('1 = 1').length]
    const before = snap()
    await s.read()
    expect(snap()).toEqual(before)
  })

  it('ajan 403, müşteri görünümü 404, bilinmeyen spec 404', async () => {
    const s = await setup()
    const url = `/specs/${s.id}/git-signature`
    const a = await w.agent('dev', ALL_SCOPES)
    const denied = await a.req('GET', url)
    expect([denied.statusCode, problem(denied).code], denied.body).toEqual([403, 'agent_not_allowed'])
    expect((await w.ceo('GET', '/specs/spec-9999/git-signature')).statusCode).toBe(404)
    // müşteriye açık spec'te de uç görünmez
    w.env.db.prepare("UPDATE spec SET visibility = 'customer' WHERE id = ?").run(s.id)
    w.env.db.prepare("UPDATE project SET visibility = 'customer' WHERE id = ?").run(s.p.id)
    expect((await w.ceo('PUT', '/me/customer-view', { body: { on: true } })).statusCode).toBe(200)
    expect((await w.ceo('GET', `/specs/${s.id}`)).statusCode).toBe(200)
    expect((await w.ceo('GET', url)).statusCode).toBe(404)
  })
})
