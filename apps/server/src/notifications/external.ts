import { readFileSync } from 'node:fs'
import type { Logger } from 'pino'
import type { Clock as DomainClock, IdGen } from '@tabtab/domain'
import { assertOutsideTx, runInContext, type AsyncDb } from '../db/async.js'
import type { Config } from '../config.js'

// Dış bildirim (WP-13 ek, CEO kararı): e-posta (SMTP) ve ntfy; ikisi de İSTEĞE BAĞLI. Yapılandırılmamışsa özellik görünmez/kapalıdır.
// İçerik asgari: yalnız başlık + bağlantı (ajan serbest metni, gövde, sır YOK; başlık tek satıra indirilir, kısaltılır).
// E-posta özet (digest) olarak, en fazla 10 dakikada bir; ntfy tek tek. Hata: 1 dk, 5 dk geri çekilmeyle toplam 3 deneme.
// Sırlar (SMTP parolası, ntfy belirteci) DOSYADAN okunur, günlüğe ve veritabanına asla yazılmaz.

export const DIGEST_WINDOW_MS = 10 * 60_000
export const TEST_WINDOW_MS = 60_000
export const MAX_ATTEMPTS = 3
const BACKOFF_MS = [60_000, 300_000] as const
const DIGEST_MAX_ITEMS = 50
const NTFY_BATCH = 20
const TEST_TITLE = 'TabTab test bildirimi'

export type ExternalTarget = 'email' | 'ntfy'
export type TestIds = Partial<Record<ExternalTarget, string>>

export interface EmailTarget {
  host: string
  port: number
  /** Doğrudan TLS (smtps / 465). */
  secure: boolean
  /** STARTTLS zorunlu (localhost dışında hep). */
  requireTLS: boolean
  user?: string
  /** `smtps://kullanıcı:parola@...` biçimiyle gelen parola; yalnız bellekte. */
  inlinePass?: string
  passFile?: string
  from: string
  to: string[]
}

export interface NtfyTarget {
  url: string
  topic: string
  tokenFile?: string
}

export interface MailMessage {
  from: string
  to: string[]
  subject: string
  text: string
}

export interface ExternalTransport {
  sendMail(t: Omit<EmailTarget, 'passFile' | 'inlinePass'> & { pass?: string }, m: MailMessage): Promise<void>
  sendNtfy(t: { url: string; topic: string; token?: string }, m: { title: string; message: string; click: string; priority: number }): Promise<void>
}

