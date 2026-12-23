import { closeSync, constants, existsSync, fstatSync, openSync, readFileSync, readSync, readdirSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { join } from 'node:path'
import { GENESIS_HASH, sealAuditRecord } from '@tabtab/domain'
import type { Db } from '../db/connection.js'
import { rowToSealed } from './service.js'

// Zincir ve çapa doğrulaması (spec-0001 §13, §20.8-4; A-10 artımlı). Saf işlevler: worker ve CLI aynı kodu çalıştırır.

export interface ChainCheckpoint {
  seq: number
  hash: string
}

export type ChainResult =
  | { ok: true; verifiedSeq: number; verifiedHash: string; count: number }
  | { ok: false; brokenAtSeq: number; reason: 'prev_hash' | 'hash' | 'gap' | 'checkpoint_changed' | 'unsupported_hash_v'; verifiedSeq: number; verifiedHash: string; count: number }

const BATCH = 1000

/**
 * `from` kontrol noktasından (yoksa baştan) zinciri doğrular. Kontrol noktası satırı hâlâ aynı hash'e sahip olmalı
 * (geçmiş satır sessizce değiştirilmişse `checkpoint_changed`). Çözülmüş satır sırası: `seq` artan, boşluksuz.
 */
export function verifyChain(db: Db, from?: ChainCheckpoint): ChainResult {
  let prevHash = GENESIS_HASH
  let prevSeq = 0
  if (from && from.seq > 0) {
    const cp = db.prepare('SELECT hash FROM audit_event WHERE seq = ?').get(from.seq) as { hash: string } | undefined
    if (!cp || cp.hash !== from.hash) {
      return { ok: false, brokenAtSeq: from.seq, reason: 'checkpoint_changed', verifiedSeq: 0, verifiedHash: GENESIS_HASH, count: 0 }
    }
    prevHash = from.hash
    prevSeq = from.seq
  }
  const stmt = db.prepare('SELECT * FROM audit_event WHERE seq > ? ORDER BY seq LIMIT ?')
  let count = 0
  for (;;) {
    const rows = stmt.all(prevSeq, BATCH) as Array<Parameters<typeof rowToSealed>[0]>
    if (rows.length === 0) break
    for (const raw of rows) {
      const fail = (reason: Extract<ChainResult, { ok: false }>['reason']): ChainResult => ({ ok: false, brokenAtSeq: raw.seq, reason, verifiedSeq: prevSeq, verifiedHash: prevHash, count })
      if (raw.hash_v !== 1) return fail('unsupported_hash_v')
      if (raw.seq !== prevSeq + 1) return fail('gap')
      if (raw.prev_hash !== prevHash) return fail('prev_hash')
      const row = rowToSealed(raw)
      if (sealAuditRecord(row, row.prevHash).hash !== row.hash) return fail('hash')
      prevHash = raw.hash
      prevSeq = raw.seq
      count++
    }
  }
  return { ok: true, verifiedSeq: prevSeq, verifiedHash: prevHash, count }
}

export interface AnchorLine {
  seq: number
  hash: string
  at: string
  kind: string
  eventId: string
  /** Toplayıcının yazdığı 6. alan (`received_at`); yoksa ya da satır biçimi dışıysa null. */
  receivedAt: string | null
  regression: boolean
  file: string
}

/** `anchors/*.log` satırları: `seq hash at kind event_id received_at [REGRESSION]` (§20.8-2). Bozuk satırlar atlanır ve sayılır. Sıra: dosya adı, sonra satır. */
export function readAnchorLog(dir: string): { lines: AnchorLine[]; malformed: number } {
  const lines: AnchorLine[] = []
  let malformed = 0
  if (!existsSync(dir)) return { lines, malformed }
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.log')).sort()) {
    for (const raw of readFileSync(join(dir, f), 'utf8').split('\n')) {
      if (!raw.trim()) continue
      const p = raw.trim().split(/\s+/)
      const seq = Number(p[0])
      if (p.length < 5 || !Number.isInteger(seq) || !/^[0-9a-f]{64}$/.test(p[1]!)) {
        malformed++
        continue
      }
      const recv = p[5] !== undefined && p[5] !== 'REGRESSION' ? p[5] : null
      lines.push({ seq, hash: p[1]!, at: p[2]!, kind: p[3]!, eventId: p[4]!, receivedAt: recv, regression: p.includes('REGRESSION'), file: f })
    }
  }
  return { lines, malformed }
}

