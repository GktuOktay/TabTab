import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Lock, Pause, Play } from 'lucide-react'
import { useCustomerView } from '../../data'
import type { AgentDeskInfo, AgentTokenStateT, AgentWorkStatusT, IssueClaimInfo, WaitingItemInfo } from '../../repo'
import { Avatar, Button, buttonClass, Card, EmptyState, Input, Lozenge, Modal, PageHeader, RelativeTime, Skeleton, Textarea, pushFlag, type LozengeTone } from '../../ui'
import { RunnerCard } from './RunnerCard'
import { useAgentDesk, useAgentWorkActions, useAgentWorkSettings } from './agentWorkHooks'
import './work.css'
import { PageGuideButton } from '../tour/PageGuideButton'

// Ajanlar (http modu, WP-4; F-64, F-102, F-103): ajan başına durum, alınan iş (kilit), CEO'yu bekleyenler, son etkinlik, token durumu.
// Ajanlar işi MCP `claim_issue` ile kendisi alır; CEO yalnız izler, duraklatır, takılan kilidi zorla bırakır ve ayarı yönetir.
// Serbest metin (iş/soru başlığı) düz metin olarak çizilir.

const STATUS: Record<AgentWorkStatusT, { label: string; tone: LozengeTone }> = {
  aktif: { label: 'Aktif', tone: 'prog' },
  bekliyor: { label: 'Bekliyor', tone: 'def' },
  takildi: { label: 'Takıldı', tone: 'err' },
  duraklatildi: { label: 'Duraklatıldı', tone: 'warn' },
}
const TOKEN: Record<AgentTokenStateT, { label: string; tone: LozengeTone }> = {
  yok: { label: 'Token yok', tone: 'warn' },
  gecerli: { label: 'Geçerli', tone: 'done' },
  bitiyor: { label: 'Yakında bitiyor', tone: 'warn' },
  duraklatildi: { label: 'Duraklatıldı', tone: 'warn' },
  iptal: { label: 'İptal edildi', tone: 'err' },
  'suresi-doldu': { label: 'Süresi doldu', tone: 'err' },
}
const WAIT_LABEL: Record<WaitingItemInfo['kind'], string> = { question: 'Soru', approval: 'Onay', signature: 'İmza' }
const waitPath = (w: WaitingItemInfo): string => (w.kind === 'question' ? `/sorular/${w.id}` : w.kind === 'approval' ? '/onaylar' : `/specler/${w.id}`)
const initials = (s: string): string => s.split(/[-\s]+/).filter(Boolean).slice(0, 2).map((x) => x[0]!.toUpperCase()).join('') || '?'

export function AgentsHttpPage() {
  const customerView = useCustomerView()
  return (
    <>
      <PageHeader meta={<PageGuideButton id="ajanlar" />} crumbs={[{ label: 'Çalışma' }, { label: 'Ajanlar' }]} title="Ajanlar" description="Ajanlar işi kendisi alır: Yapılacak'taki uygun işe kilit koyar, bitince bırakır. Burası canlı izleme ve müdahale ekranıdır." actions={!customerView && <Link className={buttonClass({ variant: 'link' })} to="/ajanlar/karne">Ajan karnesi</Link>} />
      {customerView ? <EmptyState title="Ajan ekranı müşteri görünümünde gizli" description="Müşteri görünümünü kapatınca ajan masası görünür." /> : <Content />}
    </>
  )
}

function Content() {
  const { data, status, error } = useAgentDesk()
  const [releasing, setReleasing] = useState<IssueClaimInfo | null>(null)
  if (status === 'pending') return <Skeleton />
  if (status === 'error') return <div className="dash-warn" role="alert">{error instanceof Error ? error.message : 'Ajanlar yüklenemedi.'}</div>
  const agents = data
  return (
    <>
      {agents.length === 0 ? (
        <EmptyState title="Henüz ajan yok" description="Ayarlar > Ajanlar'dan ajan ve token oluşturun; ajan bağlanınca burada görünür." action={<Link className={buttonClass({ variant: 'primary' })} to="/ayarlar">Ayarlar</Link>} />
      ) : (
        <div className="wk-agents" role="list" aria-label="Ajan masası">
          {agents.map((a) => (
            <AgentCard key={a.agentId} a={a} onRelease={setReleasing} />
          ))}
        </div>
      )}
      <IntakeSettings />
      <RunnerCard />
      <ReleaseModal claim={releasing} onClose={() => setReleasing(null)} />
    </>
  )
}