const isLocalHost = (h: string): boolean => h === 'localhost' || h === '127.0.0.1' || h === '::1' || h === '[::1]' || h.endsWith('.localhost')
const ADDR = /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[^\s@<>"',;]+$|^[^\s@<>"',;]+@localhost$/
const FROM = /^(?:[^<>\r\n]*<[^\s@<>]+@[^\s@<>]+>|[^\s@<>"',;]+@[^\s@<>"',;]+)$/

export interface ResolvedTargets {
  email: EmailTarget | null
  ntfy: NtfyTarget | null
}

/** Ham ayarlardan hedefleri çözer; eksik ya da güvensiz (düz bağlantı, localhost dışı) ayar hedefi KAPALI bırakır. */
export function resolveTargets(c: Config['externalNotify']): ResolvedTargets {
  let email: EmailTarget | null = null
  if (c.mailFrom && FROM.test(c.mailFrom) && c.mailTo.length > 0 && c.mailTo.every((a) => ADDR.test(a))) {
    try {
      if (c.smtpUrl) {
        const u = new URL(c.smtpUrl)
        if (u.protocol === 'smtps:' || u.protocol === 'smtp:') {
          const secure = u.protocol === 'smtps:'
          const port = u.port ? Number(u.port) : secure ? 465 : 587
          const host = u.hostname
          email = {
            host,
            port,
            secure,
            requireTLS: !secure && !isLocalHost(host),
            ...(u.username ? { user: decodeURIComponent(u.username) } : {}),
            ...(u.password ? { inlinePass: decodeURIComponent(u.password) } : {}),
            ...(c.smtpPassFile ? { passFile: c.smtpPassFile } : {}),
            from: c.mailFrom,
            to: c.mailTo,
          }
        }
      } else if (c.smtpHost) {
        const port = c.smtpPort ?? 587
        const secure = port === 465
        email = {
          host: c.smtpHost,
          port,
          secure,
          requireTLS: !secure && !isLocalHost(c.smtpHost),
          ...(c.smtpUser ? { user: c.smtpUser } : {}),
          ...(c.smtpPassFile ? { passFile: c.smtpPassFile } : {}),
          from: c.mailFrom,
          to: c.mailTo,
        }
      }
    } catch {
      email = null
    }
  }
  let ntfy: NtfyTarget | null = null
  if (c.ntfyUrl && c.ntfyTopic) {
    try {
      const u = new URL(c.ntfyUrl)
      if (u.protocol === 'https:' || (u.protocol === 'http:' && isLocalHost(u.hostname))) {
        ntfy = { url: `${u.origin}${u.pathname.replace(/\/+$/, '')}`, topic: c.ntfyTopic, ...(c.ntfyTokenFile ? { tokenFile: c.ntfyTokenFile } : {}) }
      }
    } catch {
      ntfy = null
    }
  }
  return { email, ntfy }
}

/** Gerçek aktarım: e-posta `nodemailer` (TLS zorunlu, sertifika doğrulaması açık), ntfy `fetch` (JSON yayın). */
export class RealTransport implements ExternalTransport {
  async sendMail(t: Parameters<ExternalTransport['sendMail']>[0], m: MailMessage): Promise<void> {
    assertOutsideTx('sendMail')
    const { createTransport } = await import('nodemailer')
    const tr = createTransport({
      host: t.host,
      port: t.port,
      secure: t.secure,
      requireTLS: t.requireTLS,
      tls: { rejectUnauthorized: true, minVersion: 'TLSv1.2' },
      ...(t.user && t.pass ? { auth: { user: t.user, pass: t.pass } } : {}),
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 20_000,
    })
    try {
      await tr.sendMail({ from: m.from, to: m.to, subject: m.subject, text: m.text })
    } finally {
      tr.close()
    }
  }

  async sendNtfy(t: { url: string; topic: string; token?: string }, m: { title: string; message: string; click: string; priority: number }): Promise<void> {
    assertOutsideTx('sendNtfy')
    const res = await fetch(t.url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(t.token ? { authorization: `Bearer ${t.token}` } : {}) },
      body: JSON.stringify({ topic: t.topic, title: m.title, message: m.message, click: m.click, priority: m.priority }),
      signal: AbortSignal.timeout(10_000),
      redirect: 'error',
    })
    if (!res.ok) throw new Error(`ntfy HTTP ${res.status}`)
  }
}

/** Tek satır, denetim karakterleri yok, kısaltılmış başlık (başlık enjeksiyonu ve uzun metin önlemi). */
export function cleanTitle(s: string, max = 120): string {
  // eslint-disable-next-line no-control-regex
  const one = s.replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, ' ').replace(/\s+/g, ' ').trim()
  return one.length > max ? `${one.slice(0, max - 1)}…` : one
}

const maskAddr = (a: string): string => {
  const [l = '', d = ''] = a.split('@')
  return `${l.slice(0, 1)}***@${d}`
}

export interface DeliveryView {
  id: string
  target: ExternalTarget
  kind: 'notification' | 'test'
  title: string
  state: 'pending' | 'sent' | 'failed'
  attempts: number
  lastError: string | null
  createdAt: string
  sentAt: string | null
}

interface DeliveryRaw {
  id: string
  target: ExternalTarget
  kind: 'notification' | 'test'
  title: string
  link: string
  urgent: number
  state: 'pending' | 'sent' | 'failed'
  attempts: number
  last_error: string | null
  created_at: string
  sent_at: string | null
}

export interface ExternalDeps {
  db: AsyncDb
  clock: DomainClock
  ids: IdGen
  logger: Logger
  config: Pick<Config, 'externalNotify' | 'origin'>
  transport?: ExternalTransport
  /** Test: sır dosyası okuyucu. */
  readSecret?: (path: string) => string
}

export class ExternalNotifier {
  private readonly targets: ResolvedTargets
  private readonly transport: ExternalTransport
  private running: Promise<void> | null = null
  private timer: NodeJS.Timeout | undefined