// ---- Kabul edilmiş kayıp: çapalı işaret (spec 0021, CB-10/CB-11) ----

const ISO_STRICT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z$/
/** Katı ISO zamanı ms'ye; biçim dışı ya da geçersiz ise null (karşılaştırmalarda "temiz sayılmaz"). */
export function strictIsoMs(s: string | null | undefined): number | null {
  if (typeof s !== 'string' || !ISO_STRICT.test(s)) return null
  const t = Date.parse(s)
  return Number.isNaN(t) ? null : t
}

/** Pencere: işaretten sonra toplanan çapa en çok bu kadar geç kalabilir. */
export const MARKER_WINDOW_MS = 10 * 60_000
/** Spool'daki işaret yalnız `restore` satırından sonraki bu sürede geçerlidir. */
export const SPOOL_MARKER_TTL_MS = 15 * 60_000

export interface MarkerKind {
  base: number
  top: number
  unproven: boolean
}

const MARKER_KIND = /^restore(-u)?\.(0|[1-9][0-9]{0,11})\.(0|[1-9][0-9]{0,11})$/
/** `restore.<taban>.<üst>` / `restore-u.<taban>.<üst>`; biçim bozuksa ya da taban > üst ise null (sıradan çapa). */
export function parseMarkerKind(kind: string): MarkerKind | null {
  const m = MARKER_KIND.exec(kind)
  if (!m) return null
  const base = Number(m[2])
  const top = Number(m[3])
  if (base > top) return null
  return { base, top, unproven: m[1] === '-u' }
}
export function markerKind(base: number, top: number, unproven: boolean): string {
  return `${unproven ? 'restore-u' : 'restore'}.${base}.${top}`
}

/** `restore` kaydının payload'ına (P2) eklenecek alanlar; nonce günlükten yeniden kurulamasın diye 16 rastgele bayt. */
export interface RestoreMarkerPayload {
  base: number
  top: number
  unexplained: boolean
  nonce: string
}
export function markerPayload(base: number, top: number, unproven: boolean): RestoreMarkerPayload {
  return { base, top, unexplained: unproven, nonce: randomBytes(16).toString('hex') }
}

export type MarkerState = 'valid' | 'inert' | 'ordinary' | 'duplicate'
export interface MarkerEval extends MarkerKind {
  line: AnchorLine
  /** Günlükteki (ya da spool'dan okunan) sıra; vazgeçilmiş kol dönemi için. */
  index: number
  state: MarkerState
  atMs: number | null
  recvMs: number | null
}

export interface AcceptedLoss {
  at: string
  /** Kaybolan ilk seq (= taban + 1). */
  fromSeq: number
  toSeq: number
  state: 'accepted' | 'inactive'
  unproven: boolean
}

const hashAt = (db: Db) => {
  const sel = db.prepare('SELECT hash FROM audit_event WHERE seq = ?')
  return (seq: number): string | null => (sel.get(seq) as { hash: string } | undefined)?.hash ?? null
}

