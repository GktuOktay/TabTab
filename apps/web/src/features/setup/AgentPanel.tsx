import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { Check, Copy, ShieldAlert, Sparkles } from 'lucide-react'
import type { Scope } from '@tabtab/domain'
import { useActions, useAgentAccounts, useAllProjects } from '../../data'
import { Button, Checkbox, Radio, Select, pushFlag } from '../../ui'
import { SCOPES, TTL_OPTIONS, TTL_WIZARD, copyText } from '../dashboard/agentsLib'
import { connectSteps } from '../dashboard/connectLib'
import { CopyBlock, StepFrame, type Ctx } from './panels'

/** Claude için varsayılan kapsamlar: okuma + tüm yazmalar (kapı kapsamları değil: onlar inceleme ajanlarına aittir). */
export const DEFAULT_CLAUDE_SCOPES: Scope[] = SCOPES.filter((s) => !s.value.startsWith('gate:')).map((s) => s.value)
export const CLAUDE_AGENT_ID = 'claude-code'
const toggle = <T,>(list: T[], v: T): T[] => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v])
type Watch = 'idle' | 'waiting' | 'connected' | 'timeout' | 'error'

/**
 * Claude bağlantısı: tek tıkla anahtar (tüm projeler, 1 yıl). "Özelleştir" ile kapsam, süre ve projeler seçilir.
 * Düz token yalnız bu bileşenin belleğinde, yalnız bir kez gösterilir; kapanınca düşer.
 */