  constructor(private readonly d: ExternalDeps) {
    this.targets = resolveTargets(d.config.externalNotify)
    this.transport = d.transport ?? new RealTransport()
  }

  configured(t: ExternalTarget): boolean {
    return this.targets[t] !== null
  }

  anyConfigured(): boolean {
    return this.targets.email !== null || this.targets.ntfy !== null
  }

  private secret(path: string | undefined): string | undefined {
    if (!path) return undefined
    const v = (this.d.readSecret ?? ((p: string) => readFileSync(p, 'utf8')))(path).trim()
    return v.length > 0 ? v : undefined
  }

  /** Hata metnini sırdan arındırır, tek satıra indirir ve kısaltır. */
  private redact(err: unknown, secrets: Array<string | undefined>): string {
    const code = typeof err === 'object' && err !== null && 'code' in err && typeof (err as { code: unknown }).code === 'string' ? `${(err as { code: string }).code}: ` : ''
    let msg = err instanceof Error ? err.message : 'error'
    for (const s of secrets) if (s && s.length >= 3) msg = msg.split(s).join('***')
    msg = msg.replace(/\/\/[^/\s@]+@/g, '//***@')
    return cleanTitle(`${code}${msg}`, 280)
  }

  /** Bildirim yazımında çağrılır: tercih açık ve hedef yapılandırılmışsa `pending` satır açar. Asla fırlatmaz. */
  async enqueue(n: { id: string; title: string; toPath: string; urgent: boolean }, want: { email: boolean; ntfy: boolean }): Promise<void> {
    try {
      const now = this.d.clock.nowIso()
      const link = this.link(n.toPath)
      const title = cleanTitle(n.title, 200)
      for (const t of ['email', 'ntfy'] as const) {
        if (!want[t] || !this.targets[t]) continue
        await this.d.db.run("INSERT INTO notify_delivery (id, target, kind, notification_id, title, link, urgent, state, attempts, next_attempt_at, created_at) VALUES (?, ?, 'notification', ?, ?, ?, ?, 'pending', 0, ?, ?)", [this.d.ids.next('nd'), t, n.id, title, link, n.urgent ? 1 : 0, now, now])
      }
    } catch (err) {
      this.d.logger.warn({ err: this.redact(err, []) }, 'external notify enqueue failed')
    }
  }

  private link(toPath: string): string {
    const p = toPath.startsWith('/') && !toPath.startsWith('//') ? toPath : '/'
    return `${this.d.config.origin}${p}`.slice(0, 500)
  }

  /* ---------- dağıtım ---------- */

  start(intervalMs = 30_000): void {
    if (!this.anyConfigured() || this.timer) return
    this.timer = setInterval(() => {
      this.tick().catch((e: unknown) => this.d.logger.error({ err: this.redact(e, []) }, 'external notify tick failed'))
    }, intervalMs)
    this.timer.unref()
  }

  /** Zamanlayıcıyı durdurur ve süren dağıtımın bitmesini bekler (kapanış). */
  async stop(timeoutMs = 30_000): Promise<void> {
    if (this.timer) clearInterval(this.timer)
    this.timer = undefined
    if (!this.running) return
    let limit: NodeJS.Timeout | undefined
    await Promise.race([this.running, new Promise<void>((resolve) => (limit = setTimeout(resolve, timeoutMs)))])
    clearTimeout(limit)
  }

  /** Vadesi gelen teslimleri gönderir (e-posta özet, ntfy tek tek). Aynı anda tek çalışır. */
  async tick(): Promise<void> {
    if (this.running || !this.anyConfigured()) return
    // eslint-disable-next-line tabtab/promise-handled -- süren tur saklanır: hemen altta beklenir, kapanış da bekler
    this.running = runInContext({ kind: 'system', name: 'external' }, () => this.dispatch())
    await this.running
  }

  private async dispatch(): Promise<void> {
    try {
      if (this.targets.email) await this.flushEmail(this.targets.email)
      if (this.targets.ntfy) await this.flushNtfy(this.targets.ntfy)
    } catch (err) {
      this.d.logger.error({ err: this.redact(err, []) }, 'external notify tick failed')
    } finally {
      this.running = null
    }
  }

