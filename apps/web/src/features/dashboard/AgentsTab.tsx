import { useId, useState } from 'react'
import { Link } from 'react-router-dom'
import { Copy, KeyRound, ShieldAlert } from 'lucide-react'
import { AGENCY_GATE_AGENT_ID, AGENCY_GATE_SCOPES, WORKER_AGENT_SCOPES, type QuestionRules, type Scope } from '@tabtab/domain'
import { useActions, useAgentAccounts, useAllProjects, useCustomerView } from '../../data'
import type { AgentAccount, AgentToken } from '../../repo'
import { Button, Card, Checkbox, EmptyState, Input, Lozenge, Modal, Radio, Select, Textarea, pushFlag, LoadingState } from '../../ui'
import { fullDate, timeOfDay } from '../../mocks/format'
import { SCOPES, TTL_DEFAULT, TTL_MAX, TTL_OPTIONS, AGENT_ID, copyText, isLegacyGateToken, tokenFieldError, tokenState } from './agentsLib'
import { t, tf, type CopyKey } from './copy'
import './dashboard.css'

/** Ayarlar > Ajanlar (§10.4, T-29): ajan listesi, token oluşturma, iptal, devam. Müşteri görünümünde gizli (sunucu 404). */
export function AgentsTab() {
  const customerView = useCustomerView()
  const { data: agents, status, error } = useAgentAccounts()
  const { createAgent } = useActions()
  const [newId, setNewId] = useState('')
  const [newName, setNewName] = useState('')
  const [formErr, setFormErr] = useState('')
  const [makeFor, setMakeFor] = useState<AgentAccount | null>(null)

  if (customerView) return <EmptyState title="Ajanlar müşteri görünümünde gizli" description="Müşteri görünümünü kapatın." />

  const addAgent = async () => {
    if (!AGENT_ID.test(newId)) return setFormErr('Kimlik küçük harf, rakam ve tire içermeli (2-40 karakter, harfle başlar).')
    if (!newName.trim()) return setFormErr('Görünen ad gerekli.')
    setFormErr('')
    const r = await createAgent(newId, newName.trim())
    if (r.ok) {
      setNewId('')
      setNewName('')
    } else setFormErr(r.reason)
  }

  return (
    <div className="dash-grid">
      <p className="subtle u-margin-0">
        Ajanlar TabTab'a yalnız token ile bağlanır; token kapsam, proje ve süre ile sınırlıdır ve oluşturma yalnız oturumlu süper admin tarafından yapılır. Düz token yalnız bir kez gösterilir.{' '}
        <Link to="/yardim/mcp-baglantisi#token">Token kılavuzu</Link>
      </p>
      {status === 'error' && <div className="dash-warn" role="alert">{error ?? 'Ajanlar yüklenemedi.'}</div>}
      {status === 'loading' && <LoadingState />}
      {agents.map((a) => (
        <Card key={a.id} aria-label={`Ajan ${a.displayName}`}>
          <div className="u-display-flex_gap-8_align-items-center_flex-wrap-wrap">
            <h2 className="dash-card-h u-font-size-14 u-margin-0">{a.displayName}</h2>
            <code>{a.id}</code>
            {a.pausedAt && <Lozenge tone="warn">Duraklatıldı</Lozenge>}
            <Button className="ag-right" size="sm" variant="primary" onClick={() => setMakeFor(a)}>
              <KeyRound size={14} strokeWidth={1.75} aria-hidden="true" /> Token oluştur
            </Button>
          </div>
          <AgentQuota agent={a} />
          <AgentRules agent={a} />
          <TokenList agent={a} />
        </Card>
      ))}
      {status === 'ready' && agents.length === 0 && <EmptyState title="Henüz ajan yok" description="Aşağıdan bir ajan kimliği ekleyin, sonra token oluşturun." />}
      <Card aria-labelledby="ag-new">
        <h2 id="ag-new" className="dash-card-h u-font-size-14">Ajan ekle</h2>
        <form className="u-display-grid_gap-12" onSubmit={(e) => { e.preventDefault(); void addAgent() }} noValidate>
          <Input label="Ajan kimliği" help="ör. backend-engineer" value={newId} onChange={(e) => setNewId(e.target.value)} autoComplete="off" />
          <Input label="Görünen ad" value={newName} onChange={(e) => setNewName(e.target.value)} autoComplete="off" />
          {formErr && <p className="qa-error" role="alert">{formErr}</p>}
          <div><Button type="submit">Ajan ekle</Button></div>
        </form>
      </Card>
      {makeFor && <TokenModal agent={makeFor} onClose={() => setMakeFor(null)} />}
    </div>
  )
}