/** Her işaret türlü satırı sınıflar: ilk özet geçerli/etkisiz/sıradan; aynı özetli sonrakiler `duplicate` (pencereyi oynatmaz). */
export function evaluateMarkers(db: Db, lines: AnchorLine[]): MarkerEval[] {
  const sel = db.prepare('SELECT id, at, action, payload_json FROM audit_event WHERE seq = ? AND hash = ?')
  const seen = new Set<string>()
  const out: MarkerEval[] = []
  lines.forEach((line, index) => {
    const k = parseMarkerKind(line.kind)
    if (!k) return
    const atMs = strictIsoMs(line.at)
    const recvMs = strictIsoMs(line.receivedAt)
    const key = `${line.seq}:${line.hash}`
    if (seen.has(key)) return void out.push({ ...k, line, index, state: 'duplicate', atMs, recvMs })
    seen.add(key)
    const row = sel.get(line.seq, line.hash) as { id: string; at: string; action: string; payload_json: string | null } | undefined
    let state: MarkerState = 'inert'
    if (row) {
      state = 'ordinary'
      let p: Partial<RestoreMarkerPayload>
      try {
        p = row.payload_json ? (JSON.parse(row.payload_json) as Partial<RestoreMarkerPayload>) : {}
      } catch {
        p = {}
      }
      if (
        row.action === 'restore' &&
        row.id === line.eventId &&
        row.at === line.at &&
        p.base === k.base &&
        p.top === k.top &&
        p.unexplained === k.unproven &&
        atMs !== null &&
        recvMs !== null
      )
        state = 'valid'
    }
    out.push({ ...k, line, index, state, atMs, recvMs })
  })
  return out
}

/** Çapa satırı geçerli işaretin kapsamında mı: `taban < seq <= üst`, min(at, received_at) < işaretin at'i, received_at <= işaretinki + 10 dk. */
export function coveringMarker(line: AnchorLine, valid: MarkerEval[]): MarkerEval | null {
  const a = strictIsoMs(line.at)
  const r = strictIsoMs(line.receivedAt)
  if (a === null || r === null) return null
  for (const m of valid) {
    if (m.state !== 'valid' || m.atMs === null || m.recvMs === null) continue
    if (line.seq > m.base && line.seq <= m.top && Math.min(a, r) < m.atMs && r <= m.recvMs + MARKER_WINDOW_MS) return m
  }
  return null
}

export function acceptedLossesOf(markers: MarkerEval[]): AcceptedLoss[] {
  return markers
    .filter((m) => m.state === 'valid' || m.state === 'inert')
    .map((m) => ({ at: m.line.at, fromSeq: m.base + 1, toSeq: m.top, state: m.state === 'valid' ? ('accepted' as const) : ('inactive' as const), unproven: m.unproven }))
}

export interface AnchorMismatch {
  seq: number
  kind: 'hash_mismatch' | 'missing_row' | 'ahead_of_db' | 'regression_marker'
  file: string
}

export interface AnchorCheck {
  ok: boolean
  checked: number
  lastAnchorSeq: number | null
  lastAnchorAt: string | null
  malformed: number
  mismatches: AnchorMismatch[]
  acceptedLosses: AcceptedLoss[]
  /** Bir çapayı ya da REGRESSION bayrağını mazur gösteren geçerli KANITSIZ işaretler (P2: yeni işaret kanıtsız olur mu). */
  excusedByUnproven: Array<{ seq: number; hash: string }>
}

export interface AnchorOpts {
  /** Toplayıcıya henüz düşmemiş son `restore` işaretini ilk 15 dk içinde bu klasörde ara. */
  spoolDir?: string
  nowMs?: number
}

const NAME_ID = /^[0-9A-Z]{26}$/
type RestoreRow = { seq: number; id: string; hash: string; at: string }
/**
 * Son `restore` satırının işaretini spool'da adıyla arar; yalnız satırın ilk 15 dk'sında (spool işaretini KANIT sayma kuralı, CB-11 f).
 * Okunamazsa ya da kural dışıysa null. Aralık devri için bkz. `findSpoolMarkers`.
 */
export function findSpoolMarker(db: Db, spoolDir: string, nowMs: number): AnchorLine | null {
  return readSpoolMarker(db.prepare("SELECT seq, id, hash, at FROM audit_event WHERE action = 'restore' ORDER BY seq DESC LIMIT 1").get() as RestoreRow | undefined, spoolDir, nowMs, SPOOL_MARKER_TTL_MS)
}
/** Veritabanındaki her `restore` satırının spool'daki işareti (adıyla okunur, klasör listelenmez), yaş sınırı olmadan; yalnız aralık devri içindir, kanıt sayılmaz. */
export function findSpoolMarkers(db: Db, spoolDir: string, nowMs: number): AnchorLine[] {
  return (db.prepare("SELECT seq, id, hash, at FROM audit_event WHERE action = 'restore' ORDER BY seq").all() as RestoreRow[]).map((r) => readSpoolMarker(r, spoolDir, nowMs, Infinity)).filter((l): l is AnchorLine => l !== null)
}
/**
 * Spool işaretini toplayıcının TÜM kurallarıyla okur (ad, `O_NOFOLLOW`, düz dosya, 1..4096 bayt, alan desenleri, ad/seq tutarlılığı); dosya
 * satırla ad, seq ve hash ile eşleşmek zorundadır. Gelecek zaman denetimi (`nowMs - atMs < -60_000`) ttl ne olursa olsun geçerlidir.
 */