  private async due(target: ExternalTarget, limit: number): Promise<DeliveryRaw[]> {
    return (await this.d.db.all("SELECT * FROM notify_delivery WHERE state = 'pending' AND kind = 'notification' AND target = ? AND next_attempt_at <= ? ORDER BY created_at, id LIMIT ?", [target, this.d.clock.nowIso(), limit])) as DeliveryRaw[]
  }

  /** Deneme sayısı yazma işleminde okunur; satır artık `pending` değilse null. */
  private async pendingAttempts(id: string): Promise<number | null> {
    return ((await this.d.db.get("SELECT attempts FROM notify_delivery WHERE id = ? AND state = 'pending'", [id])) as { attempts: number } | undefined)?.attempts ?? null
  }

  private async markSent(ids: string[], batchId: string): Promise<void> {
    const now = this.d.clock.nowIso()
    await this.d.db.tx(async () => {
      for (const id of ids) {
        if ((await this.pendingAttempts(id)) === null) continue
        await this.d.db.run("UPDATE notify_delivery SET state = 'sent', attempts = attempts + 1, sent_at = ?, batch_id = ?, last_error = NULL WHERE id = ?", [now, batchId, id])
      }
    })
  }

  private async markFailed(rows: DeliveryRaw[], error: string): Promise<void> {
    const now = Date.parse(this.d.clock.nowIso())
    await this.d.db.tx(async () => {
      for (const r of rows) {
        const before = await this.pendingAttempts(r.id)
        if (before === null) continue
        const attempts = before + 1
        const final = attempts >= MAX_ATTEMPTS
        const next = new Date(now + (BACKOFF_MS[attempts - 1] ?? BACKOFF_MS[BACKOFF_MS.length - 1]!)).toISOString()
        await this.d.db.run('UPDATE notify_delivery SET state = ?, attempts = ?, next_attempt_at = ?, last_error = ? WHERE id = ?', [final ? 'failed' : 'pending', attempts, next, error, r.id])
      }
    })
  }

  private async flushEmail(t: EmailTarget): Promise<void> {
    assertOutsideTx('flushEmail')
    const rows = await this.due('email', DIGEST_MAX_ITEMS)
    if (rows.length === 0) return
    // En fazla 10 dakikada bir e-posta: son başarılı özetten beri pencere dolmadıysa bekler (satırlar birikir).
    const last = ((await this.d.db.get("SELECT MAX(sent_at) AS s FROM notify_delivery WHERE target = 'email' AND kind = 'notification' AND state = 'sent'")) as { s: string | null }).s
    if (last !== null && Date.parse(this.d.clock.nowIso()) - Date.parse(last) < DIGEST_WINDOW_MS) return
    let pass: string | undefined
    try {
      pass = t.inlinePass ?? this.secret(t.passFile)
      const urgent = rows.some((r) => r.urgent === 1)
      const subject = cleanTitle(`${urgent ? '[Acil] ' : ''}TabTab: ${rows.length} yeni bildirim`, 120)
      const text = `${rows.map((r) => `- ${r.title}\n  ${r.link}`).join('\n')}\n`
      const { passFile: _pf, inlinePass: _ip, ...base } = t
      void _pf
      void _ip
      await this.transport.sendMail({ ...base, ...(pass ? { pass } : {}) }, { from: t.from, to: t.to, subject, text })
      await this.markSent(rows.map((r) => r.id), this.d.ids.next('nb'))
      this.d.logger.info({ target: 'email', count: rows.length }, 'external notify sent')
    } catch (err) {
      const e = this.redact(err, [pass, t.inlinePass])
      await this.markFailed(rows, e)
      this.d.logger.warn({ target: 'email', count: rows.length, error: e }, 'external notify failed')
    }
  }

  private async flushNtfy(t: NtfyTarget): Promise<void> {
    assertOutsideTx('flushNtfy')
    const rows = await this.due('ntfy', NTFY_BATCH)
    for (const r of rows) {
      let token: string | undefined
      try {
        token = this.secret(t.tokenFile)
        await this.transport.sendNtfy({ url: t.url, topic: t.topic, ...(token ? { token } : {}) }, { title: 'TabTab', message: r.title, click: r.link, priority: r.urgent === 1 ? 4 : 3 })
        await this.markSent([r.id], r.id)
      } catch (err) {
        const e = this.redact(err, [token])
        await this.markFailed([r], e)
        this.d.logger.warn({ target: 'ntfy', error: e }, 'external notify failed')
      }
    }
  }

