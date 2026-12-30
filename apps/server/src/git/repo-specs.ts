import { createHash } from 'node:crypto'
import { assertRepoConfig, gitBytes } from './cli.js'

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

/** `cat-file --batch`: nesne kimlikleri → ham bayt. Çıktı parçalara bölünür; her nesne `each`'e verilir ve parça hemen
 * bırakılır (S-12: tüm blob'lar bellekte tutulmaz, çağıran yalnız türetilmiş küçük özeti saklar). */
async function readBlobs(repo: string, oids: Array<{ oid: string; size: number }>, bin: string, each: (oid: string, raw: Buffer) => void): Promise<void> {
  const seen = new Set<string>()
  let i = 0
  while (i < oids.length) {
    const group: string[] = []
    let bytes = 0
    while (i < oids.length && (group.length === 0 || bytes + oids[i]!.size <= BATCH_BYTES)) {
      if (!seen.has(oids[i]!.oid)) {
        seen.add(oids[i]!.oid)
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
      each(oid, r.stdout.subarray(nl + 1, end))
      pos = end + 1
    }
  }
}

/** S-12: süreç başına en çok 2 eşzamanlı depo spec okuması (her biri birkaç git süreci + 4 MiB'a kadar parça). */
const MAX_CONCURRENT_READS = 2
let active = 0
const waiting: Array<() => void> = []
async function withReadSlot<T>(fn: () => Promise<T>): Promise<T> {
  if (active >= MAX_CONCURRENT_READS) await new Promise<void>((res) => waiting.push(res))
  else active++
  try {
    return await fn()
  } finally {
    const next = waiting.shift()
    if (next) next() // yuva doğrudan devredilir: active değişmez
    else active--
  }
}

function meta(text: string): { title: string | null; status: string | null; key: string | null } {
  // Satır bütün yakalanır, sondaki boşluk sonra kırpılır: süre satır uzunluğuyla doğrusal kalır.
  const t = /^# +([^ \n\r\u2028\u2029].*)$/m.exec(text)
  const s = /^- Status:[ \t]*(.*)$/m.exec(text)
  const title = t ? t[1]!.trimEnd() : null
  const status = s?.[1]!.trimEnd() || null
  return { title: title === null ? null : title.slice(0, 200), status: status !== null && status.length <= 40 ? status : null, key: title === null ? null : titleKey(title) }
}

type SigBody = { spec: string; sha256: string } | null

function parseSig(raw: Buffer): SigBody {
  let j: unknown
  try {
    j = JSON.parse(raw.toString('utf8'))
  } catch {
    return null
  }
  if (typeof j !== 'object' || j === null) return null
  const { spec, sha256: h } = j as { spec?: unknown; sha256?: unknown }
  if (typeof spec !== 'string' || typeof h !== 'string' || !/^[0-9a-f]{64}$/.test(h)) return null
  return { spec, sha256: h }
}

function signature(specPath: string, specHash: string | null, sigEntry: Entry | undefined, sigs: Map<string, SigBody>): RepoSpecItem['signature'] {
  if (!sigEntry) return { state: 'none', sigPath: null }
  const sigPath = sigEntry.path
  const bad = { state: 'unreadable' as const, sigPath }
  if (sigEntry.type !== 'blob' || sigEntry.mode === '120000' || sigEntry.size > MAX_SIG_BYTES) return bad
  const j = sigs.get(sigEntry.oid)
  if (!j) return bad
  if (j.spec !== specPath) return { state: 'path_mismatch', sigPath }
  if (specHash === null) return bad // spec çok büyük: özet doğrulanamaz
  return { state: specHash === j.sha256 ? 'content_matches' : 'content_changed', sigPath }
}

export function readRepoSpecs(repo: string, branch: string, bin = 'git'): Promise<RepoSpecList> {
  return withReadSlot(async () => (await scanRepoSpecs(repo, branch, bin)).list)
}

/* ---------- spec-0046 REQ-12, REQ-13: TabTab spec'ine karşılık gelen depo dosyası ---------- */

export interface RepoSpecMatch {
  status: 'not_found' | 'ambiguous' | 'read_failed' | 'matched'
  match: 'content' | 'title' | null
  path: string | null
  branch: string
  commit: string
  signature: SigState | null
}

/** Başlık karşılaştırması: baştaki "Spec NNNN:" / "Spec NNNN —" atılır; depo okuyucusunun 200 karakter sınırı iki yana uygulanır. */
const titleKey = (title: string): string => title.trim().replace(/^Spec \d{4}(?::| —)/, '').trim().slice(0, 200).trim()

/** Taşınan spec: yalnız `specs/done/<ad>.md` için eski yol. */
function movedFrom(path: string): string | null {
  const m = /^specs\/done\/([^/]+\.md)$/.exec(path)
  return m ? `specs/active/${m[1]}` : null
}

export function findRepoSpec(repo: string, branch: string, spec: { title: string; body: string }, bin = 'git'): Promise<RepoSpecMatch> {
  return withReadSlot(async () => {
    const { list, facts } = await scanRepoSpecs(repo, branch, bin, true)
    const miss = (status: RepoSpecMatch['status']): RepoSpecMatch => ({ status, match: null, path: null, branch: list.branch, commit: list.commit, signature: null })
    if (list.truncated) return miss('read_failed')
    const bodyHash = sha256(Buffer.from(spec.body))
    const title = titleKey(spec.title)
    let match: 'content' | 'title' = 'content'
    let found = list.items.filter((i) => facts.get(i.path)?.hash === bodyHash)
    if (found.length === 0) {
      match = 'title'
      found = list.items.filter((i) => title !== '' && facts.get(i.path)?.title === title)
    }
    if (found.length === 0) return miss(list.items.some((i) => i.tooLarge) ? 'read_failed' : 'not_found')
    let pick = found.length === 1 ? found[0] : undefined
    if (!pick && new Set(found.map((i) => facts.get(i.path)!.hash)).size === 1) {
      const done = found.filter((i) => i.path.startsWith('specs/done/'))
      const rest = done.length > 0 ? done : found.filter((i) => i.path.startsWith('specs/active/'))
      if (rest.length === 1) pick = rest[0]
    }
    if (!pick) return miss('ambiguous')
    return { status: 'matched', match, path: pick.path, branch: list.branch, commit: list.commit, signature: pick.signature.state }
  })
}

/** `moved`: kendi yolunda imza dosyası hiç olmayan taşınan spec'in imzası eski yoldan okunur (yalnız tekil spec sorgusu). */
async function scanRepoSpecs(repo: string, branch: string, bin: string, moved = false): Promise<{ list: RepoSpecList; facts: Map<string, { hash: string; title: string | null }> }> {
  await assertRepoConfig(repo, bin) // S-17: depo spec okuyucusu da yapılandırma izin listesini uygular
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
  const specOids = new Set<string>()
  const sigOids = new Set<string>()
  /** İmzanın arandığı yol: kendi yolu; taşınan spec'te kendi imzası hiç yoksa eski yol. */
  const signedAs = (path: string): string => (moved && !sigs.has(sigPathFor(path)) ? (movedFrom(path) ?? path) : path)
  for (const s of shown) {
    if (s.size <= MAX_SPEC_BYTES) {
      want.push(s)
      specOids.add(s.oid)
    }
    const g = sigs.get(sigPathFor(signedAs(s.path)))
    if (g && g.type === 'blob' && g.mode !== '120000' && g.size <= MAX_SIG_BYTES) {
      want.push(g)
      sigOids.add(g.oid)
    }
  }
  // Her blob okunduğu anda özetlenir (başlık, status, sha256 / imza gövdesi); ham bayt tutulmaz.
  const specMeta = new Map<string, { title: string | null; status: string | null; hash: string; key: string | null }>()
  const sigBody = new Map<string, SigBody>()
  await readBlobs(repo, want, bin, (oid, raw) => {
    if (specOids.has(oid)) specMeta.set(oid, { ...meta(raw.toString('utf8')), hash: sha256(raw) })
    if (sigOids.has(oid)) sigBody.set(oid, parseSig(raw))
  })
  const facts = new Map<string, { hash: string; title: string | null }>()
  const items = shown.map((s): RepoSpecItem => {
    const tooLarge = s.size > MAX_SPEC_BYTES
    const d = tooLarge ? null : (specMeta.get(s.oid) ?? null)
    const num = /^(\d{4})(?!\d)/.exec(s.path.slice(s.path.lastIndexOf('/') + 1))
    if (d) facts.set(s.path, { hash: d.hash, title: d.key })
    const at = signedAs(s.path)
    return { path: s.path, number: num ? Number(num[1]) : null, title: d?.title ?? null, status: d?.status ?? null, sizeBytes: s.size, tooLarge, signature: signature(at, d?.hash ?? null, sigs.get(sigPathFor(at)), sigBody) }
  })
  return { list: { branch, commit, items, truncated, skipped }, facts }
}

/** Tek spec dosyası (commit nesnesinden). Çağıran `SPEC_FILE_RE` ve `..` yasağını doğrular; burada bir kez daha. */
export function readRepoSpecFile(repo: string, branch: string, path: string, bin = 'git'): Promise<{ path: string; commit: string; content: string }> {
  return withReadSlot(() => readOneSpec(repo, branch, path, bin))
}

async function readOneSpec(repo: string, branch: string, path: string, bin: string): Promise<{ path: string; commit: string; content: string }> {
  await assertRepoConfig(repo, bin)
  if (!SPEC_FILE_RE.test(path) || path.split('/').includes('..')) throw new RepoReadError('not_found')
  const commit = await resolveCommit(repo, branch, bin)
  const tree = await gitBytes(repo, ['ls-tree', '-z', '--long', commit, '--', path], bin)
  if (tree.code !== 0) throw new RepoReadError('read_failed')
  const rec = tree.stdout.toString('utf8').split('\0')[0] ?? ''
  const m = /^(\d{6}) (\w+) ([0-9a-f]{40,64}) +(\d+|-)\t(.*)$/s.exec(rec)
  if (!m || m[2] !== 'blob' || m[1] === '120000' || m[5] !== path) throw new RepoReadError('not_found')
  if (Number(m[4]) > MAX_SPEC_BYTES) throw new RepoReadError('too_large')
  let content: string | null = null
  await readBlobs(repo, [{ oid: m[3]!, size: Number(m[4]) }], bin, (_oid, raw) => {
    content = raw.toString('utf8')
  })
  if (content === null) throw new RepoReadError('read_failed')
  return { path, commit, content }
}