/** Soru kuralı kipi (spec-0042 §4). Alan gelmediyse `warn`; hata olursa kayıtlı değer seçili kalır. */
function AgentRules({ agent }: { agent: AgentAccount }) {
  const { updateAgent } = useActions()
  // Seçilen değer, liste yeniden okunana kadar eskiye dönmesin diye burada tutulur.
  const [picked, setPicked] = useState<QuestionRules | null>(null)
  const [state, setState] = useState<'idle' | 'busy' | 'saved' | 'failed'>('idle')
  // Yenilenen ajan gelince sunucudaki değer gösterilir.
  const [seen, setSeen] = useState(agent.questionRules)
  if (seen !== agent.questionRules) {
    setSeen(agent.questionRules)
    setPicked(null)
  }

  const save = async (questionRules: QuestionRules) => {
    setPicked(questionRules)
    setState('busy')
    const r = await updateAgent(agent.id, { questionRules })
    if (!r.ok) setPicked(null)
    setState(r.ok ? 'saved' : 'failed')
  }

  return (
    <div className="u-margin-top-12">
      <Select
        label={t('agents.rules.label')}
        help={t('agents.rules.help')}
        value={picked ?? agent.questionRules ?? 'warn'}
        disabled={state === 'busy'}
        onChange={(e) => void save(e.target.value === 'reject' ? 'reject' : 'warn')}
        options={[
          { value: 'warn', label: t('agents.rules.warn') },
          { value: 'reject', label: t('agents.rules.reject') },
        ]}
      />
      {state === 'saved' && <p className="subtle u-margin-0" role="status">{t('agents.rules.saved')}</p>}
      {state === 'failed' && <div className="dash-warn" role="alert">{t('agents.rules.failed')}</div>}
    </div>
  )
}

const num = (n: number) => n.toLocaleString('tr-TR')
// `day` UTC günüdür; yerel dilime çevrilirse batıda bir gün kayar.
const utcDay = new Intl.DateTimeFormat('tr-TR', { day: 'numeric', month: 'long', timeZone: 'UTC' })

/** Günlük kota (spec-0041 §4): bugünün sayacı, durum etiketleri, son 7 gün, sınır penceresi. */
function AgentQuota({ agent }: { agent: AgentAccount }) {
  const [editing, setEditing] = useState(false)
  if (!agent.usage) return null
  const now = new Date()
  const today = agent.usage.find((u) => u.day === now.toISOString().slice(0, 10))
  const counters = [
    { used: today?.requests ?? 0, limit: agent.dailyRequestLimit ?? null, full: 'agents.quota.full.requests' },
    { used: today?.writes ?? 0, limit: agent.dailyWriteLimit ?? null, full: 'agents.quota.full.writes' },
  ] as const
  const [requests, writes] = counters.map((c) => (c.limit === null ? num(c.used) : `${num(c.used)} / ${num(c.limit)}`))
  const full = counters.filter((c) => c.limit !== null && c.used >= c.limit)
  const near = counters.some((c) => c.limit !== null && c.used < c.limit && c.used * 5 >= c.limit * 4)
  const reset = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1))
  const week = agent.usage.filter((u) => u.requests > 0 || u.writes > 0).sort((a, b) => b.day.localeCompare(a.day))
  return (
    <div className="u-display-grid_gap-12 u-margin-top-8">
      <div className="u-display-flex_gap-8_align-items-center_flex-wrap-wrap">
        <span>
          {tf('agents.quota.today', { requests, writes })}
          {counters.every((c) => c.limit === null) && t('agents.quota.unlimited')}
        </span>
        {near && <Lozenge tone="warn">{t('agents.quota.near')}</Lozenge>}
        {full.map((c) => <Lozenge key={c.full} tone="err">{t(c.full)}</Lozenge>)}
        {full.length > 0 && <span>{tf('agents.quota.reset', { time: timeOfDay(reset.toISOString()) })}</span>}
        <Button size="sm" onClick={() => setEditing(true)}>{t('agents.quota.edit')}</Button>
      </div>
      {week.length === 0 ? (
        <p className="subtle u-margin-0">{t('agents.quota.week.empty')}</p>
      ) : (
        <div className="u-overflow-auto">
          <table className="dash-mtx">
            <caption className="subtle">{t('agents.quota.week')}</caption>
            <thead><tr><th scope="col">{t('agents.quota.col.day')}</th><th scope="col">{t('agents.quota.col.requests')}</th><th scope="col">{t('agents.quota.col.writes')}</th></tr></thead>
            <tbody>
              {week.map((u) => <tr key={u.day}><td>{utcDay.format(new Date(u.day))}</td><td>{num(u.requests)}</td><td>{num(u.writes)}</td></tr>)}
            </tbody>
          </table>
        </div>
      )}
      {editing && <LimitModal agent={agent} onClose={() => setEditing(false)} />}
    </div>
  )
}

