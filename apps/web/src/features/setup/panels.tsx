import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { Check, Copy, KeyRound, TriangleAlert, X } from 'lucide-react'
import { useActions, useAgentAccounts, useSession } from '../../data'
import { repo } from '../../repo'
import { Button, Card, Input, Lozenge, Toggle, pushFlag } from '../../ui'
import { BrowserNotifyPrefs } from '../dashboard/BrowserNotifyPrefs'
import { ProjectFormModal } from '../dashboard/ProjectFormModal'
import { TokenModal } from '../dashboard/AgentsTab'
import { AGENT_ID, copyText } from '../dashboard/agentsLib'
import { connectSteps } from '../dashboard/connectLib'
import { PhoneCa } from './PhoneCa'
import type { SetupApi, SetupBackupT, SetupBackupTestT, SetupEnvironmentT, SetupStatusT, SetupStepT } from './setupApi'
import { BACKUP_CODE_TEXT, CHECK_HINT, CHECK_LABEL, GUIDE, GUIDE_DATA_IMPORT, IMPORT_SOURCES, STEPS } from './setupText'

/** Sihirbazın adım paneline verdiği bağlam. */
export interface Ctx {
  api: SetupApi
  status: SetupStatusT
  step: SetupStepT
  authed: boolean
  busy: boolean
  error: string
  /** Sunucuda yeniden doğrula, tamamla ve sonraki adıma geç. */
  complete(): Promise<void>
  skip(): Promise<void>
  /** Durumu yeniden oku. */
  reload(): Promise<void>
  saveData(data: Record<string, string | number | boolean>): Promise<boolean>
  back(): void
  hasPrev: boolean
}

/* ---------- ortak çerçeve ---------- */

export function StepFrame({ ctx, canContinue, continueLabel = 'Devam', note, children }: { ctx: Ctx; canContinue: boolean; continueLabel?: string; note?: ReactNode; children: ReactNode }) {
  const info = STEPS[ctx.step.id]
  const done = ctx.step.status !== 'pending'
  return (
    <Card aria-labelledby="sw-h" className="sw-frame">
      <div className="sw-frame-head">
        <h2 id="sw-h" className="sw-title" tabIndex={-1}>{info.title}</h2>
        {ctx.step.required ? <Lozenge tone="prog">Gerekli</Lozenge> : <Lozenge>İsteğe bağlı</Lozenge>}
        {ctx.step.status === 'done' && <Lozenge tone="done">Tamamlandı</Lozenge>}
        {ctx.step.status === 'skipped' && <Lozenge tone="warn">Atlandı</Lozenge>}
      </div>
      <p className="sw-what">{info.what}</p>
      <details className="sw-why">
        <summary>Neden gerekli?</summary>
        <p>{info.why}</p>
      </details>
      <div className="sw-body">{children}</div>
      {ctx.error && <p className="auth-error" role="alert">{ctx.error}</p>}
      {note && <div className="sw-note">{note}</div>}
      <div className="sw-actions">
        {ctx.hasPrev && <Button variant="subtle" onClick={ctx.back}>Geri</Button>}
        <span className="sw-spacer" />
        {ctx.step.skippable && !done && <Button variant="subtle" disabled={ctx.busy} onClick={() => void ctx.skip()}>{ctx.step.required ? 'İçe aktaracağım, atla' : 'Şimdilik atla'}</Button>}
        <Button variant="primary" loading={ctx.busy} disabled={!canContinue} onClick={() => void ctx.complete()}>{done ? 'Sonraki adım' : continueLabel}</Button>
      </div>
    </Card>
  )
}

function Row({ ok, warn, label, hint, children }: { ok: boolean; warn?: boolean; label: string; hint?: ReactNode; children?: ReactNode }) {
  const Icon = ok ? Check : warn ? TriangleAlert : X
  return (
    <li className="sw-row">
      <span className={`sw-ic ${ok ? 'ok' : warn ? 'warn' : 'err'}`} aria-hidden="true"><Icon size={14} strokeWidth={2} /></span>
      <div className="sw-row-t">
        <b>{label}</b> <span className="sr-only">{ok ? 'geçti' : warn ? 'uyarı' : 'başarısız'}</span>
        {hint && <div className="sw-hint">{hint}</div>}
        {children}
      </div>
    </li>
  )
}

