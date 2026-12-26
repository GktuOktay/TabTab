import type { Db } from '../db/connection.js'
import { abandonedBranchCheck, computeLossBounds, evaluateMarkers, findSpoolMarkers, lastCommonSeq, lostCount, oldDbCleanCheck, parseMarkerKind, readAnchorLog, strictIsoMs, verifyAnchors, SPOOL_MARKER_TTL_MS, type AnchorLine, type AnchorMismatch, type BranchCheck } from '../audit/verify.js'

// Geri yüklemede kayıp kararı (spec 0021, "Kabul edilen kayıp nasıl kaydedilir?"). Saf okuma: aday + günlük + (kilitli) eski veritabanı
// → ne kayboluyor, kim kabul etmeli, çapalı işaret yazılacak mı. Yazma ve sıra restore.ts'dedir.

/** Kanıt kaynakları: salt okunur günlük ve (toplayıcıya henüz düşmemiş işaretler için) spool. */
export interface AnchorSources {
  anchorsDir?: string | undefined
  spoolDir?: string | undefined
  nowMs: number
}

export interface CandidateCheck {
  /** Günlük + (varsa) adayın henüz toplanmamış işaretleri. */
  lines: AnchorLine[]
  /** Aday vazgeçilmiş bir kola aitse ayrıntısı; değilse null. */
  branch: BranchCheck | null
  /** Doluysa aday reddedilir (`anchor_mismatch`): hiçbir bayrak geçemez. */
  mismatchSeqs: number[]
}

const maxSeq = (db: Db): number => (db.prepare('SELECT COALESCE(MAX(seq), 0) AS m FROM audit_event').get() as { m: number }).m
export const hasAuditTable = (db: Db): boolean => db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'audit_event'").get() !== undefined
const opts = (s: AnchorSources) => ({ nowMs: s.nowMs, ...(s.spoolDir ? { spoolDir: s.spoolDir } : {}) })

/**
 * Gerçek vazgeçilmiş kolda çapasız kuyruk işaretten ÖNCE yazılmıştır. Daha yeni satır taşıyan aday o kol olamaz (kayıptan sonra yeniden
 * yazılmış veritabanı, CB-11 g): `anchor_mismatch`. Aynı seq'te birden çok işaret varsa en geç olanın zamanı sınırdır.
 */
function tailPredatesMarker(candidate: Db, lines: AnchorLine[], b: BranchCheck): boolean {
  const limit = lines.reduce((mx, l) => (l.seq === b.markerSeq && parseMarkerKind(l.kind) !== null ? Math.max(mx, strictIsoMs(l.at) ?? -Infinity) : mx), -Infinity)
  const rows = candidate.prepare('SELECT at FROM audit_event WHERE seq > ?').iterate(b.matchedLastSeq) as IterableIterator<{ at: string }>
  for (const r of rows) {
    const t = strictIsoMs(r.at)
    if (t === null || t > limit) return false
  }
  return true
}

/** Yıkıcı adımdan önce, yalnız aday ve günlük: çelişki mi, vazgeçilmiş kol mu. */
export function checkCandidate(candidate: Db, s: AnchorSources): CandidateCheck {
  if (!s.anchorsDir) return { lines: [], branch: null, mismatchSeqs: [] }
  const lines = [...readAnchorLog(s.anchorsDir).lines]
  const spooled = s.spoolDir ? findSpoolMarkers(candidate, s.spoolDir, s.nowMs, SPOOL_MARKER_TTL_MS) : []
  for (const m of spooled) if (!lines.some((l) => l.seq === m.seq && l.hash === m.hash && parseMarkerKind(l.kind) !== null)) lines.push(m)
  const bad = verifyAnchors(candidate, s.anchorsDir, opts(s)).mismatches.filter((m) => m.kind === 'hash_mismatch' || m.kind === 'missing_row')
  if (bad.length === 0) return { lines, branch: null, mismatchSeqs: [] }
  const branch = abandonedBranchCheck(candidate, lines)
  return branch.branch && tailPredatesMarker(candidate, lines, branch) ? { lines, branch, mismatchSeqs: [] } : { lines, branch: null, mismatchSeqs: [...new Set(bad.map((b) => b.seq))] }
}

/** Canlı veritabanı: okunabiliyor, hiç yok (ya da boş) veya bozuk/açılamıyor. `logOnly`: ana dosya yok/0 bayt ama `-wal`/`-journal` dolu. */
export type OldDb = { state: 'ok'; db: Db } | { state: 'missing' } | { state: 'unreadable'; logOnly?: boolean }

/** Özel kilit yalnız açılabilen veritabanında kesin kanıttır: bozuk ya da silinmiş dosyada çalışan sunucu fark edilmeyebilir. */
export const SERVER_UNVERIFIED = 'sunucunun durdurulduğu doğrulanamadı: açıksa önce durdurun, yoksa yazdıkları kaybolur'

