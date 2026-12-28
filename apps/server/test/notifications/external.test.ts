import { afterEach, describe, expect, it } from 'vitest'
import { DEFAULT_NOTIFY_PREFS, decideDelivery } from '@tabtab/domain'
import type { NotifyPrefsValue } from '@tabtab/domain'
import { resolveTargets, type ExternalTransport } from '../../src/notifications/external.js'
import { body, idemKey, recEnv, type Json, type RecEnv } from '../records/env.js'

// WP-13 ek: dış bildirim (e-posta özeti, ntfy). Tüm testler SAHTE aktarımla çalışır; gerçek SMTP/ntfy'ye asla gidilmez.
let w: RecEnv
afterEach(async () => w?.close())

const SECRET = 'S3cr3t-Pass-Word-42'
const TOKEN = 'tk_ntfy_secret_token_99'
const SMTP = { TABTAB_SMTP_HOST: 'smtp.example.com', TABTAB_SMTP_PORT: '587', TABTAB_SMTP_USER: 'bot', TABTAB_SMTP_PASS_FILE: '/secret/smtp-pass', TABTAB_MAIL_FROM: 'tabtab@example.com', TABTAB_MAIL_TO: 'ceo@example.com' }
const NTFY = { TABTAB_NTFY_URL: 'https://ntfy.example.com', TABTAB_NTFY_TOPIC: 'tabtab-test', TABTAB_NTFY_TOKEN_FILE: '/secret/ntfy-token' }
const readSecret = (p: string): string => (p.includes('ntfy') ? TOKEN : SECRET)

interface Fake extends ExternalTransport {
  mails: Array<{ pass?: string; to: string[]; subject: string; text: string; requireTLS: boolean }>
  pushes: Array<{ token?: string; title: string; message: string; click: string; priority: number; topic: string }>
  fail: boolean
  calls: number
}
function fake(): Fake {
  const f: Fake = {
    mails: [],
    pushes: [],
    fail: false,
    calls: 0,
    async sendMail(t, m) {
      f.calls++
      // Hata mesajı parolayı İÇERİR: günlük ve teslim kaydının bunu temizlediği denetlenir.
      if (f.fail) throw Object.assign(new Error(`535 auth failed for bot:${SECRET}@smtp.example.com`), { code: 'EAUTH' })
      f.mails.push({ ...(t.pass ? { pass: t.pass } : {}), to: t.to, subject: m.subject, text: m.text, requireTLS: t.requireTLS })
    },
    async sendNtfy(t, m) {
      f.calls++
      if (f.fail) throw new Error(`ntfy 401 token ${TOKEN}`)
      f.pushes.push({ ...(t.token ? { token: t.token } : {}), topic: t.topic, ...m })
    },
  }
  return f
}

const idem = () => ({ 'idempotency-key': idemKey() })
const prefs = (over: Partial<NotifyPrefsValue> = {}): NotifyPrefsValue => ({ ...DEFAULT_NOTIFY_PREFS, ...over })
const ON = { email: true, ntfy: true }
const external = (): NotifyPrefsValue['external'] => ({ ...DEFAULT_NOTIFY_PREFS.external, soru: ON, onay: ON })
const put = (p: NotifyPrefsValue) => w.ceo('PUT', '/notification-prefs', { body: p })
const ALL_DAY = { enabled: true, start: '00:00', end: '23:59', timezone: 'UTC' }
const ask = (a: Awaited<ReturnType<RecEnv['agent']>>, projectId: string, title = 'Hangisi?', text = 'gizli-ayrıntı-metni') =>
  a.req('POST', '/questions', { body: { projectId, title, body: text, options: [{ label: 'A', pros: 'a', cons: 'b' }, { label: 'B', pros: 'c', cons: 'd' }] }, headers: idem() })
const deliveries = (where = '1=1'): Json[] => w.env.db.prepare(`SELECT target, kind, state, attempts, title, link, last_error, urgent FROM notify_delivery WHERE ${where} ORDER BY created_at, id`).all() as Json[]
const tick = () => w.env.services.external.tick()
const advance = (ms: number): void => w.env.clock.set(new Date(w.env.clock.now().getTime() + ms).toISOString())

async function setup(cfg: Record<string, string>, t: Fake) {
  w = await recEnv(cfg, { externalTransport: t, externalReadSecret: readSecret })
  const p = await w.project('SR')
  const a = await w.agent('analyst', ['read', 'write:questions', 'write:issues', 'write:approvals'])
  return { p, a }
}