function CopyBlock({ text, label }: { text: string; label: string }) {
  const [done, setDone] = useState(false)
  return (
    <div className="sw-code">
      <pre aria-label={label}>{text}</pre>
      <Button size="sm" aria-label={`${label}: kopyala`} onClick={async () => { const ok = await copyText(text); setDone(ok); pushFlag({ channel: ok ? 'basari' : 'hata', title: ok ? 'Kopyalandı' : 'Kopyalanamadı', description: ok ? undefined : 'Metni elle seçip kopyalayın.' }) }}>
        <Copy size={14} strokeWidth={1.75} aria-hidden="true" /> {done ? 'Kopyalandı' : 'Kopyala'}
      </Button>
    </div>
  )
}

/* ---------- 1. ortam ---------- */

export function EnvPanel({ ctx }: { ctx: Ctx }) {
  const [env, setEnv] = useState<SetupEnvironmentT | null>(null)
  const [err, setErr] = useState('')
  const [loading, setLoading] = useState(true)
  const run = useCallback(async () => {
    setLoading(true)
    const r = await ctx.api.environment()
    setLoading(false)
    if (r.ok) {
      setEnv(r.data)
      setErr('')
    } else setErr(r.reason)
  }, [ctx.api])
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { void run() }, [run])
  const fails = env?.checks.filter((c) => c.status === 'fail').length ?? 0
  const warns = env?.checks.filter((c) => c.status === 'warn').length ?? 0
  return (
    <StepFrame ctx={ctx} canContinue={env?.ok === true} continueLabel="Kontroller tamam, devam">
      {err && <p className="auth-error" role="alert">{err}</p>}
      {loading && !env && <p role="status" className="subtle">Denetleniyor…</p>}
      {env && (
        <>
          <p role="status" className="sw-sum">
            {fails === 0 ? <Lozenge tone="done">Hata yok</Lozenge> : <Lozenge tone="err">{fails} hata</Lozenge>} {warns > 0 && <Lozenge tone="warn">{warns} uyarı</Lozenge>}
            {' '}<span className="subtle">Adres: <code>{env.origin}</code> · rp.id: <code>{env.rpId}</code></span>
          </p>
          <ul className="sw-list" aria-label="Ortam kontrolleri">
            {env.checks.map((c) => {
              const h = CHECK_HINT[c.code]
              return (
                <Row key={c.id} ok={c.status === 'ok'} warn={c.status === 'warn'} label={CHECK_LABEL[c.id] ?? c.id} hint={h ? <>{h.hint} <span className="subtle">Rehber: <Link to={h.anchor}>Yardım</Link></span></> : undefined} />
              )
            })}
          </ul>
        </>
      )}
      <div><Button size="sm" loading={loading} onClick={() => void run()}>Yeniden kontrol et</Button></div>
    </StepFrame>
  )
}

/* ---------- 1. süper admin ---------- */

const USERNAME_RE = /^[a-z0-9._-]{3,40}$/