/** "N kayıt kayıp"; hiçbir kanıt yokken "0 kayıp" denmez. */
export const lossText = (lost: number, atLeast: boolean, noun = 'kayıt'): string => (atLeast && lost === 0 ? 'kaç kaydın kaybolduğu bilinmiyor' : `${atLeast ? 'en az ' : ''}${lost} ${noun} kayıp`)

export interface LossPlan {
  /** Kaybolan denetim kaydı sayısı; `atLeast` ise alt sınır (eski veritabanı okunamadı). */
  lost: number
  atLeast: boolean
  /** İşaret satırları dışında günlükteki en yüksek seq; günlük boşsa null. */
  logTopSeq: number | null
  /** `--accept-loss` olmadan hiçbir şey değişmez. */
  needsAcceptLoss: boolean
  /** `--accept-unexplained` de olmadan hiçbir şey değişmez (vazgeçilmiş kolun çapasız kuyruğu). */
  needsAcceptUnexplained: boolean
  /** `--accept-loss` yeter ama işaret yazılmaz, 503 sürer; `--accept-unexplained` verilirse kanıtsız işaret yazılır. */
  oldUnproven: boolean
  /**
   * Eski veritabanı "Doğrulanmış" (spec 0024): bütünlük + denetim tablosu + çapa klasörü + günlükle eşleşen en az bir çapa + yedekle
   * ortak kayıt + temiz denetim. `oldUnproven` tek başına yetmez.
   */
  verified: boolean
  /** Verilen bayraklarla yazılacak işaret; yazılmayacaksa null. */
  marker: { base: number; top: number; unproven: boolean } | null
  /** Onay isteyen çıktıda gösterilecek gerekçeler. */
  notes: string[]
  /** Onaylı koşuda da uyarı olarak yinelenecek notlar (sunucu doğrulanamadı, sonraki çapalarla çelişki). */
  cautions: string[]
}

/**
 * Temizlik sıkı yorumlanır: eski veritabanı zincir + günlük + önceki işaretlerle temiz değilse, bozuksa ya da yokken günlük doluysa
 * işaret yalnız `acceptUnexplained` ile ve "kanıtsız" yazılır. Günlük ayarlı değilse (geliştirme) kayıp kararı verilemez: yalnız bozuk eski
 * veritabanı onay ister.
 */
