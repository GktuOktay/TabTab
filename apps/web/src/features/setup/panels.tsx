import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { Archive, Check, ClipboardCopy, Copy, KeyRound, Sparkles, Terminal, TriangleAlert, UserRound, X, type LucideIcon } from 'lucide-react'
import { useSession } from '../../data'
import { repo } from '../../repo'
import type { AuthStatus } from '../../repo/types'
import { Button, Card, Input, Lozenge, Toggle, pushFlag } from '../../ui'
import { STEP_ICON } from './panels.lib'
import { BrowserNotifyPrefs } from '../dashboard/BrowserNotifyPrefs'
import { ProjectFormModal } from '../dashboard/ProjectFormModal'
import { copyText } from '../dashboard/agentsLib'
import { OriginNotice } from '../auth/originNotice'
import { PhoneCa } from './PhoneCa'
import type { SetupApi, SetupBackupT, SetupBackupTestT, SetupEnvironmentT, SetupStatusT, SetupStepT } from './setupApi'
import { BackupArt, TerminalArt, WelcomeArt } from './art'
import { fullDate } from '../../mocks/format'
import { BACKUP_CODE_TEXT, BACKUP_PROBLEM_TEXT, backupFileDate, CHECK_HINT, CHECK_LABEL, CODE_CMD_DOCKER_FILE, CODE_CMD_DOCKER_LOGS, CODE_CMD_FILE, CODE_CMD_LOGS, GUIDE, SETUP, STEPS } from './setupText'
import { RESET_CMD_DOCKER, RESET_CMD_STACK } from '../auth/loginCopy'

/** Sihirbazın adım paneline verdiği bağlam. */
export interface Ctx {
  api: SetupApi
  status: SetupStatusT
  step: SetupStepT
  authed: boolean
  busy: boolean
  error: string
  /** Sunucuda yeniden doğrula, tamamla ve sonraki ekrana geç. */
  complete(): Promise<void>
  skip(): Promise<void>
  /** Durumu yeniden oku. */
  reload(): Promise<void>
  saveData(data: Record<string, string | number | boolean>): Promise<boolean>
  back(): void
  hasPrev: boolean
}

/* ---------- ortak çerçeve ---------- */

export function StepFrame({ ctx, canContinue, continueLabel = 'Devam', note, art, onContinue, hideSkip, children }: { ctx: Ctx; canContinue: boolean; continueLabel?: string; note?: ReactNode; art?: ReactNode; onContinue?: () => void; hideSkip?: boolean; children: ReactNode }) {
  const info = STEPS[ctx.step.id]
  const done = ctx.step.status !== 'pending'
  const Icon = STEP_ICON[ctx.step.id]
  return (
    <Card aria-labelledby="sw-h" className="sw-frame">
      <div className="sw-frame-head">
        <span className="sw-head-ic" aria-hidden="true"><Icon size={20} strokeWidth={1.75} /></span>
        <h2 id="sw-h" className="sw-title" tabIndex={-1}>{info.title}</h2>
        {ctx.step.required ? <Lozenge tone="prog">Gerekli</Lozenge> : <Lozenge>İsteğe bağlı</Lozenge>}
        {ctx.step.status === 'done' && <Lozenge tone="done">Tamamlandı</Lozenge>}
        {ctx.step.status === 'skipped' && <Lozenge tone="warn">Atlandı</Lozenge>}
      </div>
      {art && <div className="sw-art-wrap">{art}</div>}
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
        {ctx.step.skippable && !done && !hideSkip && <Button variant="subtle" disabled={ctx.busy} onClick={() => void ctx.skip()}>Şimdilik atla</Button>}
        <Button variant="primary" loading={ctx.busy} disabled={!canContinue} onClick={() => (onContinue ? onContinue() : void ctx.complete())}>{done ? 'Sonraki adım' : continueLabel}</Button>
      </div>
    </Card>
  )
}