export function AgentPanel({ ctx }: { ctx: Ctx }) {
  const { data: agents, status: agentsStatus } = useAgentAccounts()
  const projects = useAllProjects().data
  const { createAgent, createToken } = useActions()
  const [scopes, setScopes] = useState<Scope[]>(DEFAULT_CLAUDE_SCOPES)
  const [allProjects, setAllProjects] = useState(true)
  const [picked, setPicked] = useState<string[]>([])
  const [ttl, setTtl] = useState(String(TTL_WIZARD))
  const [issued, setIssued] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [making, setMaking] = useState(false)
  const [formErr, setFormErr] = useState('')
  const [watch, setWatch] = useState<Watch>('idle')
  const stop = useRef<(() => void) | null>(null)
  const savedAgent = typeof ctx.step.data.agentId === 'string' ? ctx.step.data.agentId : undefined
  const tokenId = typeof ctx.step.data.tokenId === 'string' ? ctx.step.data.tokenId : undefined
  const agent = agents.find((a) => a.id === savedAgent) ?? agents.find((a) => a.id === CLAUDE_AGENT_ID) ?? agents[0]
  const agentId = agent?.id ?? CLAUDE_AGENT_ID
  const origin = typeof window === 'undefined' ? '' : window.location.origin
  const cs = connectSteps(agentId)
  const add = ` claude mcp add-json tabtab '{"type":"http","url":"${origin}/mcp","headersHelper":"~/.config/tabtab/header.sh ${agentId}"}' --scope user`
  const days = Number(ttl)
  const customOk = scopes.length > 0 && (allProjects || picked.length > 0)
  const summary = `${allProjects ? 'Tüm projeler' : `${picked.length} proje`} · ${days === 365 ? '1 yıl' : `${days} gün`} geçerli · ${scopes.length} izin`

  useEffect(() => () => stop.current?.(), [])

  const make = async () => {
    if (!customOk) return setFormErr('En az bir izin ve (tümü değilse) en az bir proje seçin.')
    setFormErr('')
    setMaking(true)
    let id = agent?.id
    if (!id) {
      const c = await createAgent(CLAUDE_AGENT_ID, 'Claude Code')
      if (!c.ok) {
        setMaking(false)
        return setFormErr(c.reason)
      }
      id = CLAUDE_AGENT_ID
    }
    const r = await createToken(id, { scopes, projects: allProjects ? '*' : picked, ttlDays: days })
    setMaking(false)
    if (!r.ok) return setFormErr(r.reason)
    setIssued(r.data.token)
    await ctx.saveData({ agentId: id, tokenId: r.data.tokenId })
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
    <StepFrame ctx={ctx} canContinue={verified} continueLabel="Bağlandı, devam">
      <ol className="sw-steps-list">
        <li>
          <b>Anahtarı oluşturun.</b> Tek tıkla: <span className="subtle">{summary}.</span>
          {issued ? (
            <div className="u-display-grid_gap-12">
              <div className="dash-warn" role="alert">
                <ShieldAlert size={16} aria-hidden="true" />
                <span>Bu anahtar <b>yalnız şimdi</b> gösterilir; sayfadan ayrılınca bir daha görüntülenemez. Aşağıdaki adımda dosyaya yapıştırın; sohbete, e-postaya ya da kabuk komutuna yazmayın.</span>
              </div>
              <code className="ag-token" data-testid="plain-token">{issued}</code>
              <div>
                <Button
                  onClick={async () => {
                    const ok = await copyText(issued)
                    setCopied(ok)
                    pushFlag({ channel: ok ? 'basari' : 'hata', title: ok ? 'Anahtar kopyalandı' : 'Kopyalanamadı', description: ok ? 'Panoda; dosyaya yapıştırdıktan sonra panoyu temizleyin.' : 'Metni elle seçip kopyalayın.' })
                  }}
                >
                  <Copy size={14} strokeWidth={1.75} aria-hidden="true" /> {copied ? 'Kopyalandı' : 'Anahtarı kopyala'}
                </Button>{' '}
                <Button variant="subtle" onClick={() => setIssued(null)}>Kopyaladım, gizle</Button>
              </div>
            </div>
          ) : (
            <div className="sw-quick">
              <Button variant="primary" loading={making || (!agent && agentsStatus === 'loading')} disabled={!customOk} onClick={() => void make()}>
                <Sparkles size={14} strokeWidth={1.75} aria-hidden="true" /> {tokenId ? 'Yeni anahtar oluştur' : 'Claude için anahtar oluştur'}
              </Button>
              {tokenId && <span className="sw-ok"> <Check size={14} aria-hidden="true" /> Anahtar oluşturuldu.</span>}
            </div>
          )}
          {formErr && <p className="qa-error" role="alert">{formErr}</p>}
          <details className="sw-conn sw-custom">
            <summary>Özelleştir</summary>
            <div className="u-display-grid_gap-12">
              <Select
                label="Süre"
                value={ttl}
                onChange={(e) => setTtl(e.target.value)}
                options={TTL_OPTIONS.map((d) => ({ value: String(d), label: `${d} gün${d === 365 ? ' (1 yıl, varsayılan)' : ''}` }))}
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
                {SCOPES.map((s) => <Checkbox key={s.value} label={s.label} checked={scopes.includes(s.value)} onChange={() => setScopes((cur) => toggle(cur, s.value))} />)}
              </fieldset>
            </div>
          </details>
        </li>
        <li>
          <b>Claude Code'u bağlayın.</b> Anahtarı komuta yazmayın; dosyaya editörle yapıştırın (komut geçmişine ve sohbete sızmasın). Komutların başındaki boşluk bilerek var.
          <details className="sw-conn"><summary>Kopyalanabilir komutlar</summary>
            <CopyBlock label="CA'yı tanıt" text={cs.ca} />
            <CopyBlock label="Token dosyası" text={cs.tokenFile} />
            <CopyBlock label="Başlık betiği" text={cs.header} />
            <CopyBlock label="MCP sunucusunu ekle" text={add} />
            <CopyBlock label="Doğrula" text={cs.verify} />
          </details>
        </li>
        <li>
          <b>Ajan kiti.</b> Ajanın TabTab'ı doğru ve ucuz kullanması için hazır <code>CLAUDE.md</code> ve kontrol listesi: <Link to="/ayarlar?t=baglanma">Ayarlar &gt; Bağlanma &gt; Ajan kiti</Link>.
        </li>
        <li>
          <b>Bağlantıyı test edin.</b> Anahtarla TabTab'a ilk istek gelince burada görünür (canlı, en çok 2 dakika beklenir).{' '}
          <Button size="sm" loading={watch === 'waiting'} disabled={!tokenId} onClick={startWatch}>Bağlantıyı test et</Button>
          <div role="status" className="sw-watch">
            {watch === 'waiting' && 'Bekleniyor: Claude Code\'da "claude mcp list" ya da bir TabTab aracı çalıştırın…'}
            {verified && <span className="sw-ok"><Check size={14} aria-hidden="true" /> Ajan bağlandı.</span>}
            {watch === 'timeout' && 'Zaman aşımı: istek gelmedi. Token dosyasını, CA\'yı ve "claude mcp list" çıktısını kontrol edip yeniden deneyin.'}
            {watch === 'error' && 'Canlı izleme kesildi; yeniden deneyin.'}
          </div>
        </li>
      </ol>
    </StepFrame>
  )
}