function AgentCard({ a, onRelease }: { a: AgentDeskInfo; onRelease: (c: IssueClaimInfo) => void }) {
  const { setPaused } = useAgentWorkActions()
  const st = STATUS[a.status]
  const tk = TOKEN[a.token.state]
  const paused = a.status === 'duraklatildi'
  const toggle = () =>
    setPaused.mutate({ agentId: a.agentId, paused: !paused }, { onError: (e) => pushFlag({ channel: 'hata', title: 'İşlem yapılamadı', description: e instanceof Error ? e.message : '' }) })
  return (
    <Card className="wk-agent" role="listitem" aria-label={`Ajan ${a.displayName}`}>
      <div className="wk-agent-head">
        <Avatar label={initials(a.displayName)} title={a.displayName} />
        <div className="u-flex-1_min-width-0">
          <strong>{a.displayName}</strong>
          <div className="wk-note">{a.agentId}</div>
        </div>
        <Lozenge tone={st.tone}>{st.label}</Lozenge>
      </div>
      <dl className="wk-dl">
        <dt>Aldığı iş</dt>
        <dd>
          {a.claims.length === 0 ? (
            '—'
          ) : (
            a.claims.map((c) => (
              <div key={c.id} className="wk-cur">
                <Lock size={13} strokeWidth={1.75} aria-hidden="true" />{' '}
                <Link to={`/isler/${c.issueId}`}>
                  {c.issueKey} · {c.untrusted.title}
                </Link>
                <div className="wk-note">
                  Kira <RelativeTime value={c.expiresAt} /> · son sinyal <RelativeTime value={c.heartbeatAt} />
                </div>
                <Button size="sm" variant="subtle" onClick={() => onRelease(c)} aria-label={`${c.issueKey} kilidini bırak`}>
                  Kilidi bırak
                </Button>
              </div>
            ))
          )}
        </dd>
        <dt>CEO'yu bekliyor</dt>
        <dd>
          {a.waiting.length === 0 ? (
            '—'
          ) : (
            <ul className="wk-notes u-margin-0">
              {a.waiting.map((w) => (
                <li key={`${w.kind}:${w.id}`}>
                  {WAIT_LABEL[w.kind]}: <Link to={waitPath(w)}>{w.key} · {w.untrusted.title}</Link>
                </li>
              ))}
            </ul>
          )}
        </dd>
        <dt>Son etkinlik</dt>
        <dd>{a.lastActivityAt ? <RelativeTime value={a.lastActivityAt} /> : 'Henüz yok'}</dd>
        <dt>Token</dt>
        <dd>
          <Lozenge tone={tk.tone}>{tk.label}</Lozenge>
          {a.token.expiresAt && a.token.state !== 'iptal' && (
            <span className="wk-note">
              {' '}
              bitiş <RelativeTime value={a.token.expiresAt} />
            </span>
          )}
        </dd>
      </dl>
      <Button size="sm" onClick={toggle} loading={setPaused.isPending} aria-label={`${a.displayName} ${paused ? 'devam ettir' : 'duraklat'}`}>
        {paused ? <Play size={14} strokeWidth={1.75} aria-hidden="true" /> : <Pause size={14} strokeWidth={1.75} aria-hidden="true" />} {paused ? 'Devam' : 'Duraklat'}
      </Button>
    </Card>
  )
}

function ReleaseModal({ claim, onClose }: { claim: IssueClaimInfo | null; onClose: () => void }) {
  const { forceRelease } = useAgentWorkActions()
  const [reason, setReason] = useState('')
  const [err, setErr] = useState('')
  const close = () => {
    setReason('')
    setErr('')
    onClose()
  }
  const go = () => {
    if (!claim) return
    if (!reason.trim()) return setErr('Gerekçe gerekli.')
    forceRelease.mutate({ claimId: claim.id, reason: reason.trim() }, { onSuccess: close, onError: (e) => setErr(e instanceof Error ? e.message : 'Bırakılamadı.') })
  }
  return (
    <Modal
      open={!!claim}
      onClose={close}
      title="Kilit bırakılsın mı?"
      footer={
        <>
          <Button variant="subtle" onClick={close}>Vazgeç</Button>
          <Button variant="danger" loading={forceRelease.isPending} onClick={go}>Kilidi bırak</Button>
        </>
      }
    >
      <p className="subtle">{claim?.issueKey} işi {claim?.agentId} ajanından alınır ve başka ajan alabilir. Gerekçe denetime yazılır.</p>
      <Textarea label="Gerekçe" required rows={3} value={reason} onChange={(e) => setReason(e.target.value)} error={err || undefined} />
    </Modal>
  )
}

function IntakeSettings() {
  const { data } = useAgentWorkSettings()
  const { updateSettings } = useAgentWorkActions()
  const [max, setMax] = useState<string | null>(null)
  const [err, setErr] = useState('')
  if (!data) return null
  const value = max ?? String(data.maxActiveClaims)
  const save = () => {
    const n = Number(value)
    if (!Number.isInteger(n) || n < 1 || n > 10) return setErr('1 ile 10 arasında bir sayı girin.')
    setErr('')
    updateSettings.mutate({ maxActiveClaims: n }, { onSuccess: () => setMax(null), onError: (e) => setErr(e instanceof Error ? e.message : 'Kaydedilemedi.') })
  }
  return (
    <Card className="u-margin-top-16" aria-label="İş alım ayarı">
      <h2 className="dash-card-h u-font-size-14">İş alım ayarı</h2>
      <p className="wk-note">Bir iş aynı anda yalnız bir ajanda kilitlidir. Kilit {Math.round(data.defaultTtlSeconds / 60)} dakikalık kiradır; ajan sinyal vermezse düşer ve iş başkasına açılır.</p>
      <form className="wk-bar" onSubmit={(e) => { e.preventDefault(); save() }} noValidate>
        <Input label="Ajan başına eşzamanlı iş" type="number" min={1} max={10} value={value} onChange={(e) => setMax(e.target.value)} error={err || undefined} />
        <Button type="submit" loading={updateSettings.isPending}>Kaydet</Button>
      </form>
    </Card>
  )
}