function readSpoolMarker(row: RestoreRow | undefined, spoolDir: string, nowMs: number, ttlMs: number): AnchorLine | null {
  if (!row || !NAME_ID.test(row.id)) return null
  const atMs = strictIsoMs(row.at)
  if (atMs === null || nowMs - atMs > ttlMs || nowMs - atMs < -60_000) return null
  let fd: number | null = null
  try {
    fd = openSync(join(spoolDir, `${row.seq}-${row.id}.json`), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK) // FIFO'da asılı kalmaz
    const st = fstatSync(fd)
    if (!st.isFile() || st.size < 1 || st.size > 4096) return null
    const buf = Buffer.alloc(4097)
    const n = readSync(fd, buf, 0, 4097, 0)
    const j = JSON.parse(buf.subarray(0, n).toString('utf8')) as Record<string, unknown>
    const seq = String(j.seq ?? ''), hash = String(j.hash ?? ''), at = String(j.at ?? ''), kind = String(j.kind ?? ''), eid = String(j.event_id ?? '')
    if (!(/^[0-9]{1,12}$/.test(seq) && /^[0-9a-f]{64}$/.test(hash) && /^[A-Za-z][A-Za-z0-9_.-]{0,40}$/.test(kind) && /^[A-Za-z0-9_-]{1,64}$/.test(eid) && /^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9:.]+Z$/.test(at))) return null
    if (Number(seq) !== row.seq || parseMarkerKind(kind) === null) return null
    return { seq: Number(seq), hash, at, kind, eventId: eid, receivedAt: new Date(nowMs).toISOString(), regression: false, file: 'spool' }
  } catch {
    return null
  } finally {
    if (fd !== null) closeSync(fd)
  }
}

interface Evidence {
  mismatches: AnchorMismatch[]
  markers: MarkerEval[]
  excusedByUnproven: Array<{ seq: number; hash: string }>
}

function evaluate(db: Db, all: AnchorLine[]): Evidence {
  const maxSeq = (db.prepare('SELECT COALESCE(MAX(seq), 0) AS m FROM audit_event').get() as { m: number }).m
  const at = hashAt(db)
  const markers = evaluateMarkers(db, all)
  const valid = markers.filter((m) => m.state === 'valid')
  const inertSeqs = markers.filter((m) => m.state === 'inert').map((m) => m.line.seq)
  const maxValidTop = valid.reduce((a, m) => Math.max(a, m.top), -1)
  const mismatches: AnchorMismatch[] = []
  const excused = new Map<string, { seq: number; hash: string }>()
  const use = (m: MarkerEval | undefined | null): void => {
    if (m && m.unproven) excused.set(`${m.line.seq}:${m.line.hash}`, { seq: m.line.seq, hash: m.line.hash })
  }
  for (const l of all) {
    const row = l.seq <= maxSeq ? at(l.seq) : null
    const matches = row === l.hash
    const isMarker = parseMarkerKind(l.kind) !== null
    const cover = isMarker ? null : coveringMarker(l, valid)
    if (l.regression) {
      const topM = matches && l.seq <= maxValidTop ? valid.find((m) => l.seq <= m.top) : undefined
      const explained = isMarker || cover !== null || topM !== undefined || (matches && inertSeqs.some((s) => l.seq <= s))
      if (!explained) mismatches.push({ seq: l.seq, kind: 'regression_marker', file: l.file })
      else if (!isMarker) use(cover ?? topM)
    }
    if (matches || isMarker) continue // işaret satırı: etkisizse uyuşmazlık sayılmaz
    if (cover) {
      use(cover)
      continue
    }
    if (l.seq > maxSeq) mismatches.push({ seq: l.seq, kind: 'ahead_of_db', file: l.file })
    else if (row === null) mismatches.push({ seq: l.seq, kind: 'missing_row', file: l.file })
    else mismatches.push({ seq: l.seq, kind: 'hash_mismatch', file: l.file })
  }
  return { mismatches, markers, excusedByUnproven: [...excused.values()] }
}