  /* ---------- CEO: durum ve test ---------- */

  async status(): Promise<{ email: { configured: boolean; to: string[] }; ntfy: { configured: boolean }; deliveries: DeliveryView[] }> {
    const rows = (await this.d.db.all('SELECT * FROM notify_delivery ORDER BY created_at DESC, id DESC LIMIT 30')) as DeliveryRaw[]
    return {
      email: { configured: this.targets.email !== null, to: (this.targets.email?.to ?? []).map(maskAddr) },
      ntfy: { configured: this.targets.ntfy !== null },
      deliveries: rows.map((r) => ({ id: r.id, target: r.target, kind: r.kind, title: r.title, state: r.state, attempts: r.attempts, lastError: r.last_error, createdAt: r.created_at, sentAt: r.sent_at })),
    }
  }

  /** Son test satırından beri geçen süreye göre kalan bekleme (sn); sınır yoksa 0. */
  async testRetryAfter(): Promise<number> {
    const r = (await this.d.db.get("SELECT MAX(created_at) AS c FROM notify_delivery WHERE kind = 'test'")) as { c: string | null }
    if (r.c === null) return 0
    const left = TEST_WINDOW_MS - (Date.parse(this.d.clock.nowIso()) - Date.parse(r.c))
    return left > 0 ? Math.ceil(left / 1000) : 0
  }

  /** Yapılandırılmış her hedef için test satırı açar. Hız sınırı denetimiyle aynı işlemde çağrılır. */
  async openTest(): Promise<TestIds> {
    const now = this.d.clock.nowIso()
    const link = this.link('/')
    const ids: TestIds = {}
    for (const t of ['email', 'ntfy'] as const) {
      if (!this.targets[t]) continue
      const id = this.d.ids.next('nd')
      ids[t] = id
      await this.d.db.run("INSERT INTO notify_delivery (id, target, kind, title, link, urgent, state, attempts, next_attempt_at, created_at) VALUES (?, ?, 'test', ?, ?, 0, 'pending', 0, ?, ?)", [id, t, TEST_TITLE, link, now, now])
    }
    return ids
  }

  /** `openTest` satırları COMMIT olduktan sonra gönderir (tercihlerden ve sessiz saatten bağımsız). Tekrar denenmez. */
  async runTest(ids: TestIds): Promise<Array<{ target: ExternalTarget; ok: boolean; error: string | null }>> {
    assertOutsideTx('runTest')
    const title = TEST_TITLE
    const link = this.link('/')
    const out: Array<{ target: ExternalTarget; ok: boolean; error: string | null }> = []
    const done = async (t: ExternalTarget, ok: boolean, error: string | null): Promise<void> => {
      await this.d.db.tx(() => this.d.db.run("UPDATE notify_delivery SET state = ?, attempts = 1, sent_at = ?, last_error = ? WHERE id = ? AND state = 'pending'", [ok ? 'sent' : 'failed', ok ? this.d.clock.nowIso() : null, error, ids[t]!]), { cls: 'guvenlik' })
      out.push({ target: t, ok, error })
    }
    const em = this.targets.email
    if (em) {
      let pass: string | undefined
      try {
        pass = em.inlinePass ?? this.secret(em.passFile)
        const { passFile: _pf, inlinePass: _ip, ...base } = em
        void _pf
        void _ip
        await this.transport.sendMail({ ...base, ...(pass ? { pass } : {}) }, { from: em.from, to: em.to, subject: title, text: `- ${title}\n  ${link}\n` })
        await done('email', true, null)
      } catch (err) {
        await done('email', false, this.redact(err, [pass, em.inlinePass]))
      }
    }
    const nt = this.targets.ntfy
    if (nt) {
      let token: string | undefined
      try {
        token = this.secret(nt.tokenFile)
        await this.transport.sendNtfy({ url: nt.url, topic: nt.topic, ...(token ? { token } : {}) }, { title: 'TabTab', message: title, click: link, priority: 3 })
        await done('ntfy', true, null)
      } catch (err) {
        await done('ntfy', false, this.redact(err, [token]))
      }
    }
    return out
  }
}