export function AdminPanel({ ctx, create }: { ctx: Ctx; create?: (i: { username: string; password: string; setupCode?: string }) => Promise<{ ok: true } | { ok: false; reason: string }> }) {
  const { refresh } = useSession()
  const [username, setUsername] = useState('')
  const [pw, setPw] = useState('')
  const [pw2, setPw2] = useState('')
  const [code, setCode] = useState('')
  const [needCode, setNeedCode] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const exists = ctx.status.phase === 'ready'
  const doCreate = create ?? ((i: { username: string; password: string; setupCode?: string }) => repo.auth.setupAdmin(i))

  // Loopback dışından gelirken sunucu günlüğündeki kurulum kodu istenir (LAN'dan ele geçirmeyi önler).
  useEffect(() => {
    if (exists) return
    let live = true
    void repo.auth.status().then((r) => {
      if (live && r.ok) setNeedCode(r.data.setupCodeRequired)
    })
    return () => {
      live = false
    }
  }, [exists])

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    const u = username.trim().toLowerCase()
    if (!USERNAME_RE.test(u)) return setErr('Kullanıcı adı 3-40 karakter olmalı (harf, rakam, nokta, tire, alt çizgi).')
    if (pw.length < 12) return setErr('Parola en az 12 karakter olmalı.')
    if (pw !== pw2) return setErr('Parolalar aynı değil.')
    if (needCode && code.trim().length < 8) return setErr('Sunucu günlüğündeki kurulum kodunu girin.')
    setBusy(true)
    setErr('')
    const r = await doCreate({ username: u, password: pw, ...(needCode ? { setupCode: code.trim() } : {}) })
    setBusy(false)
    if (!r.ok) return setErr(r.reason)
    setPw('')
    setPw2('')
    setCode('')
    refresh()
    await ctx.reload()
  }

  return (
    <StepFrame ctx={ctx} canContinue={exists && ctx.authed} continueLabel="Devam">
      {!exists ? (
        <form className="auth-form" onSubmit={(e) => void submit(e)} autoComplete="off">
          <Input label="Kullanıcı adı" help="3-40 karakter: harf, rakam, nokta, tire, alt çizgi." value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" spellCheck={false} required />
          <Input label="Parola" type="password" help="En az 12 karakter. Parola yöneticisi kullanmanızı öneririz." value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="new-password" required />
          <Input label="Parola (tekrar)" type="password" value={pw2} onChange={(e) => setPw2(e.target.value)} autoComplete="new-password" required />
          {needCode ? (
            <>
              <p className="subtle u-margin-0">Bu istek sunucu makinesinden gelmiyor. Sunucu günlüğünün başında basılan kurulum kodunu girin:</p>
              <CopyBlock label="Kurulum kodunu bulma komutu" text="./stack tabtab logs tabtab | grep 'kurulum kodu'" />
              <Input label="Kurulum kodu" value={code} onChange={(e) => setCode(e.target.value)} autoComplete="off" spellCheck={false} required />
            </>
          ) : null}
          {err && <p className="auth-error" role="alert">{err}</p>}
          <div><Button variant="primary" type="submit" loading={busy}><KeyRound size={14} strokeWidth={1.75} aria-hidden="true" /> Süper admin oluştur</Button></div>
        </form>
      ) : (
        <>
          <p className="sw-ok" role="status"><Check size={14} aria-hidden="true" /> Süper admin oluşturuldu{ctx.authed ? ' ve oturum açıldı' : ''}. Giriş, imza ve onaylar bu hesapla yapılır.</p>
          <p className="subtle small">İsterseniz Passkey'i ek giriş yöntemi olarak sonradan ekleyebilirsiniz: <Link to="/ayarlar?t=guvenlik">Ayarlar &gt; Güvenlik</Link>. Parolanızı unutursanız sunucuda <code>./stack tabtab reset-password</code> çalıştırın.</p>
          <details className="sw-ca-box">
            <summary>Telefonu hazırlayın: yerel CA kurulumu (QR)</summary>
            <PhoneCa />
          </details>
        </>
      )}
    </StepFrame>
  )
}

/* ---------- 3. yedekleme ---------- */

