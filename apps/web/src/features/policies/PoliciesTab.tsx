import { useEffect, useState } from 'react'
import { KeyRound } from 'lucide-react'
import { Link } from 'react-router-dom'
import { DATA_SOURCE } from '../../repo'
import { Button, Card, EmptyState, Lozenge, Modal, Select, type LozengeTone, LoadingState } from '../../ui'
import { A11Y, t } from '../dashboard/copy'
import { policyApi, type PolicyApi, type PolicyKindT, type PolicyListT, type PolicyModeT, type PolicyT } from './policyApi'
import '../dashboard/dashboard.css'

const KIND_LABEL: Record<PolicyKindT, string> = {
  git_push: 'git push',
  git_merge: 'git merge',
  git_tag: 'git etiketi (tag)',
  deploy: 'Canlıya deploy',
  spec_sign: 'Spec imzası',
  external_message: 'Dış mesaj (e-posta, sohbet)',
  money: 'Para ve ödeme',
  permanent_delete: 'Kalıcı silme',
  dependency_add: 'Bağımlılık ekleme',
  prod_config_change: 'Canlı yapılandırma değişikliği',
  agent_project_create: t('policies.directCreate.row.label'),
}

const MODE_LABEL: Record<PolicyModeT, string> = { webauthn: 'Passkey ile onay (ek)', session: 'Oturum onayı', auto: 'Onay gerekmez' }
const MODE_HELP: Record<PolicyModeT, string> = {
  webauthn: 'İsteğe bağlı ek sıkılık: her seferinde passkey doğrulaması (kayıtlı passkey gerekir).',
  session: 'CEO oturumuyla onay (varsayılan); passkey sorulmaz.',
  auto: 'Ajan isteği onay beklemeden yürür.',
}
const MODE_TONE: Record<PolicyModeT, LozengeTone> = { webauthn: 'warn', session: 'def', auto: 'done' }
const RANK: Record<PolicyModeT, number> = { auto: 0, session: 1, webauthn: 2 }
const SOURCE_LABEL: Record<PolicyT['source'], string> = { default: 'Varsayılan', global: 'Genel ayar', project: 'Proje geçersiz kılması' }
const GLOBAL = ''
const DIRECT = 'agent_project_create'

/** Kipin ekranda görünen adı: doğrudan proje açma için açık/kapalı (spec-0011 §4), diğerleri için onay kipi. */
const modeText = (kind: PolicyKindT, m: PolicyModeT): string => (kind === DIRECT ? t(m === 'auto' ? 'policies.directCreate.mode.auto' : 'policies.directCreate.mode.gated') : MODE_LABEL[m])
const modeA11y = (m: PolicyModeT): string => A11Y[m === 'auto' ? 'policies.directCreate.mode.auto' : 'policies.directCreate.mode.gated']

export interface PolicyProject {
  id: string
  code: string
  title: string
}

/** Bu tür için seçilebilir kipler: alt sınırdan (en gevşek izinli kip) sıkı olanlar. */
const allowed = (p: PolicyT): PolicyModeT[] => (['webauthn', 'session', 'auto'] as const).filter((m) => RANK[m] >= RANK[p.floor])

/**
 * Ayarlar > Onay politikaları (WP-14, F-111): hangi eylem türü passkey / oturum onayı ister, hangisi onaysız geçer. Genel ayar ve proje
 * başına geçersiz kılma. Değiştirmek CEO oturumuyla yapılır (ADR-0008); passkey yalnız seçilirse zorunlu olur. Ajan yalnız okur.
 */