describe('kapanış', () => {
  it('süren dağıtım bitmeden durdurma tamamlanmaz', async () => {
    const t = fake()
    let release = (): void => undefined
    let started = (): void => undefined
    const gate = new Promise<void>((r) => (release = r))
    const entered = new Promise<void>((r) => (started = r))
    t.sendNtfy = async () => {
      started()
      await gate
    }
    const { p, a } = await setup({ ...NTFY }, t)
    await put(prefs({ external: external() }))
    expect((await ask(a, p.id)).statusCode).toBe(201)
    // eslint-disable-next-line tabtab/promise-handled -- eşzamanlılık sınaması: bilerek başlatılır, sonra beklenir
    const running = tick()
    await entered
    let stopped = false
    const stop = async (): Promise<void> => {
      await w.env.services.external.stop()
      stopped = true
    }
    // eslint-disable-next-line tabtab/promise-handled -- eşzamanlılık sınaması: bilerek başlatılır, sonra beklenir
    const stopping = stop()
    await new Promise((r) => setImmediate(r))
    expect(stopped).toBe(false)
    release()
    await Promise.all([running, stopping])
    expect(deliveries('kind = \'notification\'')).toMatchObject([{ state: 'sent' }])
  })
})

describe('yapılandırılmamış: özellik kapalı', () => {
  it('durum configured=false; test 409; tercih açık olsa da teslim satırı açılmaz; hiçbir aktarım çağrılmaz', async () => {
    const t = fake()
    const { p, a } = await setup({}, t)
    const s = body<Json>(await w.ceo('GET', '/notification-external'))
    expect(s).toMatchObject({ email: { configured: false, to: [] }, ntfy: { configured: false }, deliveries: [] })
    expect((await put(prefs({ external: external() }))).statusCode).toBe(200)
    expect((await ask(a, p.id)).statusCode).toBe(201)
    expect(deliveries()).toEqual([])
    await tick()
    expect(t.calls).toBe(0)
    expect((await w.ceo('POST', '/notification-external/test')).statusCode).toBe(409)
    expect((await a.req('GET', '/notification-external')).statusCode).toBe(403)
  })

  it('güvensiz ayar hedefi kapatır: düz SMTP zorunlu STARTTLS ister (localhost hariç), ntfy düz http yalnız localhost', () => {
    const base = { mailTo: ['ceo@example.com'], mailFrom: 'tabtab@example.com' }
    expect(resolveTargets({ ...base, smtpHost: 'smtp.example.com', smtpPort: 587 }).email).toMatchObject({ requireTLS: true, secure: false })
    expect(resolveTargets({ ...base, smtpHost: 'smtp.example.com', smtpPort: 465 }).email).toMatchObject({ secure: true })
    expect(resolveTargets({ ...base, smtpUrl: 'smtps://u:p@mail.example.com' }).email).toMatchObject({ secure: true, port: 465, user: 'u' })
    expect(resolveTargets({ ...base, smtpUrl: 'smtp://localhost:1025' }).email).toMatchObject({ requireTLS: false })
    expect(resolveTargets({ ...base, smtpHost: 'smtp.example.com', mailTo: [] }).email).toBeNull()
    expect(resolveTargets({ ...base, smtpHost: 'smtp.example.com', mailTo: ['kötü'] }).email).toBeNull()
    expect(resolveTargets({ mailTo: [], ntfyUrl: 'http://ntfy.example.com', ntfyTopic: 'x' }).ntfy).toBeNull()
    expect(resolveTargets({ mailTo: [], ntfyUrl: 'http://localhost:8080', ntfyTopic: 'x' }).ntfy).toMatchObject({ topic: 'x' })
    expect(resolveTargets({ mailTo: [], ntfyUrl: 'https://ntfy.example.com/', ntfyTopic: 'x' }).ntfy).toMatchObject({ url: 'https://ntfy.example.com' })
  })

  it('saf kural: dış kanallar susturma ve sessiz saatle kapanır; acil onay aşar', () => {
    const p = prefs({ external: external(), quiet: ALL_DAY, mutedProjects: ['01HZZZZZZZZZZZZZZZZZZZZZZ1'] })
    const at = new Date('2026-11-18T12:00:00Z')
    expect(decideDelivery(p, { channel: 'soru', projectId: null, urgentApproval: false, at })).toMatchObject({ email: false, ntfy: false })
    expect(decideDelivery(p, { channel: 'onay', projectId: null, urgentApproval: true, at })).toMatchObject({ email: true, ntfy: true })
    expect(decideDelivery(prefs({ external: external() }), { channel: 'bildirim', projectId: null, urgentApproval: false, at })).toMatchObject({ email: false, ntfy: false })
  })
})