/**
 * Her çapa `(seq, hash)` çifti DB ile eşleşmeli ve DB'deki son `seq` son çapa `seq`'inden küçük olmamalı (§20.8-4).
 * Çapa seq'i DB'nin ilerisindeyse kayıt silinmiş/geri yüklenmiştir (KA-16). İstisna: veritabanında doğrulanan geçerli işaretin
 * kapsamındaki çapalar (kabul edilmiş kayıp, spec 0021). `opts.spoolDir` verilirse toplanmamış son işaret de aranır.
 */
export function verifyAnchors(db: Db, anchorsDir: string, opts: AnchorOpts = {}): AnchorCheck {
  const { lines, malformed } = readAnchorLog(anchorsDir)
  const all = [...lines]
  if (opts.spoolDir) {
    const sm = findSpoolMarker(db, opts.spoolDir, opts.nowMs ?? Date.now())
    if (sm && !lines.some((l) => l.seq === sm.seq && l.hash === sm.hash && parseMarkerKind(l.kind) !== null)) all.push(sm)
  }
  const ev = evaluate(db, all)
  const last = lines.reduce<AnchorLine | null>((a, l) => (a === null || l.seq >= a.seq ? l : a), null)
  const lastByTime = lines.reduce<string | null>((a, l) => (a === null || l.at > a ? l.at : a), null)
  return {
    ok: ev.mismatches.length === 0,
    checked: lines.length,
    lastAnchorSeq: last?.seq ?? null,
    lastAnchorAt: lastByTime,
    malformed,
    mismatches: ev.mismatches,
    acceptedLosses: acceptedLossesOf(ev.markers),
    excusedByUnproven: ev.excusedByUnproven,
  }
}

// ---- P2 için dışa açılanlar ----

export interface OldDbClean {
  clean: boolean
  chain: ChainResult
  anchors: AnchorCheck
}
/** Eski (canlı) veritabanı zincir + günlük + önceki işaretlerle temiz mi (`--accept-loss` yeter mi). */
export function oldDbCleanCheck(db: Db, anchorsDir: string, opts: AnchorOpts = {}): OldDbClean {
  const chain = verifyChain(db)
  const anchors = verifyAnchors(db, anchorsDir, opts)
  return { clean: chain.ok && anchors.ok, chain, anchors }
}

/** İki zincirin son ortak seq'i (hash zincirli olduğu için eşitlik tekdüze: ikili arama). */
export function lastCommonSeq(a: Db, b: Db): number {
  const max = (d: Db): number => (d.prepare('SELECT COALESCE(MAX(seq), 0) AS m FROM audit_event').get() as { m: number }).m
  const ha = hashAt(a)
  const hb = hashAt(b)
  let lo = 0
  let hi = Math.min(max(a), max(b))
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2)
    const x = ha(mid)
    if (x !== null && x === hb(mid)) lo = mid
    else hi = mid - 1
  }
  return lo
}

export interface LossBounds {
  base: number
  top: number
  /** Adayla uyuşmayan ve adaydaki geçerli işaretle açıklanmayan ilk günlük satırı (işaret satırları sayılmaz); yoksa null. */
  firstUnexplainedSeq: number | null
  /** Günlükteki en yüksek seq (işaret satırları sayılmaz). */
  logTopSeq: number
  candidateLastSeq: number
}
/**
 * `taban` = min(adayın son seq'i, ilk açıklanmamış satırın seq'i - 1); eski veritabanı okunabiliyorsa `planLoss` bunu iki zincirin son ortak
 * seq'iyle de keser (burada eski veritabanı yok). `üst` = max(günlük tepesi, eski son seq). */