export function BackupPanel({ ctx }: { ctx: Ctx }) {
  const [b, setB] = useState<SetupBackupT | null>(null)
  const [err, setErr] = useState('')
  const [test, setTest] = useState<SetupBackupTestT | null>(null)
  const [testing, setTesting] = useState(false)
  const load = useCallback(async () => {
    const r = await ctx.api.backup()
    if (r.ok) setB(r.data)
    else setErr(r.reason)
  }, [ctx.api])
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { void load() }, [load])
  const run = async () => {
    setTesting(true)
    setTest(null)
    const r = await ctx.api.testBackup()
    setTesting(false)
    if (r.ok) setTest(r.data)
    else setErr(r.reason)
    await load()
  }
  return (
    <StepFrame ctx={ctx} canContinue={b?.ok === true}>
      {err && <p className="auth-error" role="alert">{err}</p>}
      {b && (
        <ul className="sw-list" aria-label="Yedekleme denetimi">
          <Row ok={b.dirConfigured && b.dirWritable} label="Yedek dizini yazılabilir" hint={!b.dirConfigured ? <>TABTAB_BACKUP_DIR tanımlı değil. Üretimde /backups hacmi bağlanır. <span className="subtle">Rehber: <Link to={`${GUIDE}#yedek`}>Yardım</Link></span></> : !b.dirWritable ? 'Dizine yazılamıyor; hacim ve izinleri kontrol edin.' : undefined} />
          <Row ok={b.recipientPresent} label="age alıcı (açık) anahtarı var" hint={!b.recipientPresent ? <>Alıcı dosyası yok ya da boş: <code>age-keygen</code> çıktısındaki <code>age1…</code> açık anahtarını <code>deploy/backup.pub</code> dosyasına yazın. Gizli anahtarı sunucuya koymayın.</> : undefined} />
          <Row ok={b.ageAvailable} label="age çalışıyor" hint={!b.ageAvailable ? 'age ikilisi bulunamadı ya da çalışmıyor (üretim imajında hazırdır).' : undefined} />
          <Row ok={b.jobsEnabled} warn label="Günlük yedek işi açık" hint={!b.jobsEnabled ? 'TABTAB_JOBS kapalı: zamanlanmış yedek çalışmaz (yalnız geliştirmede normal).' : undefined} />
          <Row ok={b.backupCount > 0} warn label="Daha önce alınmış yedek" hint={b.backupCount > 0 ? `${b.backupCount} yedek, sonuncusu ${b.lastBackup}` : 'Henüz yok; ilk günlük yedek zamanlanmış saatte alınır. Şimdi bir test yedeği alabilirsiniz.'} />
        </ul>
      )}
      <div>
        <Button loading={testing} disabled={!ctx.authed} onClick={() => void run()}>Şimdi test yedeği al</Button>
        <span className="subtle small"> Geçici dizine alınır, sonuç bildirilir, dosya silinir; gerçek yedeklerinize dokunmaz.</span>
      </div>
      {test && (
        <p role="status" className={test.ok ? 'sw-ok' : 'auth-error'}>
          {BACKUP_CODE_TEXT[test.code] ?? BACKUP_CODE_TEXT.failed} {test.ok && <span className="subtle">({Math.round(test.bytes / 1024)} KB, {test.ms} ms)</span>}
        </p>
      )}
    </StepFrame>
  )
}

/* ---------- 4. ilk proje ---------- */

export function ProjectPanel({ ctx }: { ctx: Ctx }) {
  const [open, setOpen] = useState(false)
  const verified = ctx.step.verified === true
  return (
    <StepFrame ctx={ctx} canContinue={verified}>
      {verified ? (
        <p className="sw-ok" role="status"><Check size={14} aria-hidden="true" /> En az bir proje var.</p>
      ) : (
        <p className="subtle u-margin-0">Ad, 2-5 büyük harflik kod ve isteğe bağlı logo girersiniz. Kod, iş anahtarlarınızın önekidir (ör. <code>SR-12</code>).</p>
      )}
      <div><Button variant={verified ? 'default' : 'primary'} onClick={() => setOpen(true)}>{verified ? 'Başka proje ekle' : 'Proje oluştur'}</Button></div>
      <ProjectFormModal open={open} onClose={() => setOpen(false)} onCreated={() => { setOpen(false); void ctx.reload() }} />
    </StepFrame>
  )
}

/* ---------- 5. ajan bağlantısı ---------- */

type Watch = 'idle' | 'waiting' | 'connected' | 'timeout' | 'error'