/** Boş = sınır yok (`null`); geçersiz = `undefined`. Metin alanı: `type="number"` geçersiz girdiyi boş değere çevirip sınırı kaldırırdı. */
const parseLimit = (raw: string): number | null | undefined => {
  const s = raw.trim()
  if (!s) return null
  const n = Number(s)
  return /^\d+$/.test(s) && n >= 1 && n <= 1_000_000 ? n : undefined
}

function LimitModal({ agent, onClose }: { agent: AgentAccount; onClose: () => void }) {
  const { updateAgent } = useActions()
  const formId = useId()
  const helpId = useId()
  const [requests, setRequests] = useState(String(agent.dailyRequestLimit ?? ''))
  const [writes, setWrites] = useState(String(agent.dailyWriteLimit ?? ''))
  const [checked, setChecked] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const fieldErr = (raw: string) => (checked && parseLimit(raw) === undefined ? t('agents.quota.invalid') : undefined)

  const save = async () => {
    setChecked(true)
    const dailyRequestLimit = parseLimit(requests)
    const dailyWriteLimit = parseLimit(writes)
    if (dailyRequestLimit === undefined || dailyWriteLimit === undefined) return
    setBusy(true)
    setError('')
    const r = await updateAgent(agent.id, { dailyRequestLimit, dailyWriteLimit })
    setBusy(false)
    if (!r.ok) return setError(r.reason)
    onClose()
  }

  return (
    <Modal
      open
      onClose={busy ? () => undefined : onClose}
      title={t('agents.quota.edit')}
      describedBy={helpId}
      footer={
        <>
          <Button variant="subtle" onClick={onClose} disabled={busy}>{t('agents.quota.cancel')}</Button>
          <Button variant="primary" type="submit" form={formId} loading={busy}>{t('agents.quota.save')}</Button>
        </>
      }
    >
      <form id={formId} className="u-display-grid_gap-12" onSubmit={(e) => { e.preventDefault(); void save() }} noValidate>
        <Input label={t('agents.quota.field.requests')} inputMode="numeric" autoComplete="off" value={requests} onChange={(e) => setRequests(e.target.value)} error={fieldErr(requests)} />
        <Input label={t('agents.quota.field.writes')} inputMode="numeric" autoComplete="off" value={writes} onChange={(e) => setWrites(e.target.value)} error={fieldErr(writes)} />
        <p id={helpId} className="subtle u-margin-0">{t('agents.quota.help')}</p>
        {error && <div className="sp-banner warn" role="alert"><span>{error}</span></div>}
      </form>
    </Modal>
  )
}