export function planLoss(candidate: Db, old: OldDb, check: CandidateCheck, s: AnchorSources, acceptUnexplained: boolean): LossPlan {
  const unreadable = old.state === 'unreadable'
  const unreadableNote = old.state === 'unreadable' && old.logOnly ? 'ana veritabanı dosyası yok ya da boş, ama ona işlenmemiş kayıtlar (-wal) duruyor; kayıp sayısı en az değerdir' : 'mevcut veritabanı okunamıyor; kayıp sayısı en az değerdir'
  const none: LossPlan = { lost: 0, atLeast: unreadable, logTopSeq: null, needsAcceptLoss: unreadable, needsAcceptUnexplained: false, oldUnproven: unreadable, verified: false, marker: null, notes: unreadable ? [unreadableNote, SERVER_UNVERIFIED] : [], cautions: unreadable ? [SERVER_UNVERIFIED] : [] }
  if (!s.anchorsDir) return none

  const readable = old.state === 'ok' && hasAuditTable(old.db) ? old.db : null
  const oldLast = readable ? maxSeq(readable) : 0
  const common = readable ? lastCommonSeq(readable, candidate) : 0
  const b = computeLossBounds(candidate, check.lines, oldLast)
  // Taban: eski veritabanı okunabiliyorsa iki zincirin son ortak seq'ini de aşamaz. Önceki kayıplı yüklemenin kendi `restore` çapası henüz
  // toplanmamış olabilir (spool'da): günlükte görünmez, ama eski veritabanında o satır var; yeni işaretin aralığı onu kapsamalı.
  // Önceki işaretler (eski veritabanına karşı geçerli olanlar). Spool KLASÖRÜ listelenmez: imzalı macOS kurulumunda spool'un ACL'i
  // listelemeyi bilerek yasaklar (EACCES), ayrıca listelenen adlar saldırganın denetiminde ve toplayıcının kurallarından gevşektir.
  // Toplanmamış işaret yalnız adıyla (`<seq>-<olay>.json`) okunur: eski veritabanındaki HER `restore` satırı için, yaş sınırı olmadan
  // (toplayıcı kapalıyken üç yükleme arka arkaya olabilir). Yeni işaret bunların tabanını (en küçük) ve üstünü (en büyük) devralır;
  // yoksa araya giren aralık kimseye ait olmaz ve alarm kalıcı olur. 15 dk kuralı yalnız spool işaretini kanıt sayarken geçerlidir (CB-11 f).
  const same = (a: AnchorLine, l: AnchorLine): boolean => a.seq === l.seq && a.hash === l.hash && parseMarkerKind(l.kind) !== null
  const pending = readable && s.spoolDir ? findSpoolMarkers(readable, s.spoolDir, s.nowMs) : []
  const prev = readable ? evaluateMarkers(readable, [...check.lines.filter((l) => !pending.some((q) => same(q, l))), ...pending]).filter((m) => m.state === 'valid') : []
  const prevMarkerTop = prev.reduce((a, m) => Math.max(a, m.top), 0)
  // Yalnız restore satırı (seq + özet) adayda OLMAYAN bekleyen işaretin tabanı alınır. Adayda varsa o işaret yeni
  // veritabanında kendisi geçerlidir; tabanını devralmak ondan sonraki yeniden yazılmış satırları da örterdi (S-22).
  const inCand = candidate.prepare('SELECT 1 FROM audit_event WHERE seq = ? AND hash = ?')
  const prevBase = prev.filter((m) => pending.includes(m.line) && inCand.get(m.line.seq, m.line.hash) === undefined).reduce((a, m) => Math.min(a, m.base), Infinity)
  const base = readable ? Math.min(b.base, common, prevBase) : b.base
  const hasLog = check.lines.length > 0
  const counted = lostCount(oldLast, common, b.logTopSeq, b.candidateLastSeq)
  // Canlı veritabanı adayın kendisi (sahtesi) olabilir: sonraki çapaların kanıtladığı kayıtlar yine kayıptır, "0 kayıp" denmez.
  const against = check.branch?.contradicting ?? null
  const lost = Math.max(counted, against?.count ?? 0)

  let clean: boolean
  let lostUnprovenMarker = false
  let verified = false
  const notes: string[] = []
  if (unreadable) {
    clean = false
    notes.push(unreadableNote)
  } else if (!readable) {
    clean = !hasLog
    if (!clean) notes.push('mevcut veritabanı yok ama çapa günlüğü dolu')
  } else {
    const c = oldDbCleanCheck(readable, s.anchorsDir, opts(s))
    clean = c.clean
    if (!clean) notes.push(c.chain.ok ? 'mevcut veritabanı çapa günlüğüyle uyuşmuyor' : `mevcut veritabanının denetim zinciri bozuk (seq ${c.chain.brokenAtSeq})`)
    const at = candidate.prepare('SELECT 1 FROM audit_event WHERE seq = ? AND hash = ?')
    lostUnprovenMarker = c.anchors.excusedByUnproven.some((m) => at.get(m.seq, m.hash) === undefined)
    const inOld = readable.prepare('SELECT 1 FROM audit_event WHERE seq = ? AND hash = ?')
    verified = clean && common > 0 && readAnchorLog(s.anchorsDir).lines.some((l) => inOld.get(l.seq, l.hash) !== undefined)
  }
  const needsAcceptUnexplained = check.branch?.requiresAcceptUnexplained === true
  if (check.branch) notes.push('yedek, daha önce geride bırakılmış bir kola ait')
  if (check.branch?.message) notes.push(check.branch.message)
  const cautions: string[] = []
  if (against) cautions.push(`bu yedek, sonraki ${against.count} çapayla (#${against.fromSeq}${against.toSeq > against.fromSeq ? `–#${against.toSeq}` : ''}${against.lastAt ? `, son ${against.lastAt}` : ''}) çelişiyor: o çapaların kanıtladığı kayıtlar bu yedekte yok ya da farklı`)
  if (unreadable || (old.state === 'missing' && hasLog)) cautions.push(SERVER_UNVERIFIED) // boş günlüklü yeni kurulumda uyarı yok
  notes.push(...cautions)

  const needsAcceptLoss = lost > 0 || unreadable || check.branch !== null || (!readable && hasLog)
  const mark = needsAcceptLoss && (clean || acceptUnexplained)
  return {
    lost,
    atLeast: unreadable || (!readable && hasLog) || check.branch !== null || (against !== null && (!clean || against.count > counted)),
    logTopSeq: check.lines.some((l) => parseMarkerKind(l.kind) === null) ? b.logTopSeq : null,
    needsAcceptLoss,
    needsAcceptUnexplained,
    oldUnproven: !clean,
    verified,
    marker: mark ? { base, top: Math.max(b.top, base, prevMarkerTop), unproven: !clean || needsAcceptUnexplained || lostUnprovenMarker } : null,
    notes,
    cautions,
  }
}

/** İşaretsiz biten kayıplı geri yüklemede 503'ün nedeni olan çapalar (yeni veritabanına göre). */
export function unexplainedAnchors(db: Db, s: AnchorSources): AnchorMismatch[] {
  return s.anchorsDir ? verifyAnchors(db, s.anchorsDir, opts(s)).mismatches : []
}