export function AgentPanel({ ctx }: { ctx: Ctx }) {
  const { data: agents, status: agentsStatus } = useAgentAccounts()
  const { createAgent } = useActions()
  const [id, setId] = useState('claude-code')
  const [name, setName] = useState('Claude Code')
  const [formErr, setFormErr] = useState('')
  const [makeFor, setMakeFor] = useState(false)
  const [watch, setWatch] = useState<Watch>('idle')
  const stop = useRef<(() => void) | null>(null)
  const savedAgent = typeof ctx.step.data.agentId === 'string' ? ctx.step.data.agentId : undefined
  const tokenId = typeof ctx.step.data.tokenId === 'string' ? ctx.step.data.tokenId : undefined
  const agent = agents.find((a) => a.id === savedAgent) ?? agents[0]
  const origin = typeof window === 'undefined' ? '' : window.location.origin
  const cs = connectSteps(agent?.id ?? 'claude-code')
  const add = ` claude mcp add-json tabtab '{"type":"http","url":"${origin}/mcp","headersHelper":"~/.config/tabtab/header.sh ${agent?.id ?? 'claude-code'}"}' --scope user`

  useEffect(() => () => stop.current?.(), [])

  const addAgent = async () => {
    if (!AGENT_ID.test(id)) return setFormErr('Kimlik küçük harf, rakam ve tire içermeli (2-40 karakter, harfle başlar).')
    if (!name.trim()) return setFormErr('Görünen ad gerekli.')
    setFormErr('')
    const r = await createAgent(id, name.trim())
    if (!r.ok) return setFormErr(r.reason)
    await ctx.saveData({ agentId: id })
  }
  const startWatch = () => {
    if (!tokenId) return
    stop.current?.()
    setWatch('waiting')
    stop.current = ctx.api.watchAgent(tokenId, (e) => {
      setWatch(e)
      if (e === 'connected') void ctx.reload()
    })
  }
  const verified = ctx.step.verified === true || watch === 'connected'

  return (
    <StepFrame ctx={ctx} canContinue={verified}>
      <ol className="sw-steps-list">
        <li>
          <b>Ajan hesabı.</b>{' '}
          {agent ? <>Hazır: <code>{agent.id}</code> ({agent.displayName})</> : agentsStatus === 'loading' ? 'Yükleniyor…' : (
            <form className="sw-inline-form" onSubmit={(e) => { e.preventDefault(); void addAgent() }} noValidate>
              <Input label="Ajan kimliği" value={id} onChange={(e) => setId(e.target.value)} autoComplete="off" />
              <Input label="Görünen ad" value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" />
              {formErr && <p className="qa-error" role="alert">{formErr}</p>}
              <div><Button type="submit">Ajan oluştur</Button></div>
            </form>
          )}
        </li>
        <li>
          <b>Token.</b> Kapsam, proje ve süre seçilir; oturumunuzla onaylanır. Düz token yalnız bir kez gösterilir.{' '}
          <Button size="sm" variant="primary" disabled={!agent} onClick={() => setMakeFor(true)}>Token oluştur</Button>
          {tokenId && <span className="sw-ok"> <Check size={14} aria-hidden="true" /> Token oluşturuldu.</span>}
        </li>
        <li>
          <b>Claude Code'u bağlayın.</b> Token'ı komuta yazmayın; dosyaya editörle yapıştırın (komut geçmişine ve sohbete sızmasın). Komutların başındaki boşluk bilerek var.
          <details className="sw-conn"><summary>Kopyalanabilir komutlar</summary>
            <CopyBlock label="CA'yı tanıt" text={cs.ca} />
            <CopyBlock label="Token dosyası" text={cs.tokenFile} />
            <CopyBlock label="Başlık betiği" text={cs.header} />
            <CopyBlock label="MCP sunucusunu ekle" text={add} />
            <CopyBlock label="Doğrula" text={cs.verify} />
          </details>
        </li>
        <li>
          <b>Ajan kiti.</b> Ajanın TabTab'ı doğru ve ucuz kullanması için projeye göre hazır <code>CLAUDE.md</code> ve kontrol listesi: <Link to="/ayarlar?t=baglanma">Ayarlar &gt; Bağlanma &gt; Ajan kiti</Link> (indir ve önizle).
        </li>
        <li>
          <b>Bağlantıyı test edin.</b> Ajan token'ıyla TabTab'a ilk istek gelince burada görünür (canlı, en çok 2 dakika beklenir).{' '}
          <Button size="sm" loading={watch === 'waiting'} disabled={!tokenId} onClick={startWatch}>Bağlantıyı test et</Button>
          <div role="status" className="sw-watch">
            {watch === 'waiting' && 'Bekleniyor: Claude Code\'da "claude mcp list" ya da bir TabTab aracı çalıştırın…'}
            {verified && <span className="sw-ok"><Check size={14} aria-hidden="true" /> Ajan bağlandı.</span>}
            {watch === 'timeout' && 'Zaman aşımı: istek gelmedi. Token dosyasını, CA\'yı ve "claude mcp list" çıktısını kontrol edip yeniden deneyin.'}
            {watch === 'error' && 'Canlı izleme kesildi; yeniden deneyin.'}
          </div>
        </li>
      </ol>
      {makeFor && agent && <TokenModal agent={agent} onClose={() => setMakeFor(false)} onIssued={(r) => void ctx.saveData({ agentId: agent.id, tokenId: r.tokenId })} />}
    </StepFrame>
  )
}

