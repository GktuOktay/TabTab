import { createHash } from 'node:crypto'
import { gitBytes } from './cli.js'

// D-2 (spec agency-bridge-deps): varsayılan dalın spec dosyaları ve imza kayıtları, YALNIZ git nesnelerinden okunur
// (çalışma ağacı yok, klon değişmez). Depo içeriği güvenilmezdir: boyut sınırlı, symlink atlanır, imza "doğrulanmadı" etiketi alır.

export const MAX_SPEC_BYTES = 262_144
export const MAX_SIG_BYTES = 8_192
export const MAX_ITEMS = 500
const BATCH_BYTES = 4 * 1024 * 1024
const SPEC_RE = /^specs\/[A-Za-z0-9._ /-]+\.md$/
export const SPEC_FILE_RE = /^specs\/[A-Za-z0-9._/-]+\.md$/

export type SigState = 'none' | 'content_matches' | 'content_changed' | 'path_mismatch' | 'unreadable'

export interface RepoSpecItem {
  path: string
  number: number | null
  title: string | null
  status: string | null
  sizeBytes: number
  tooLarge: boolean
  signature: { state: SigState; sigPath: string | null }
}

export interface RepoSpecList {
  branch: string
  commit: string
  items: RepoSpecItem[]
  truncated: boolean
  skipped: number
}

export class RepoReadError extends Error {
  constructor(readonly kind: 'ref_missing' | 'read_failed' | 'not_found' | 'too_large') {
    super(kind)
  }
}

export const sigPathFor = (spec: string): string => `approvals/${spec.replaceAll('/', '__')}.sig.json`

interface Entry {
  mode: string
  type: string
  oid: string
  size: number
  path: string
}

const sha256 = (b: Buffer): string => createHash('sha256').update(b).digest('hex')
const byteOrder = (a: string, b: string): number => Buffer.compare(Buffer.from(a), Buffer.from(b))

/** Dalın commit'i: `refs/heads/<branch>` tek commit'e çözülür; yoksa `ref_missing`. */
export async function resolveCommit(repo: string, branch: string, bin = 'git'): Promise<string> {
  const r = await gitBytes(repo, ['rev-parse', '--verify', '--end-of-options', `refs/heads/${branch}^{commit}`], bin)
  const out = r.stdout.toString('utf8').trim()
  if (r.code !== 0 || !/^[0-9a-f]{40,64}$/.test(out)) throw new RepoReadError('ref_missing')
  return out
}

async function listTree(repo: string, commit: string, bin: string): Promise<Entry[]> {
  const r = await gitBytes(repo, ['ls-tree', '-r', '-z', '--long', commit, '--', 'specs', 'approvals'], bin)
  if (r.code !== 0) throw new RepoReadError('read_failed')
  const out: Entry[] = []
  for (const rec of r.stdout.toString('utf8').split('\0')) {
    if (rec === '') continue
    const tab = rec.indexOf('\t')
    const m = /^(\d{6}) (\w+) ([0-9a-f]{40,64}) +(\d+|-)$/.exec(rec.slice(0, tab))
    if (tab < 0 || !m) throw new RepoReadError('read_failed')
    out.push({ mode: m[1]!, type: m[2]!, oid: m[3]!, size: m[4] === '-' ? 0 : Number(m[4]), path: rec.slice(tab + 1) })
  }
  return out
}

/** `cat-file --batch`: nesne kimlikleri → ham bayt. Çıktı parçalara bölünür (bellek sınırı). */
async function readBlobs(repo: string, oids: Array<{ oid: string; size: number }>, bin: string): Promise<Map<string, Buffer>> {
  const got = new Map<string, Buffer>()
  let i = 0
  while (i < oids.length) {
    const group: string[] = []
    let bytes = 0
    while (i < oids.length && (group.length === 0 || bytes + oids[i]!.size <= BATCH_BYTES)) {
      if (!got.has(oids[i]!.oid) && !group.includes(oids[i]!.oid)) {
        group.push(oids[i]!.oid)
        bytes += oids[i]!.size
      }
      i++
    }
    if (group.length === 0) continue
    const r = await gitBytes(repo, ['cat-file', '--batch'], bin, Buffer.from(`${group.join('\n')}\n`), BATCH_BYTES + group.length * 128 + 1024)
    if (r.code !== 0) throw new RepoReadError('read_failed')
    let pos = 0
    for (const oid of group) {
      const nl = r.stdout.indexOf(0x0a, pos)
      if (nl < 0) throw new RepoReadError('read_failed')
      const h = /^([0-9a-f]+) blob (\d+)$/.exec(r.stdout.subarray(pos, nl).toString('utf8'))
      if (!h || h[1] !== oid) throw new RepoReadError('read_failed')
      const len = Number(h[2])
      const end = nl + 1 + len
      if (end + 1 > r.stdout.length) throw new RepoReadError('read_failed')
      got.set(oid, Buffer.from(r.stdout.subarray(nl + 1, end)))
      pos = end + 1
    }
  }
  return got
}