export function computeLossBounds(candidate: Db, lines: AnchorLine[], oldLastSeq: number): LossBounds {
  const candidateLastSeq = (candidate.prepare('SELECT COALESCE(MAX(seq), 0) AS m FROM audit_event').get() as { m: number }).m
  const at = hashAt(candidate)
  const valid = evaluateMarkers(candidate, lines).filter((m) => m.state === 'valid')
  let first: number | null = null
  let logTop = 0
  for (const l of lines) {
    if (parseMarkerKind(l.kind) !== null) continue
    logTop = Math.max(logTop, l.seq)
    if (l.seq <= candidateLastSeq && at(l.seq) === l.hash) continue
    if (coveringMarker(l, valid)) continue
    first = first === null ? l.seq : Math.min(first, l.seq)
  }
  return { base: first === null ? candidateLastSeq : Math.min(candidateLastSeq, first - 1), top: Math.max(logTop, oldLastSeq), firstUnexplainedSeq: first, logTopSeq: logTop, candidateLastSeq }
}
/** `lost` = max(eski son seq - ortak son seq, günlük tepesi - adayın son seq'i, 0). */
export function lostCount(oldLastSeq: number, commonSeq: number, logTopSeq: number, candidateLastSeq: number): number {
  return Math.max(oldLastSeq - commonSeq, logTopSeq - candidateLastSeq, 0)
}

export interface BranchCheck {
  /** Aday günlüğün bir işaretten önceki haliyle uyuşuyor: gerçek vazgeçilmiş kol. Değilse `anchor_mismatch`. */
  branch: boolean
  markerSeq: number | null
  matchedLastSeq: number
  unprovenCount: number
  unprovenFromSeq: number | null
  unprovenToSeq: number | null
  /** Dönemdeki son eşleşen çapadan sonra satır var: `--accept-unexplained` şart; yeni işaret kanıtsız. */
  requiresAcceptUnexplained: boolean
  message: string | null
  /** İşaretten SONRAKİ (işaretin kendi `restore` satırı dahil) ve adayla çelişen çapalar: bu kola dönmekle geride bırakılan kanıtlı kayıtlar. */
  contradicting: ContradictingAnchors | null
}
export interface ContradictingAnchors {
  /** Farklı (seq, özet) sayısı; her biri adayda olmayan ya da farklı olan en az bir kaydı kanıtlar. */
  count: number
  fromSeq: number
  toSeq: number
  /** Son toplanma zamanı (yoksa çapanın `at`'i); biçim dışıysa null. */
  lastAt: string | null
}
function contradictingAnchors(lines: AnchorLine[]): ContradictingAnchors | null {
  if (lines.length === 0) return null
  const seqs = lines.map((l) => l.seq)
  const times = lines.map((l) => strictIsoMs(l.receivedAt) ?? strictIsoMs(l.at)).filter((t): t is number => t !== null)
  return {
    count: new Set(lines.map((l) => `${l.seq}:${l.hash}`)).size,
    fromSeq: seqs.reduce((a, b) => Math.min(a, b)),
    toSeq: seqs.reduce((a, b) => Math.max(a, b)),
    lastAt: times.length > 0 ? `${new Date(times.reduce((a, b) => Math.max(a, b))).toISOString().slice(0, 19)}Z` : null,
  }
}
/**
 * Vazgeçilmiş kola dönüş. Dönem yalnız, aynı seq + özeti taşıyan `daily` satırı günlükte olan işaret için sayılır; aday o işaretin
 * `restore` satırını içermemeli; işaretten ÖNCEKİ günlük satırlarının (işaretle aynı seq + özetli satırlar ve işaret satırları
 * hariç) adayın son seq'ine kadar olanların hepsi adayla eşleşmeli ve en az biri olmalı; adayın son seq'inden sonraki satırlar atlanır: o kayıtlar
 * adayda yoktur, `lost` sayısına günlük tepesi üzerinden girer (`contradicting` yalnız işaretten sonrakileri taşır). Böylece yanlış yedekten
 * sonra doğru (daha yeni) yedek yüklenebilir; adayın son seq'ine kadar farklı olan satır ise çelişkidir. Birden çok işaret varsa en az
 * kanıtsız kuyruk bırakan seçilir.
 *
 * Adayın son seq'i işaretin `üst` değerini aşamaz: `üst` = max(günlük tepesi, eski son seq) olduğundan gerçek kolun ucu onun içindedir;
 * aşan satırlar kayıptan sonra uydurulmuştur (`at`'i geriye alınmış olsa da, S-01). BİLEREK KABUL: işaret eski veritabanı okunamadan ya da
 * kuyruğu kesikken yazıldıysa `üst` yalnız bilinen tepedir; o kolun daha uzun, çapasız kuyruklu GERÇEK bir yedeği de burada reddedilir.
 * KALAN PENCERE: son eşleşen çapa ile `üst` arasındaki çapasız satırların içeriği kanıtlanamaz; bu yüzden iki bayrak ve `contradicting` gösterilir.
 */