function TokenList({ agent }: { agent: AgentAccount }) {
  const { revokeToken, resumeToken, pauseToken } = useActions()
  const [revoking, setRevoking] = useState<AgentToken | null>(null)
  const [pausing, setPausing] = useState<AgentToken | null>(null)
  const [pauseReason, setPauseReason] = useState('')
  const [pauseErr, setPauseErr] = useState('')
  const [reason, setReason] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  if (agent.tokens.length === 0) return <p className="subtle u-margin-top-8">Token yok.</p>
  const pause = async () => {
    if (!pausing) return
    if (!pauseReason.trim()) return setPauseErr('Duraklatma gerekçesi gerekli.')
    setBusy(true)
    const r = await pauseToken(agent.id, pausing.id, pauseReason.trim())
    setBusy(false)
    if (!r.ok) return setPauseErr(r.reason)
    setPausing(null)
    setPauseReason('')
    setPauseErr('')
  }
  const revoke = async () => {
    if (!revoking) return
    if (!reason.trim()) return setErr('İptal gerekçesi gerekli.')
    setBusy(true)
    const r = await revokeToken(agent.id, revoking.id, reason.trim())
    setBusy(false)
    if (!r.ok) return setErr(r.reason)
    setRevoking(null)
    setReason('')
    setErr('')
  }
  return (
    <>
      <div className="u-overflow-auto">
        <table className="dash-mtx">
          <caption className="sr-only">{agent.displayName} token'ları</caption>
          <thead><tr><th scope="col">Token</th><th scope="col">Kapsam</th><th scope="col">Projeler</th><th scope="col">Bitiş</th><th scope="col">Son kullanım</th><th scope="col">Durum</th><th scope="col"><span className="sr-only">İşlem</span></th></tr></thead>
          <tbody>
            {agent.tokens.map((t) => {
              const st = tokenState(t)
              const legacy = isLegacyGateToken(agent.id, t)
              return (
                <tr key={t.id}>
                  <td><code>{t.prefix}…</code></td>
                  <td>{t.scopes.join(', ')}</td>
                  <td>{t.projects === '*' ? 'Tümü' : t.projects.length}</td>
                  <td>{fullDate(t.expiresAt)}</td>
                  <td>{t.lastUsedAt ? fullDate(t.lastUsedAt) : '-'}</td>
                  <td>
                    <Lozenge tone={st.tone}>{st.label}</Lozenge>
                    {legacy && <> <Lozenge tone="warn">Eski kapı yetkisi</Lozenge></>}
                  </td>
                  <td>
                    {legacy && t.pausedAt && <Button size="sm" disabled aria-label={`${t.prefix} yeniden etkinleştir`} aria-describedby={`tk-legacy-${t.id}`}>Yeniden etkinleştir</Button>}
                    {!legacy && !t.revokedAt && t.pausedAt && <Button size="sm" aria-label={`${t.prefix} devam ettir`} onClick={() => void resumeToken(agent.id, t.id)}>Devam</Button>}
                    {st.label === 'Etkin' && <Button size="sm" variant="danger" aria-label={`${t.prefix} duraklat`} onClick={() => { setPausing(t); setPauseReason(''); setPauseErr('') }}>Duraklat</Button>}
                    {!t.revokedAt && <Button size="sm" variant="danger" aria-label={`İptal et: ${t.prefix}`} onClick={() => { setRevoking(t); setReason(''); setErr('') }}>İptal</Button>}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      {agent.tokens.filter((t) => isLegacyGateToken(agent.id, t)).map((t) => (
        <p key={t.id} id={`tk-legacy-${t.id}`} className="sp-note">
          <code>{t.prefix}…</code>{' '}
          <span>{t.pausedAt ? 'Eski kapı yetkili token yeniden açılamaz. İptal edin ya da yeni token açın.' : 'Kapı yetkisi, token açılışından 90 gün sonra biter. Gerekmiyorsa iptal edin.'}</span>
        </p>
      ))}
      <Modal
        open={!!pausing}
        onClose={() => setPausing(null)}
        title="Token duraklatılsın mı?"
        footer={
          <>
            <Button variant="subtle" onClick={() => setPausing(null)}>Vazgeç</Button>
            <Button variant="danger" loading={busy} onClick={() => void pause()}>Duraklat</Button>
          </>
        }
      >
        <p className="subtle">Ajanın bir sonraki araç çağrısı 401 alır. "Devam" ile geri açılır.</p>
        <Textarea label="Gerekçe" required rows={3} value={pauseReason} onChange={(e) => setPauseReason(e.target.value)} error={pauseErr || undefined} />
      </Modal>
      <Modal
        open={!!revoking}
        onClose={() => setRevoking(null)}
        title="Token iptal edilsin mi?"
        footer={
          <>
            <Button variant="subtle" onClick={() => setRevoking(null)}>Vazgeç</Button>
            <Button variant="danger" loading={busy} onClick={() => void revoke()}>Tokenı iptal et</Button>
          </>
        }
      >
        <p className="subtle">Ajanın bir sonraki araç çağrısı 401 alır. Geri alınamaz; yeni token oluşturmanız gerekir.</p>
        <Textarea label="Gerekçe" required rows={3} value={reason} onChange={(e) => setReason(e.target.value)} error={err || undefined} />
      </Modal>
    </>
  )
}

/** Token oluşturma: kapsam + proje + süre → passkey → düz token yalnız bu pencerede bir kez gösterilir. */
export function TokenModal({ agent, onClose, onIssued }: { agent: AgentAccount; onClose: () => void; onIssued?: (r: { tokenId: string; token: string }) => void }) {
  const { createToken } = useActions()
  const projects = useAllProjects().data
  const [scopes, setScopes] = useState<Scope[]>(['read'])
  const [all, setAll] = useState(false)
  const [picked, setPicked] = useState<string[]>([])
  const [ttl, setTtl] = useState(String(TTL_DEFAULT))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [fieldErr, setFieldErr] = useState<{ field: 'scopes' | 'ttlDays'; key: CopyKey } | null>(null)
  const [scopesErr, setScopesErr] = useState('')
  const [issued, setIssued] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)

  const gateAgent = agent.id === AGENCY_GATE_AGENT_ID
  const applyTemplate = () => {
    setScopes([...(gateAgent ? AGENCY_GATE_SCOPES : WORKER_AGENT_SCOPES)])
    setScopesErr('')
    setFieldErr(null)
  }

  const toggle = <T,>(list: T[], v: T): T[] => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v])
  const days = Number(ttl)
  const valid = scopes.length > 0 && (all || picked.length > 0) && Number.isInteger(days) && days >= 1 && days <= TTL_MAX

  const submit = async () => {
    setBusy(true)
    setError('')
    setFieldErr(null)
    setScopesErr('')
    const r = await createToken(agent.id, { scopes, projects: all ? '*' : picked, ttlDays: days })
    setBusy(false)
    if (!r.ok) {
      // "Proje açma" metni kapı ajanına uymaz: onda bu kapsam hiç verilmez.
      const fe = gateAgent ? null : tokenFieldError(r, scopes)
      if (fe) return setFieldErr(fe)
      if (r.status === 422 && r.fields?.includes('scopes')) return setScopesErr(r.reason)
      return setError(r.reason)
    }
    setIssued(r.data.token)
    onIssued?.(r.data)
  }
  const close = () => {
    setIssued(null) // düz token bellekten düşer
    onClose()
  }

  if (issued) {
    return (
      <Modal open onClose={close} title="Token oluşturuldu" icon={ShieldAlert} size="md" footer={<Button variant="primary" onClick={close}>Kapat</Button>}>
        <div className="u-display-grid_gap-12">
          <div className="dash-warn" role="alert">
            <span>Bu token <b>yalnız şimdi</b> gösterilir; kapatınca bir daha görüntülenemez. Dosyaya yazın (Bağlanma sekmesi); sohbete, e-postaya ya da kabuk komutuna yapıştırmayın.</span>
          </div>
          <code className="ag-token" data-testid="plain-token">{issued}</code>
          <div>
            <Button
              onClick={async () => {
                const ok = await copyText(issued)
                setCopied(ok)
                pushFlag({ channel: ok ? 'basari' : 'hata', title: ok ? 'Token kopyalandı' : 'Kopyalanamadı', description: ok ? 'Panoda; dosyaya yapıştırdıktan sonra panoyu temizleyin.' : 'Metni elle seçip kopyalayın.' })
              }}
            >
              <Copy size={14} strokeWidth={1.75} aria-hidden="true" /> {copied ? 'Kopyalandı' : 'Kopyala'}
            </Button>
          </div>
        </div>
      </Modal>
    )
  }

  return (
    <Modal
      open
      onClose={busy ? () => undefined : onClose}
      title={`${agent.displayName}: token oluştur`}
      size="md"
      footer={
        <>
          <Button variant="subtle" onClick={onClose} disabled={busy}>Vazgeç</Button>
          <Button variant="primary" loading={busy} disabled={!valid} onClick={() => void submit()}>{error || fieldErr || scopesErr ? 'Yeniden dene' : 'Oluştur'}</Button>
        </>
      }
    >
      <div className="u-display-grid_gap-12">
        <div><Button size="sm" onClick={applyTemplate}>{gateAgent ? 'Kapı ajanı şablonu' : 'Çalışan ajan şablonu'}</Button></div>
        <fieldset className="qa-opts" aria-describedby={scopesErr ? 'tk-scopes-err' : undefined}>
          <legend className="qa-legend">Kapsam</legend>
          {SCOPES.filter((s) => gateAgent || !s.value.startsWith('gate:')).map((s) =>
            s.value === 'write:projects' ? (
              <div key={s.value}>
                <Checkbox
                  label={s.label}
                  checked={scopes.includes(s.value)}
                  aria-describedby={`tk-projects-help${fieldErr?.field === 'scopes' ? ' tk-projects-err' : ''}`}
                  onChange={() => setScopes((cur) => toggle(cur, s.value))}
                />
                <p id="tk-projects-help" className="subtle u-margin-0">{t('agents.token.scope.projects.help')}</p>
                {fieldErr?.field === 'scopes' && <p id="tk-projects-err" className="qa-error" role="alert">{t(fieldErr.key)}</p>}
              </div>
            ) : (
              <Checkbox key={s.value} label={s.label} checked={scopes.includes(s.value)} onChange={() => setScopes((cur) => toggle(cur, s.value))} />
            ),
          )}
          <p className="subtle u-margin-0">{gateAgent ? 'İş ve soru açar, yalnız kendi açtıklarını düzeltir.' : 'Kapı yetkileri yalnız agency-gate kimliğine verilir.'}</p>
          {scopesErr && <p id="tk-scopes-err" className="qa-error" role="alert">{scopesErr}</p>}
        </fieldset>
        <fieldset className="qa-opts">
          <legend className="qa-legend">Projeler</legend>
          <Radio name="tk-projects" label="Seçili projeler" checked={!all} onChange={() => setAll(false)} />
          <Radio name="tk-projects" label="Tüm projeler" checked={all} onChange={() => setAll(true)} />
          {!all && projects.map((p) => <Checkbox key={p.id} label={`${p.short} · ${p.title}`} checked={picked.includes(p.id)} onChange={() => setPicked((cur) => toggle(cur, p.id))} />)}
        </fieldset>
        <Select
          label="Süre"
          value={ttl}
          onChange={(e) => setTtl(e.target.value)}
          options={TTL_OPTIONS.map((d) => ({ value: String(d), label: `${d} gün${d === 365 ? ' (1 yıl)' : ''}${d === TTL_DEFAULT ? ' (varsayılan)' : ''}` }))}
          help={`En çok ${TTL_MAX} gün; süre dolunca token geçersiz olur.`}
          error={fieldErr?.field === 'ttlDays' ? t(fieldErr.key) : undefined}
        />
        {error && <div className="sp-banner warn" role="alert"><span>{error}</span></div>}
        <p className="sp-note u-margin-0">Token yalnız sizin oturumunuzla oluşturulur; ajan başka token üretemez.</p>
      </div>
    </Modal>
  )
}