export function PoliciesTab({ api, projects = [] }: { api?: PolicyApi; projects?: PolicyProject[] }) {
  const a = api ?? (DATA_SOURCE === 'http' ? policyApi() : null)
  const [scope, setScope] = useState(GLOBAL)
  /** Yüklenen liste hangi kapsama ait (kapsam değişince eskisi gösterilmez). */
  const [loaded, setLoaded] = useState<{ scope: string; list: PolicyListT } | null>(null)
  const [error, setError] = useState('')
  const [edit, setEdit] = useState<PolicyT | null>(null)
  const [pick, setPick] = useState<PolicyModeT | 'inherit'>('session')
  const [busy, setBusy] = useState(false)
  const [dlgError, setDlgError] = useState('')
  const [done, setDone] = useState('')

  useEffect(() => {
    if (!a) return
    let live = true
    void a.list(scope || undefined).then((r) => {
      if (!live) return
      if (r.ok) {
        setError('')
        setLoaded({ scope, list: r.data })
      } else setError(r.reason)
    })
    return () => {
      live = false
    }
  }, [a, scope])

  if (!a) return <EmptyState title="Onay politikaları yalnız sunucu modunda" description="Bu sekme gerçek sunucuya bağlıyken çalışır." />
  if (error) return <div className="dash-warn" role="alert">{error}</div>
  const list = loaded?.scope === scope ? loaded.list : null
  if (!list) return <LoadingState />

  const proj = projects.find((p) => p.id === scope)
  const open = (p: PolicyT) => {
    setEdit(p)
    setPick(scope ? (p.projectMode ?? 'inherit') : (p.globalMode ?? p.defaultMode))
    setDlgError('')
    setDone('')
  }
  const save = async () => {
    if (!edit) return
    setBusy(true)
    setDlgError('')
    const r = await a.set(edit.kind, pick === 'inherit' ? null : pick, scope || undefined)
    setBusy(false)
    if (!r.ok) return setDlgError(r.reason)
    setLoaded({ scope, list: r.data })
    setDone(`${KIND_LABEL[edit.kind]}: ${pick === 'inherit' ? 'genel ayar geçerli' : modeText(edit.kind, pick)}.`)
    setEdit(null)
  }

  const modeOptions: Array<{ value: string; label: string }> = [
    ...(scope ? [{ value: 'inherit', label: 'Genel ayarı devral' }] : []),
    ...(edit
      ? allowed(edit)
          .filter((m) => edit.kind !== DIRECT || m !== 'webauthn')
          .map((m) => ({ value: m, label: edit.kind === DIRECT ? modeText(edit.kind, m) : `${MODE_LABEL[m]}: ${MODE_HELP[m]}` }))
      : []),
  ]

  return (
    <div className="dash-grid">
      <p className="subtle u-margin-0">
        Hangi eylemin oturum onayı (varsayılan), ek passkey ya da hiç onay istemeyeceğini yalnız siz belirlersiniz; ajan politikayı okuyabilir ama değiştiremez ve hiçbir koşulda imzalayamaz/onaylayamaz. Her değişiklik denetim kaydına yazılır. Bekleyen onaylar: <Link to="/onaylar">Onaylar</Link>.
      </p>
      <Select
        label="Kapsam"
        value={scope}
        onChange={(e) => setScope(e.target.value)}
        options={[{ value: GLOBAL, label: 'Tüm projeler (genel)' }, ...projects.map((p) => ({ value: p.id, label: `${p.code} · ${p.title}` }))]}
      />
      {done && <div role="status" className="subtle">{done}</div>}
      <Card aria-labelledby="pol-h">
        <h2 id="pol-h" className="dash-card-h u-font-size-14">Onay politikaları {proj ? `(${proj.code})` : '(genel)'}</h2>
        <ul className="dash-list" aria-label="Onay politikaları">
          {list.items.map((p) => (
            <li key={p.kind}>
              <div className="t">
                {KIND_LABEL[p.kind]}
                <div className="m">
                  {SOURCE_LABEL[p.source]}
                  {p.kind === DIRECT ? '' : p.immutable ? ' · alt sınır: değiştirilemez' : ` · en gevşek izinli: ${MODE_LABEL[p.floor]}`}
                </div>
                {p.kind === DIRECT && scope && <div className="m" id="pol-direct-ro">{t('policies.directCreate.scope.readonly')}</div>}
              </div>
              <Lozenge tone={MODE_TONE[p.mode]}>{p.kind === DIRECT ? <><span aria-hidden="true">{modeText(p.kind, p.mode)}</span><span className="sr-only">{modeA11y(p.mode)}</span></> : MODE_LABEL[p.mode]}</Lozenge>
              {p.kind === DIRECT && scope ? (
                <Button size="sm" variant="subtle" disabled aria-describedby="pol-direct-ro" aria-label={`Değiştir: ${KIND_LABEL[p.kind]}`}>Değiştir</Button>
              ) : p.immutable ? (
                <Lozenge tone="def">değiştirilemez</Lozenge>
              ) : (
                <Button size="sm" variant="subtle" aria-label={`Değiştir: ${KIND_LABEL[p.kind]}`} onClick={() => open(p)}>Değiştir</Button>
              )}
            </li>
          ))}
        </ul>
      </Card>
      <Modal
        open={edit !== null}
        onClose={() => setEdit(null)}
        title={edit ? `Politika: ${KIND_LABEL[edit.kind]}` : 'Politika'}
        size="sm"
        icon={KeyRound}
        footer={
          <>
            <Button variant="subtle" onClick={() => setEdit(null)}>Vazgeç</Button>
            <Button variant="primary" onClick={() => void save()} disabled={busy}>Kaydet</Button>
          </>
        }
      >
        {edit && (
          <div className="u-display-grid_gap-12">
            <p className="subtle u-margin-0">
              {proj ? `${proj.code} projesi için` : 'Tüm projeler için'} bu eylemin onay kipini seçin. Kaydetmek oturumunuzla yapılır.
            </p>
            <Select label="Onay kipi" value={pick} onChange={(e) => setPick(e.target.value as PolicyModeT | 'inherit')} options={modeOptions} />
            {dlgError && <p className="qa-error" role="alert">{dlgError}</p>}
          </div>
        )}
      </Modal>
    </div>
  )
}
