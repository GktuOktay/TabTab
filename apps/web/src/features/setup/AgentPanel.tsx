import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { Check, Plug, TriangleAlert } from 'lucide-react'
import type { Scope } from '@tabtab/domain'
import { useAgentAccounts, useAllProjects } from '../../data'
import { Button, Checkbox, Radio, Select } from '../../ui'
import { SCOPES, TTL_OPTIONS, TTL_WIZARD, tokenFieldError } from '../dashboard/agentsLib'
import { t, type CopyKey } from '../dashboard/copy'
import { CopyBlock, StepFrame, type Ctx } from './panels'
import { AGENCY_GATE_DEFAULT_SCOPES, AGENCY_GATE_TTL_DAYS, DEFAULT_CLAUDE_SCOPES, agencyGateExpiry, connectErrorText, type ConnectRole } from './AgentPanel.lib'
import type { ClaudeConnectT } from './setupApi'

const toggle = <T,>(list: T[], v: T): T[] => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v])
type Watch = 'idle' | 'waiting' | 'connected' | 'timeout' | 'error'
/** Her SSE bekleyişi en çok 2 dk; kurulum kodu 10 dk geçerli olduğundan en çok 5 kez yeniden beklenir. */
const MAX_REWATCH = 5

/**
 * Claude bağlantısı: tek düğme. Sunucu ajan + 1 yıllık (tüm projeler) anahtarı üretir ve tek kullanımlık, 10 dakikalık bir kurulum komutu verir;
 * komut Claude Code'a MCP sunucusunu kaydeder (varsa runner'a da yazar). Düz anahtar bu ekranda hiç görünmez. "Özelleştir" ile kapsam, süre ve projeler seçilir.
 */