export function Row({ ok, warn, label, hint, children }: { ok: boolean; warn?: boolean; label: string; hint?: ReactNode; children?: ReactNode }) {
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

export function CopyBlock({ text, label }: { text: string; label: string }) {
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

/* ---------- ortam ---------- */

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

/* ---------- karşılama ---------- */

export function WelcomePanel({ onStart }: { onStart: () => void }) {
  const facts: Array<{ Icon: LucideIcon; t: string }> = [
    { Icon: Sparkles, t: 'Yaklaşık 2 dakika sürer' },
    { Icon: UserRound, t: 'Yalnız bir hesap oluşturacaksınız' },
    { Icon: Check, t: 'Gerisi isteğe bağlı; her şeyi sonra da yapabilirsiniz' },
  ]
  return (
    <Card aria-labelledby="sw-h" className="sw-frame sw-hero">
      <div className="sw-art-wrap"><WelcomeArt /></div>
      <h2 id="sw-h" className="sw-title lg" tabIndex={-1}>TabTab'a hoş geldiniz</h2>
      <p className="sw-what">Birkaç küçük adımda hazırız. Korkulacak bir şey yok: hiçbir adım geri alınamaz değildir ve zor bir bilgi sormayacağız.</p>
      <ul className="sw-facts">
        {facts.map((f) => <li key={f.t}><f.Icon size={16} aria-hidden="true" /> <span>{f.t}</span></li>)}
      </ul>
      <div className="sw-actions end">
        <Button variant="primary" onClick={onStart}>Başlayalım</Button>
      </div>
    </Card>
  )
}

/* ---------- süper admin ---------- */

const USERNAME_RE = /^[a-z0-9._-]{3,40}$/

/**
 * Kurulum kodu nerede? Üç küçük, görsel adım + kopyalanabilir komut. Kod sunucu günlüğünde ve veri hacmindeki
 * `setup-code.txt` dosyasında durur (süper admin oluşunca dosya silinir); kod yine gereklidir ve tek kullanımlıktır.
 */
export function SetupCodeHelp() {
  const tiles: Array<{ Icon: LucideIcon; t: string; d: string }> = [
    { Icon: Terminal, t: '1. Sunucuda terminal açın', d: 'TabTab\'ı kurduğunuz bilgisayarda (ya da SSH ile) bir terminal penceresi.' },
    { Icon: ClipboardCopy, t: '2. Komutu yapıştırın', d: 'Aşağıdaki komutu kopyalayın, terminale yapıştırıp Enter\'a basın.' },
    { Icon: KeyRound, t: '3. Kodu buraya yazın', d: 'Çıkan 4 gruplu kodu (a1b2c-d3e4f-…) aşağıdaki kutuya yazın.' },
  ]
  return (
    <section className="sw-codehelp" aria-label="Kurulum kodu nerede?">
      <h3 className="sw-h3"><KeyRound size={16} aria-hidden="true" /> Kurulum kodu nerede?</h3>
      <p className="subtle u-margin-0">{SETUP.codeNeeded}</p>
      <div className="sw-art-wrap sm"><TerminalArt /></div>
      <ol className="sw-tiles">
        {tiles.map((x) => (
          <li key={x.t} className="sw-tile">
            <span className="sw-tile-ic" aria-hidden="true"><x.Icon size={18} strokeWidth={1.75} /></span>
            <b>{x.t}</b>
            <span className="subtle">{x.d}</span>
          </li>
        ))}
      </ol>
      <p className="subtle small">Kök klasörde <code>docker compose</code> ile kurduysanız:</p>
      <CopyBlock label="Kurulum kodunu okuma komutu" text={CODE_CMD_DOCKER_FILE} />
      <details className="sw-conn">
        <summary>Çalışmadı mı? Başka yollar</summary>
        <p className="subtle small">Kod aynı zamanda sunucu günlüğünün başında yazar:</p>
        <CopyBlock label="Docker ile günlükten okuma" text={CODE_CMD_DOCKER_LOGS} />
        <p className="subtle small"><code>./stack</code> ile kurduysanız:</p>
        <CopyBlock label="./stack ile dosyadan okuma" text={CODE_CMD_FILE} />
        <CopyBlock label="Günlükten kod bulma komutu" text={CODE_CMD_LOGS} />
        <p className="subtle small">Kod yalnız bir kez geçerlidir ve süper admin oluşturulunca sunucudan silinir. Sunucuyu yeniden başlatırsanız yeni bir kod üretilir.</p>
      </details>
    </section>
  )
}

/** `setup.forgotHint`; `{komut}` = kurulum türüne göre sıfırlama komutu. */
function ForgotHint() {
  return (
    <p className="subtle small">
      {SETUP.forgotHintBefore} <code>{RESET_CMD_DOCKER}</code> (<code>./stack</code> ile kurduysanız <code>{RESET_CMD_STACK}</code>) {SETUP.forgotHintAfter}
    </p>
  )
}

export function AdminPanel({ ctx, create, onKey }: { ctx: Ctx; create?: typeof repo.auth.setupAdmin; /** Hesap açıldı: kurtarma anahtarını sihirbaz tutar. */ onKey: (recoveryKey: string) => void }) {
  const { refresh } = useSession()
  const [username, setUsername] = useState('')
  const [pw, setPw] = useState('')
  const [pw2, setPw2] = useState('')
  const [code, setCode] = useState('')
  const [errCode, setErrCode] = useState<string | undefined>()
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [existed, setExisted] = useState(false)
  const ready = ctx.status.phase === 'ready'
  const doCreate = create ?? ((i: { username: string; password: string; setupCode?: string }) => repo.auth.setupAdmin(i))

  // Kurulum kodu gerekiyor mu? Okunamazsa "gerekmiyor" sayılmaz: form gönderilemez, yeniden denenir.
  const [auth, setAuth] = useState<AuthStatus | 'error' | null>(null)
  const readAuth = useCallback(async () => {
    const r = await repo.auth.status()
    // Okunmuş durum, başarısız yeniden okumayla silinmez (alanlar kaybolmasın).
    setAuth((prev) => (r.ok ? r.data : prev && prev !== 'error' ? prev : 'error'))
  }, [])
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (!ready) void readAuth()
  }, [ready, readAuth])
  const known = auth !== null && auth !== 'error' ? auth : null
  const needCode = known?.setupCodeRequired ?? false

  /** 409 ya da kayıp yanıt: hesap açılmış olabilir. 401 yalnız süper admin varken döner. */
  const accountExists = async (): Promise<boolean> => {
    const s = await ctx.api.status()
    if (s.ok ? s.data.phase !== 'ready' : s.code !== 'unauthenticated') return false
    refresh()
    // Oturumsuzken sihirbazın durumunu yenileme: 401 bu ekranın yerine girişi açardı.
    if (s.ok) await ctx.reload()
    return true
  }

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!known || busy) return
    const u = username.trim().toLowerCase()
    if (!USERNAME_RE.test(u)) return setErr('Kullanıcı adı 3-40 karakter olmalı (harf, rakam, nokta, tire, alt çizgi).')
    if (pw.length < 12) return setErr('Parola en az 12 karakter olmalı.')
    if (pw !== pw2) return setErr('Parolalar aynı değil.')
    if (needCode && code.trim().length < 8) return setErr('Kurulum kodunu girin (yukarıdaki komutla sunucuda okuyabilirsiniz).')
    setBusy(true)
    setErr('')
    setErrCode(undefined)
    const r = await doCreate({ username: u, password: pw, ...(needCode ? { setupCode: code.trim() } : {}) })
    if (!r.ok) {
      const lost = r.code === 'conflict' || r.code === 'network' || r.code === 'bad_response' || (r.status ?? 0) >= 500
      const found = lost && (await accountExists())
      setBusy(false)
      if (found) return setExisted(true)
      if (r.code === 'forbidden') {
        setErr(SETUP.codeNeeded)
        return void readAuth()
      }
      setErrCode(r.code)
      return setErr(r.reason)
    }
    setBusy(false)
    setPw('')
    setPw2('')
    setCode('')
    // Önce anahtar, sonra oturum: ekran yenilenmeden sihirbaz anahtarı tutar.
    onKey(r.data.recoveryKey)
    refresh()
  }

  return (
    <StepFrame ctx={ctx} canContinue={ready && ctx.authed} continueLabel="Devam">
      {existed ? (
        <>
          <p className="sw-ok" role="status">{SETUP.adminExists}</p>
          <ForgotHint />
          {!ctx.authed && <p><Link to="/giris">{SETUP.toLogin}</Link></p>}
        </>
      ) : !ready ? (
        <form className="auth-form" onSubmit={(e) => void submit(e)} autoComplete="off">
          {auth === null && <p className="subtle" role="status">{SETUP.statusLoading}</p>}
          {auth === 'error' && (
            <div className="sw-error" role="alert">
              {SETUP.statusError} <Button size="sm" onClick={() => { setAuth(null); void readAuth() }}>{SETUP.statusRetry}</Button>
            </div>
          )}
          {needCode && <SetupCodeHelp />}
          {known && !needCode && <p className="sw-ok" role="note"><Check size={14} aria-hidden="true" /> {SETUP.codeNotNeeded}</p>}
          {needCode && <Input label="Kurulum kodu" help="Örnek: a1b2c-d3e4f-a5b6c-d7e8f" value={code} onChange={(e) => setCode(e.target.value)} autoComplete="off" spellCheck={false} required />}
          <Input label="Kullanıcı adı" help="3-40 karakter: harf, rakam, nokta, tire, alt çizgi." value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" spellCheck={false} required />
          <Input label="Parola" type="password" help="En az 12 karakter. Parola yöneticisi kullanmanızı öneririz." value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="new-password" required />
          <Input label="Parola (tekrar)" type="password" value={pw2} onChange={(e) => setPw2(e.target.value)} autoComplete="new-password" required />
          {errCode === 'origin' ? <OriginNotice code={errCode} canonicalOrigin={known?.canonicalOrigin} /> : err && <p className="auth-error" role="alert">{err}</p>}
          <div><Button variant="primary" type="submit" loading={busy} disabled={!known}><KeyRound size={14} strokeWidth={1.75} aria-hidden="true" /> Süper admin oluştur</Button></div>
        </form>
      ) : (
        <>
          <p className="sw-ok" role="status"><Check size={14} aria-hidden="true" /> Süper admin oluşturuldu{ctx.authed ? ' ve oturum açıldı' : ''}. Giriş, imza ve onaylar bu hesapla yapılır.</p>
          <p className="subtle small">İsterseniz Passkey'i ek giriş yöntemi olarak sonradan ekleyebilirsiniz: <Link to="/ayarlar?t=guvenlik">Ayarlar &gt; Güvenlik</Link>.</p>
          <ForgotHint />
          <details className="sw-ca-box">
            <summary>Telefonu hazırlayın: yerel CA kurulumu (QR)</summary>
            <PhoneCa />
          </details>
        </>
      )}
    </StepFrame>
  )
}