/* ---------- 6. bildirimler ---------- */

export function NotifyPanel({ ctx }: { ctx: Ctx }) {
  return (
    <StepFrame ctx={ctx} canContinue continueLabel="Tamam, devam">
      <BrowserNotifyPrefs />
    </StepFrame>
  )
}

/* ---------- 7. veri aktarımı ---------- */

export function ImportPanel({ ctx }: { ctx: Ctx }) {
  const data = ctx.step.data
  return (
    <StepFrame ctx={ctx} canContinue continueLabel="Aktarımları bitirdim" note={<>Komutlar host'ta, sizin kullanıcınızla çalışır; <code>./stack tabtab import-put</code> ile dökümü konteynere koymayı geçiş kılavuzu anlatır. Önce her zaman <code>--dry-run</code>: hiçbir şey yazmaz, ne yapacağını gösterir. Rehber: <Link to={GUIDE_DATA_IMPORT}>Plane ve BookStack'ten geçiş</Link></>}>
      {IMPORT_SOURCES.map((src) => {
        const present = ctx.status.importers[src.id]
        return (
          <section key={src.id} className="sw-src" aria-label={src.title}>
            <h3 className="sw-h3">{src.title} {!present && <Lozenge tone="warn">Bu sürümde yok</Lozenge>}</h3>
            {!present && <p className="subtle small u-margin-0">Aktarıcı bu kurulumda henüz yok; komutlar hazır olunca çalışır. İşaretler yine de tutulur.</p>}
            <ul className="sw-list">
              {src.cmds.map((c) => (
                <li key={c.key} className="sw-row">
                  <div className="sw-row-t">
                    <b>{c.label}</b>
                    <CopyBlock label={`${src.title} ${c.label}`} text={c.cmd} />
                  </div>
                  <Toggle label="Tamamlandı" size="sm" checked={data[c.key] === true} disabled={!present} onChange={(v) => void ctx.saveData({ [c.key]: v })} />
                </li>
              ))}
            </ul>
          </section>
        )
      })}
    </StepFrame>
  )
}

/* ---------- 8. penpot ---------- */