export function AgentPanel({ ctx }: { ctx: Ctx }) {
  const projects = useAllProjects().data
  const [scopes, setScopes] = useState<Scope[]>(DEFAULT_CLAUDE_SCOPES)
  const [allProjects, setAllProjects] = useState(true)
  const [picked, setPicked] = useState<string[]>([])
  const [ttl, setTtl] = useState(String(TTL_WIZARD))
  const [issued, setIssued] = useState<ClaudeConnectT | null>(null)
  const [role, setRole] = useState<ConnectRole>('claude-code')
  const [issuedAt, setIssuedAt] = useState(0)
  const accounts = useAgentAccounts().data
  const [making, setMaking] = useState(false)
  const [formErr, setFormErr] = useState('')
  const [fieldErr, setFieldErr] = useState<{ field: 'scopes' | 'ttlDays'; key: CopyKey } | null>(null)
  const [watch, setWatch] = useState<Watch>('idle')
  const stop = useRef<(() => void) | null>(null)
  const tokenId = issued?.tokenId ?? (typeof ctx.step.data.tokenId === 'string' ? ctx.step.data.tokenId : undefined)
  const gate = role === 'agency-gate'
  const gateTokens = (accounts.find((a) => a.id === 'agency-gate')?.tokens ?? []).filter((t) => t.revokedAt === null)
  const days = gate ? AGENCY_GATE_TTL_DAYS : Number(ttl)
  const customOk = gate || (scopes.length > 0 && (allProjects || picked.length > 0))
  const summary = gate ? `Tüm projeler · ${days} gün geçerli · ${AGENCY_GATE_DEFAULT_SCOPES.length} izin` : `${allProjects ? 'Tüm projeler' : `${picked.length} proje`} · ${days === 365 ? '1 yıl' : `${days} gün`} geçerli · ${scopes.length} izin`

  useEffect(() => () => stop.current?.(), [])

  const startWatch = (id: string, attempt = 0) => {
    stop.current?.()
    setWatch('waiting')
    stop.current = ctx.api.watchAgent(id, (e) => {
      if (e === 'timeout' && attempt + 1 < MAX_REWATCH) return startWatch(id, attempt + 1)
      setWatch(e)
      if (e === 'connected') void ctx.reload()
    })
  }

  const connect = async () => {
    if (!customOk) return setFormErr('En az bir izin seçin. Tüm projeler seçili değilse en az bir proje de seçin.')
    setFormErr('')
    setFieldErr(null)
    setMaking(true)
    const r = await ctx.api.claudeConnect(gate ? { role, scopes: AGENCY_GATE_DEFAULT_SCOPES, projects: '*', ttlDays: AGENCY_GATE_TTL_DAYS } : { scopes, projects: allProjects ? '*' : picked, ttlDays: days })
    setMaking(false)
    if (!r.ok) {
      const fe = gate ? null : tokenFieldError(r, scopes)
      if (fe) return setFieldErr(fe)
      return setFormErr(connectErrorText(r.code))
    }
    setIssued(r.data)
    setIssuedAt(Date.now())
    await ctx.saveData({ agentId: r.data.agentId, tokenId: r.data.tokenId })
    startWatch(r.data.tokenId)
  }
  const verified = ctx.step.verified === true || watch === 'connected'

  return (
    <StepFrame ctx={ctx} canContinue={verified} continueLabel="Bağlandı, devam">
      <ol className="sw-steps-list">
        <li>
          <fieldset className="qa-opts">
            <legend className="qa-legend">Rol</legend>
            <Radio name="sw-tk-role" label="Claude Code" checked={!gate} onChange={() => { setRole('claude-code'); setIssued(null); setFormErr('') }} />
            <Radio name="sw-tk-role" label="Agency gate (kapı sonuçlarını yazar)" checked={gate} onChange={() => { setRole('agency-gate'); setIssued(null); setFormErr('') }} />
          </fieldset>
          <b>Bağlayın.</b> Tek tıkla: <span className="subtle">{summary}.</span>
          <div className="sw-quick">
            <Button variant="primary" loading={making} disabled={!customOk} onClick={() => void connect()}>
              <Plug size={14} strokeWidth={1.75} aria-hidden="true" /> {issued ? 'Yeni komut üret' : gate ? "Agency gate'i bağla" : "Claude'u bağla"}
            </Button>
          </div>
          {formErr && <p className="qa-error" role="alert">{formErr}</p>}
          {gate ? (
            <fieldset className="qa-opts">
              <legend className="qa-legend">İzinler (sabit)</legend>
              {SCOPES.filter((s) => AGENCY_GATE_DEFAULT_SCOPES.includes(s.value)).map((s) => <Checkbox key={s.value} label={s.label} checked disabled onChange={() => undefined} />)}
              <p className="subtle small">Süre {AGENCY_GATE_TTL_DAYS} gün, tüm projeler. Eski anahtar, kurulum onaylanınca iptal edilir.</p>
            </fieldset>
          ) : (
          <details className="sw-conn sw-custom">
            <summary>Özelleştir</summary>
            <div className="u-display-grid_gap-12">
              <Select
                label="Süre"
                value={ttl}
                onChange={(e) => setTtl(e.target.value)}
                options={TTL_OPTIONS.map((d) => ({ value: String(d), label: `${d} gün${d === 365 ? ' (1 yıl, varsayılan)' : ''}` }))}
                error={fieldErr?.field === 'ttlDays' ? t(fieldErr.key) : undefined}
                help="Süre dolunca anahtar geçersiz olur; istediğiniz an iptal edebilirsiniz."
              />
              <fieldset className="qa-opts">
                <legend className="qa-legend">Projeler</legend>
                <Radio name="sw-tk-projects" label="Tüm projeler (şimdiki ve sonradan açılacaklar)" checked={allProjects} onChange={() => setAllProjects(true)} />
                <Radio name="sw-tk-projects" label="Seçili projeler" checked={!allProjects} onChange={() => setAllProjects(false)} />
                {!allProjects && (projects.length === 0 ? <p className="subtle small">Henüz proje yok.</p> : projects.map((p) => <Checkbox key={p.id} label={`${p.short} · ${p.title}`} checked={picked.includes(p.id)} onChange={() => setPicked((cur) => toggle(cur, p.id))} />))}
              </fieldset>
              <fieldset className="qa-opts">
                <legend className="qa-legend">İzinler</legend>
                {SCOPES.map((s) =>
                  s.value === 'write:projects' ? (
                    <div key={s.value}>
                      <Checkbox
                        label={s.label}
                        checked={scopes.includes(s.value)}
                        aria-describedby={`sw-tk-projects-help${fieldErr?.field === 'scopes' ? ' sw-tk-projects-err' : ''}`}
                        onChange={() => setScopes((cur) => toggle(cur, s.value))}
                      />
                      <p id="sw-tk-projects-help" className="subtle small">{t('agents.token.scope.projects.help')}</p>
                      {fieldErr?.field === 'scopes' && <p id="sw-tk-projects-err" className="qa-error" role="alert">{t(fieldErr.key)}</p>}
                    </div>
                  ) : (
                    <Checkbox key={s.value} label={s.label} checked={scopes.includes(s.value)} onChange={() => setScopes((cur) => toggle(cur, s.value))} />
                  ),
                )}
              </fieldset>
            </div>
          </details>
          )}
        </li>
        <li>
          <b>Komutu terminalde çalıştırın.</b>{' '}
          {issued ? (
            <>
              Komut bu bilgisayarda bir kez çalışır: anahtarı <code>~/.config/tabtab</code> altına (yalnız sizin okuyabileceğiniz dosyaya) yazar, Claude Code'a <code>tabtab</code> MCP sunucusunu ekler ve Docker'da runner varsa ona da yazar. Komut <b>10 dakika</b> geçerlidir ve yalnız bir kez çalışır; anahtar komutta ya da adreste yoktur.
              <CopyBlock label="Kurulum komutu" text={issued.command} />
              {gate && issued && !gateTokens.some((t) => t.id === issued.tokenId) && <GateTokenRow expiresAt={new Date(issuedAt + days * 86_400_000).toISOString()} />}
            </>
          ) : (
            <span className="subtle">Düğmeye basınca komut burada çıkar.</span>
          )}
        </li>
        {gate && gateTokens.length > 0 && (
          <li>
            <b>Bağlı agency-gate anahtarları.</b>
            {gateTokens.map((t) => <GateTokenRow key={t.id} expiresAt={t.expiresAt} />)}
          </li>
        )}
        <li>
          <b>Bağlantı kendiliğinden sınanır.</b> Claude Code'u açıp bir TabTab aracı kullandığınızda ya da <code>claude mcp list</code> çalıştırdığınızda ilk istek burada görünür (canlı).{' '}
          <Button size="sm" loading={watch === 'waiting'} disabled={!tokenId} onClick={() => tokenId && startWatch(tokenId)}>Bağlantıyı test et</Button>
          <div role="status" className="sw-watch">
            {watch === 'waiting' && 'Bekleniyor: komutu çalıştırın, sonra Claude Code\'da "claude mcp list" ya da bir TabTab aracı çalıştırın…'}
            {verified && <span className="sw-ok"><Check size={14} aria-hidden="true" /> Ajan bağlandı.</span>}
            {watch === 'timeout' && 'Zaman aşımı: istek gelmedi. Komut süresi dolduysa "Yeni komut üret" deyin; ya da "claude mcp list" çıktısını kontrol edip yeniden deneyin.'}
            {watch === 'error' && 'Canlı izleme kesildi; yeniden deneyin.'}
          </div>
        </li>
        <li>
          <b>Ajan kiti (isteğe bağlı).</b> Ajanın TabTab'ı doğru ve ucuz kullanması için hazır <code>CLAUDE.md</code> ve kontrol listesi: <Link to="/ayarlar?t=baglanma">Ayarlar &gt; Bağlanma &gt; Ajan kiti</Link>.
        </li>
      </ol>
    </StepFrame>
  )
}

/** Token satırı (REQ-11): son kullanma, ≤ 14 gün kala uyarı ve aynı kullanıcı notu. */
function GateTokenRow({ expiresAt }: { expiresAt: string }) {
  const e = agencyGateExpiry(expiresAt)
  return (
    <div className="u-display-grid_gap-12">
      <p>Son kullanma: <b>{expiresAt.slice(0, 10)}</b> ({e.expired ? 'süresi doldu' : `${e.daysLeft} gün kaldı`})</p>
      {e.warn && <p className="qa-error" role="alert"><TriangleAlert size={14} aria-hidden="true" /> {e.expired ? 'Anahtarın süresi doldu. Yeni komut üretin.' : 'Anahtarın süresi yakında doluyor. Yeni komut üretin.'}</p>}
      <p className="subtle small">Not: Aynı kullanıcıyla çalışan programlar anahtar dosyasını okuyabilir.</p>
    </div>
  )
}