/* ---------- yedekleme (bilgi) ---------- */

function BackupState({ b }: { b: SetupBackupT }) {
  const day = (name: string | null) => { const d = backupFileDate(name); return d ? fullDate(d) : null }
  const full = day(b.lastFull)
  const reason = b.problem ? BACKUP_PROBLEM_TEXT[b.problem] : undefined
  if (b.lastKind === 'partial') {
    const what = b.missingFiles === null ? 'Son yedekte bazı yüklenen dosyalar eksik.' : `Son yedekte ${b.missingFiles} dosya eksik.`
    return (
      <div className="sw-warn" role="status">
        <TriangleAlert size={16} aria-hidden="true" />
        <div><b>Uyarı:</b> {what} Son tam yedek: {full ?? 'yok'}.{reason && <> <span>{reason}</span></>}</div>
      </div>
    )
  }
  if (b.lastKind === 'db') {
    return (
      <div className="sw-warn" role="status">
        <TriangleAlert size={16} aria-hidden="true" />
        <div><b>Uyarı:</b> Son yedekte yalnız veritabanı var, yüklenen dosyalar yok.{reason && <> <span>{reason}</span></>}</div>
      </div>
    )
  }
  if (b.ok && b.lastKind === 'full' && full) {
    return <p className="sw-ok" role="status"><Check size={14} aria-hidden="true" /> {`Yedekleme hazır. Son tam yedek: ${full}, yüklenen dosyalar dahil.`}</p>
  }
  if (b.ok) return <p className="sw-ok" role="status"><Check size={14} aria-hidden="true" /> {`Yedekleme hazır${b.backupCount > 0 ? `: ${b.backupCount} yedek var` : ''}.`}</p>
  return (
    <div className="sw-warn" role="note">
      <TriangleAlert size={16} aria-hidden="true" />
      <div>Yedekleme henüz tam hazır değil. Şimdi devam edebilirsiniz; "Ayrıntılar"dan eksiği görüp sonra tamamlarsınız. <span className="subtle">Rehber: <Link to={`${GUIDE}#yedek`}>Yardım</Link></span></div>
    </div>
  )
}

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
  // Tembel kullanıcı asla takılmaz: her şey hazırsa adım tamamlanır, değilse sonraya bırakılır (atlanır).
  const proceed = () => void (b?.ok ? ctx.complete() : ctx.skip())
  return (
    <StepFrame ctx={ctx} canContinue hideSkip continueLabel="Anladım, devam" onContinue={proceed} art={<BackupArt />}>
      {err && <p className="auth-error" role="alert">{err}</p>}
      <ul className="sw-facts" aria-label="Yedekler hakkında">
        <li><Archive size={16} aria-hidden="true" /> <span><b>Nerede?</b> Sunucudaki <code>/backups</code> klasöründe (Docker hacmi <code>tabtab-backups</code>). Dosya adları <code>daily-….full.age</code>.</span></li>
        <li><KeyRound size={16} aria-hidden="true" /> <span><b>Güvenli mi?</b> Her yedek <code>age</code> ile şifrelenir. Açmak için yalnız sizde duran gizli anahtar gerekir; sunucuda yoktur.</span></li>
        <li><Sparkles size={16} aria-hidden="true" /> <span><b>Ne sıklıkla?</b> Her gün kendiliğinden. Sizin bir şey yapmanız gerekmez.</span></li>
      </ul>
      {!b && !err && <p className="subtle" role="status">Yedek durumu okunuyor…</p>}
      {b && <BackupState b={b} />}
      <details className="sw-conn">
        <summary>Ayrıntılar ve test yedeği</summary>
        {b && (
          <ul className="sw-list" aria-label="Yedekleme denetimi">
            <Row ok={b.dirConfigured && b.dirWritable} label="Yedek dizini yazılabilir" hint={!b.dirConfigured ? <>TABTAB_BACKUP_DIR tanımlı değil. Üretimde /backups hacmi bağlanır. <span className="subtle">Rehber: <Link to={`${GUIDE}#yedek`}>Yardım</Link></span></> : !b.dirWritable ? 'Dizine yazılamıyor; hacim ve izinleri kontrol edin.' : undefined} />
            <Row ok={b.recipientPresent} label="age alıcı (açık) anahtarı var" hint={!b.recipientPresent ? <>Alıcı dosyası yok ya da boş: <code>age-keygen</code> çıktısındaki <code>age1…</code> açık anahtarını <code>deploy/backup.pub</code> dosyasına yazın. Gizli anahtarı sunucuya koymayın.</> : undefined} />
            <Row ok={b.ageAvailable} label="age çalışıyor" hint={!b.ageAvailable ? 'age ikilisi bulunamadı ya da çalışmıyor (üretim imajında hazırdır).' : undefined} />
            <Row ok={b.jobsEnabled} warn label="Günlük yedek işi açık" hint={!b.jobsEnabled ? 'TABTAB_JOBS kapalı: zamanlanmış yedek çalışmaz (yalnız geliştirmede normal).' : undefined} />
            <Row ok={b.backupCount > 0} warn label="Daha önce alınmış yedek" hint={b.backupCount > 0 ? `${b.backupCount} yedek, sonuncusu ${(() => { const d = backupFileDate(b.lastBackup); return d ? fullDate(d) : 'bilinmiyor' })()}` : 'Henüz yok; ilk günlük yedek zamanlanmış saatte alınır. Şimdi bir test yedeği alabilirsiniz.'} />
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
      </details>
    </StepFrame>
  )
}

/* ---------- proje (isteğe bağlı) ---------- */

export function ProjectPanel({ ctx }: { ctx: Ctx }) {
  const [open, setOpen] = useState(false)
  const verified = ctx.step.verified === true
  return (
    <StepFrame ctx={ctx} canContinue={verified}>
      {verified ? (
        <p className="sw-ok" role="status"><Check size={14} aria-hidden="true" /> En az bir proje var.</p>
      ) : (
        <p className="subtle u-margin-0">Ad, 2-5 büyük harflik kod ve isteğe bağlı logo girersiniz. Kod, iş anahtarlarınızın önekidir (ör. <code>SR-12</code>). İstemiyorsanız "Şimdilik atla": proje olmadan da devam edilir.</p>
      )}
      <div><Button variant={verified ? 'default' : 'primary'} onClick={() => setOpen(true)}>{verified ? 'Başka proje ekle' : 'Proje oluştur'}</Button></div>
      <ProjectFormModal open={open} onClose={() => setOpen(false)} onCreated={() => { setOpen(false); void ctx.reload() }} />
    </StepFrame>
  )
}

/* ---------- bildirimler ---------- */

export function NotifyPanel({ ctx }: { ctx: Ctx }) {
  return (
    <StepFrame ctx={ctx} canContinue continueLabel="Tamam, devam">
      <BrowserNotifyPrefs />
    </StepFrame>
  )
}

/* ---------- runner ---------- */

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