export function abandonedBranchCheck(candidate: Db, lines: AnchorLine[]): BranchCheck {
  const none: BranchCheck = { branch: false, markerSeq: null, matchedLastSeq: 0, unprovenCount: 0, unprovenFromSeq: null, unprovenToSeq: null, requiresAcceptUnexplained: false, message: null, contradicting: null }
  const at = hashAt(candidate)
  const candLast = (candidate.prepare('SELECT COALESCE(MAX(seq), 0) AS m FROM audit_event').get() as { m: number }).m
  const own = evaluateMarkers(candidate, lines).filter((m) => m.state === 'valid')
  const seen = new Set<string>()
  let best: BranchCheck | null = null
  lines.forEach((m, mi) => {
    const k = parseMarkerKind(m.kind)
    if (k === null) return
    const key = `${m.seq}:${m.hash}`
    if (seen.has(key)) return
    seen.add(key)
    if (!lines.some((d) => d.kind === 'daily' && d.seq === m.seq && d.hash === m.hash)) return
    if (candLast > k.top) return // gerçek kolun ucu üst sınırı aşamaz
    if (m.seq <= candLast && at(m.seq) === m.hash) return // aday işaretin restore satırını içeriyor: kola dönüş değil
    const ownBefore = own.filter((o) => o.index < mi)
    let matched = 0
    for (const l of lines.slice(0, mi)) {
      if (parseMarkerKind(l.kind) !== null || (l.seq === m.seq && l.hash === m.hash)) continue
      if (l.seq > candLast) continue // adayda yok: çelişki değil kayıp, `lost` sayar
      if (at(l.seq) !== l.hash) {
        // Adayın kendi geçerli işareti bu çapayı örtüyorsa (kayıp zaten kabul edilmiş) çelişki değildir; eşleşmiş de sayılmaz.
        // Yalnız kopuş noktasından ÖNCEKİ geçerli işaretler örter: günlükte sonra gelen işaret, yeniden yazılmış adayı aklayamaz (S-21).
        if (coveringMarker(l, ownBefore)) continue
        return
      }
      matched = Math.max(matched, l.seq)
    }
    if (matched === 0) return
    const count = Math.max(candLast - matched, 0)
    const cand: BranchCheck = {
      branch: true,
      markerSeq: m.seq,
      matchedLastSeq: matched,
      unprovenCount: count,
      unprovenFromSeq: count > 0 ? matched + 1 : null,
      unprovenToSeq: count > 0 ? candLast : null,
      requiresAcceptUnexplained: count > 0,
      message: count > 0 ? `${count} kayıt (#${matched + 1}–#${candLast}) hiçbir çapayla doğrulanamadı, yeniden yazılmış olabilir` : null,
      contradicting: contradictingAnchors(
        lines.filter((l, i) => parseMarkerKind(l.kind) === null && (i > mi || (l.seq === m.seq && l.hash === m.hash)) && (l.seq > candLast || at(l.seq) !== l.hash)),
      ),
    }
    if (best === null || cand.unprovenCount < best.unprovenCount) best = cand
  })
  return best ?? none
}