export function PenpotPanel({ ctx }: { ctx: Ctx }) {
  const saved = typeof ctx.step.data.penpotUrl === 'string' ? ctx.step.data.penpotUrl : ''
  const [url, setUrl] = useState(saved)
  const [err, setErr] = useState('')
  const [ok, setOk] = useState(false)
  const save = async () => {
    const v = url.trim()
    if (!/^https?:\/\/[^\s/@]+(\/\S*)?$/i.test(v)) return setErr('http:// ya da https:// ile başlayan bir adres girin.')
    setErr('')
    const done = await ctx.saveData({ penpotUrl: v })
    setOk(done)
  }
  return (
    <StepFrame ctx={ctx} canContinue={ctx.step.verified === true} note={<>Penpot kurulumu ve kullanımı için yardım sayfası: <Link to="/yardim">Yardım</Link></>}>
      <form className="sw-inline-form" onSubmit={(e) => { e.preventDefault(); void save() }} noValidate>
        <Input label="Penpot adresi" help="Örn. https://penpot.home.arpa" value={url} onChange={(e) => { setUrl(e.target.value); setOk(false) }} error={err || undefined} autoComplete="off" spellCheck={false} />
        <div><Button type="submit">Kaydet</Button>{ok && <span className="sw-ok" role="status"> <Check size={14} aria-hidden="true" /> Kaydedildi.</span>}</div>
      </form>
    </StepFrame>
  )
}

/* ---------- 9. runner ---------- */

export function RunnerPanel({ ctx }: { ctx: Ctx }) {
  const present = ctx.status.runnerPresent
  const on = ctx.step.data.runner === 'on'
  return (
    <StepFrame ctx={ctx} canContinue={present} continueLabel="Tercihi kaydet ve devam">
      <div className="sw-warn" role="note">
        <TriangleAlert size={16} aria-hidden="true" />
        <div>
          <b>Maliyet dengesi.</b> Runner açıkken ajan işleri sizin onayınız olmadan da başlayabilir ve her çalıştırma Claude kullanımı (token) harcar. Kapalıyken ajanlar yalnız siz tetikleyince çalışır; daha yavaş ama öngörülebilir maliyet.
        </div>
      </div>
      <Toggle label="Runner'ı etkinleştir" checked={on && present} disabled={!present} onChange={(v) => void ctx.saveData({ runner: v ? 'on' : 'off' })} />
      {!present && <p className="subtle small" role="status">Bu kurulumda runner bileşeni yok, bu yüzden anahtar kapalı ve devre dışıdır. Bileşen eklenince buradan açabilirsiniz; şimdilik adımı atlayın.</p>}
    </StepFrame>
  )
}

/* ---------- 10. bitti ---------- */

export function DonePanel({ ctx, onFinish }: { ctx: Ctx; onFinish: () => void }) {
  const open = ctx.status.steps.filter((s) => s.id !== 'bitti' && s.status === 'pending')
  const requiredOpen = open.filter((s) => s.required)
  return (
    <Card aria-labelledby="sw-h" className="sw-frame">
      <div className="sw-frame-head"><h2 id="sw-h" className="sw-title" tabIndex={-1}>{STEPS.bitti.title}</h2></div>
      <p className="sw-what">{STEPS.bitti.what}</p>
      <ul className="sw-list" aria-label="Kurulum özeti">
        {ctx.status.steps.filter((s) => s.id !== 'bitti').map((s) => (
          <Row key={s.id} ok={s.status === 'done'} warn={s.status !== 'done'} label={STEPS[s.id].title} hint={s.status === 'skipped' ? 'Atlandı; Ayarlar > Kurulum kartından sürdürülür.' : s.status === 'pending' ? 'Henüz yapılmadı.' : undefined} />
        ))}
      </ul>
      {requiredOpen.length > 0 && <p className="auth-error" role="alert">Gerekli adımlar bitmeden Pano'ya geçilemez: {requiredOpen.map((s) => STEPS[s.id].short).join(', ')}.</p>}
      {ctx.error && <p className="auth-error" role="alert">{ctx.error}</p>}
      <div className="sw-actions">
        {ctx.hasPrev && <Button variant="subtle" onClick={ctx.back}>Geri</Button>}
        <span className="sw-spacer" />
        <Button variant="primary" loading={ctx.busy} disabled={requiredOpen.length > 0} onClick={onFinish}>Pano'ya git</Button>
      </div>
    </Card>
  )
}