function meta(text: string): { title: string | null; status: string | null } {
  const t = /^# +(.+?)\s*$/m.exec(text)
  const s = /^- Status:[ \t]*(.*?)\s*$/m.exec(text)
  const status = s?.[1] ? s[1] : null
  return { title: t ? t[1]!.slice(0, 200) : null, status: status !== null && status.length <= 40 ? status : null }
}

function signature(specPath: string, specRaw: Buffer | null, sigEntry: Entry | undefined, blobs: Map<string, Buffer>): RepoSpecItem['signature'] {
  if (!sigEntry) return { state: 'none', sigPath: null }
  const sigPath = sigEntry.path
  const bad = { state: 'unreadable' as const, sigPath }
  if (sigEntry.type !== 'blob' || sigEntry.mode === '120000' || sigEntry.size > MAX_SIG_BYTES) return bad
  const raw = blobs.get(sigEntry.oid)
  if (!raw) return bad
  let j: unknown
  try {
    j = JSON.parse(raw.toString('utf8'))
  } catch {
    return bad
  }
  if (typeof j !== 'object' || j === null) return bad
  const { spec, sha256: h } = j as { spec?: unknown; sha256?: unknown }
  if (typeof spec !== 'string' || typeof h !== 'string' || !/^[0-9a-f]{64}$/.test(h)) return bad
  if (spec !== specPath) return { state: 'path_mismatch', sigPath }
  if (!specRaw) return bad // spec çok büyük: özet doğrulanamaz
  return { state: sha256(specRaw) === h ? 'content_matches' : 'content_changed', sigPath }
}

export async function readRepoSpecs(repo: string, branch: string, bin = 'git'): Promise<RepoSpecList> {
  const commit = await resolveCommit(repo, branch, bin)
  const entries = await listTree(repo, commit, bin)
  let skipped = 0
  const specs: Entry[] = []
  const sigs = new Map<string, Entry>()
  for (const e of entries) {
    if (e.path.startsWith('approvals/')) {
      sigs.set(e.path, e)
    } else if (e.type === 'blob' && e.mode !== '120000' && SPEC_RE.test(e.path)) {
      specs.push(e)
    } else {
      skipped++
    }
  }
  specs.sort((a, b) => byteOrder(a.path, b.path))
  const truncated = specs.length > MAX_ITEMS
  const shown = specs.slice(0, MAX_ITEMS)
  const want: Array<{ oid: string; size: number }> = []
  for (const s of shown) {
    if (s.size <= MAX_SPEC_BYTES) want.push(s)
    const g = sigs.get(sigPathFor(s.path))
    if (g && g.type === 'blob' && g.mode !== '120000' && g.size <= MAX_SIG_BYTES) want.push(g)
  }
  const blobs = await readBlobs(repo, want, bin)
  const items = shown.map((s): RepoSpecItem => {
    const tooLarge = s.size > MAX_SPEC_BYTES
    const raw = tooLarge ? null : (blobs.get(s.oid) ?? null)
    const num = /^(\d{4})(?!\d)/.exec(s.path.slice(s.path.lastIndexOf('/') + 1))
    const { title, status } = raw ? meta(raw.toString('utf8')) : { title: null, status: null }
    return { path: s.path, number: num ? Number(num[1]) : null, title, status, sizeBytes: s.size, tooLarge, signature: signature(s.path, raw, sigs.get(sigPathFor(s.path)), blobs) }
  })
  return { branch, commit, items, truncated, skipped }
}

/** Tek spec dosyası (commit nesnesinden). Çağıran `SPEC_FILE_RE` ve `..` yasağını doğrular; burada bir kez daha. */
export async function readRepoSpecFile(repo: string, branch: string, path: string, bin = 'git'): Promise<{ path: string; commit: string; content: string }> {
  if (!SPEC_FILE_RE.test(path) || path.split('/').includes('..')) throw new RepoReadError('not_found')
  const commit = await resolveCommit(repo, branch, bin)
  const tree = await gitBytes(repo, ['ls-tree', '-z', '--long', commit, '--', path], bin)
  if (tree.code !== 0) throw new RepoReadError('read_failed')
  const rec = tree.stdout.toString('utf8').split('\0')[0] ?? ''
  const m = /^(\d{6}) (\w+) ([0-9a-f]{40,64}) +(\d+|-)\t(.*)$/s.exec(rec)
  if (!m || m[2] !== 'blob' || m[1] === '120000' || m[5] !== path) throw new RepoReadError('not_found')
  if (Number(m[4]) > MAX_SPEC_BYTES) throw new RepoReadError('too_large')
  const blobs = await readBlobs(repo, [{ oid: m[3]!, size: Number(m[4]) }], bin)
  const raw = blobs.get(m[3]!)
  if (!raw) throw new RepoReadError('read_failed')
  return { path, commit, content: raw.toString('utf8') }
}