describe('e-posta özeti ve ntfy', () => {
  it('kanal tercihi açıkken satır açılır; özet tek e-posta: yalnız başlık + bağlantı, gövde/ajan metni yok; 10 dk pencere', async () => {
    const t = fake()
    const { p, a } = await setup({ ...SMTP }, t)
    await put(prefs({ external: external() }))
    await ask(a, p.id, 'Birinci soru')
    await ask(a, p.id, 'İkinci soru')
    expect(deliveries()).toHaveLength(2) // yalnız e-posta yapılandırılı
    await tick()
    expect(t.mails).toHaveLength(1)
    const m = t.mails[0]!
    expect(m.subject).toContain('2 yeni bildirim')
    expect(m.text).toContain('Birinci soru')
    expect(m.text).toContain('İkinci soru')
    expect(m.text).toMatch(/https:\/\/tabtab\.home\.arpa\//)
    expect(m.text).not.toContain('gizli-ayrıntı-metni')
    expect(m.requireTLS).toBe(true)
    expect(m.pass).toBe(SECRET) // aktarıma gider...
    expect(deliveries().map((d) => d.state)).toEqual(['sent', 'sent'])
    // ...ama günlükte/veritabanında yok.
    await ask(a, p.id, 'Üçüncü soru')
    await tick()
    expect(t.mails).toHaveLength(1) // 10 dk dolmadı: birikir
    advance(9 * 60_000)
    await tick()
    expect(t.mails).toHaveLength(1)
    advance(61_000)
    await tick()
    expect(t.mails).toHaveLength(2)
    expect(t.mails[1]!.text).toContain('Üçüncü soru')
    expect(JSON.stringify(w.env.logs.lines)).not.toContain(SECRET)
    expect(JSON.stringify(deliveries())).not.toContain(SECRET)
  })

  it('kanal tercihi kapalıysa (varsayılan) satır açılmaz; diğer kanal (sohbet) etkilenmez', async () => {
    const t = fake()
    const { p, a } = await setup({ ...SMTP, ...NTFY }, t)
    await ask(a, p.id)
    expect(deliveries()).toEqual([])
    await put(prefs({ external: { ...DEFAULT_NOTIFY_PREFS.external, soru: { email: false, ntfy: true } } }))
    await ask(a, p.id)
    expect(deliveries().map((d) => d.target)).toEqual(['ntfy'])
  })

  it('ntfy tek tek gider: başlık + tıklama bağlantısı, acil öncelik; belirteç yalnız aktarıma gider', async () => {
    const t = fake()
    const { p, a } = await setup({ ...NTFY }, t)
    await put(prefs({ external: external() }))
    await ask(a, p.id, 'Ntfy sorusu')
    expect((await a.req('POST', '/approvals', { body: { projectId: p.id, type: 'deploy', action: 'x', impact: 'y', reversible: false, evidence: [] }, headers: idem() })).statusCode).toBe(201)
    await tick()
    expect(t.pushes).toHaveLength(2)
    expect(t.pushes[0]).toMatchObject({ message: 'Yeni soru: Ntfy sorusu', topic: 'tabtab-test', token: TOKEN, priority: 3 })
    expect(t.pushes[1]).toMatchObject({ priority: 4 })
    expect(t.pushes[0]!.click).toMatch(/^https:\/\/tabtab\.home\.arpa\//)
    expect(JSON.stringify(w.env.logs.lines)).not.toContain(TOKEN)
    expect(JSON.stringify(deliveries())).not.toContain(TOKEN)
  })

  it('sessiz saatte dış bildirim yok; acil onay sessiz saati aşar; susturulan proje dışlanır', async () => {
    const t = fake()
    const { p, a } = await setup({ ...SMTP }, t)
    await put(prefs({ external: external(), quiet: ALL_DAY }))
    await ask(a, p.id)
    expect(deliveries()).toEqual([])
    expect((await a.req('POST', '/approvals', { body: { projectId: p.id, type: 'deploy', action: 'x', impact: 'y', reversible: false, evidence: [] }, headers: idem() })).statusCode).toBe(201)
    expect(deliveries()).toEqual([expect.objectContaining({ target: 'email', urgent: 1 })])
    await put(prefs({ external: external(), mutedProjects: [p.id], urgentBypass: false }))
    await ask(a, p.id)
    expect(deliveries()).toHaveLength(1)
  })

  it('başlıktaki satır sonu/denetim karakteri tek satıra iner (başlık enjeksiyonu yok); başlık kısaltılır', async () => {
    const t = fake()
    const { p, a } = await setup({ ...SMTP }, t)
    await put(prefs({ external: external() }))
    await ask(a, p.id, 'Satır\r\nBcc: kötü@evil.example\tSonu')
    await tick()
    const m = t.mails[0]!
    expect(m.subject).not.toMatch(/[\r\n]/)
    expect(m.text.split('\n').filter((l) => l.startsWith('- '))).toHaveLength(1)
  })
})

describe('yeniden deneme ve günlük', () => {
  it('hata: 1 dk ve 5 dk geri çekilme, en fazla 3 deneme, sonra failed; hata metni sırdan arınır', async () => {
    const t = fake()
    t.fail = true
    const { p, a } = await setup({ ...SMTP }, t)
    await put(prefs({ external: external() }))
    await ask(a, p.id)
    await tick()
    expect(t.calls).toBe(1)
    expect(deliveries()[0]).toMatchObject({ state: 'pending', attempts: 1 })
    advance(30_000)
    await tick()
    expect(t.calls).toBe(1) // geri çekilme dolmadı
    advance(31_000)
    await tick()
    expect(t.calls).toBe(2)
    expect(deliveries()[0]).toMatchObject({ state: 'pending', attempts: 2 })
    advance(4 * 60_000)
    await tick()
    expect(t.calls).toBe(2)
    advance(61_000)
    await tick()
    expect(t.calls).toBe(3)
    expect(deliveries()[0]).toMatchObject({ state: 'failed', attempts: 3 })
    advance(60 * 60_000)
    await tick()
    expect(t.calls).toBe(3)
    const err = String(deliveries()[0]!.last_error)
    expect(err).toContain('EAUTH')
    expect(err).not.toContain(SECRET)
    expect(JSON.stringify(w.env.logs.lines)).not.toContain(SECRET)
    const st = body<Json>(await w.ceo('GET', '/notification-external'))
    expect(st.email).toMatchObject({ configured: true, to: ['c***@example.com'] })
    expect(st.deliveries[0]).toMatchObject({ state: 'failed', attempts: 3 })
    expect(JSON.stringify(st)).not.toContain(SECRET)
  })

  it('"Test gönder": yalnız CEO, denetlenir, dakikada bir (429 + Retry-After), ajan 403', async () => {
    const t = fake()
    const { a } = await setup({ ...SMTP, ...NTFY }, t)
    const r = await w.ceo('POST', '/notification-external/test')
    expect(r.statusCode, r.body).toBe(200)
    expect(r.headers['x-audit-id']).toBeTruthy()
    expect(body<Json>(r).results).toEqual([{ target: 'email', ok: true, error: null }, { target: 'ntfy', ok: true, error: null }])
    expect(t.mails).toHaveLength(1)
    expect(t.pushes).toHaveLength(1)
    expect(t.mails[0]!.text).not.toContain('gizli')
    const again = await w.ceo('POST', '/notification-external/test')
    expect(again.statusCode).toBe(429)
    expect(again.headers['retry-after']).toBeTruthy()
    expect(t.mails).toHaveLength(1)
    advance(61_000)
    expect((await w.ceo('POST', '/notification-external/test')).statusCode).toBe(200)
    expect(deliveries("kind = 'test'")).toHaveLength(4)
    expect(w.count('audit_event', "action = 'testExternalNotify'")).toBe(2)
    expect((await a.req('POST', '/notification-external/test', { headers: idem() })).statusCode).toBe(403)
  })

  it('test gönder hatası kullanıcıya sırsız döner ve 200 ile raporlanır', async () => {
    const t = fake()
    t.fail = true
    await setup({ ...SMTP }, t)
    const r = await w.ceo('POST', '/notification-external/test')
    expect(r.statusCode, r.body).toBe(200)
    const res = body<Json>(r).results[0]
    expect(res).toMatchObject({ target: 'email', ok: false })
    expect(JSON.stringify(res)).not.toContain(SECRET)
    expect(JSON.stringify(w.env.logs.lines)).not.toContain(SECRET)
  })
})
