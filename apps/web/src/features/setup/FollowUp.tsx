import { useEffect, useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import type { LucideIcon } from 'lucide-react'
import { useSession } from '../../data'
import { Button, Card, Lozenge } from '../../ui'
import { Confetti, DoneBadge, Stepper, type StepperItem } from './art'
import { SetupPage } from './Shell'
import { markSetupDone, useSetupStatus } from './Shell.lib'
import { loadState } from './loadState'
import type { SetupApi, SetupStatusT, SetupStepId, SetupStepT } from './setupApi'
import { NEXT_URL } from './setupText'

/** Ayrı rotadaki isteğe bağlı sihirbazların ortak iskeleti (veri aktarımı, Penpot): durum yükleme, adım ilerlemesi, bitirme/atlama. */
export interface FollowUpCtx {
  api: SetupApi
  status: SetupStatusT
  step: SetupStepT
  authed: boolean
  error: string
  setError(e: string): void
  saveData(data: Record<string, string | number | boolean>): Promise<boolean>
  /** Sunucuda doğrulayıp adımı tamamlar ve "Sonraki adımlar"a döner. */
  finish(): Promise<void>
  /** Şimdilik atlar ve "Sonraki adımlar"a döner. */
  skip(): Promise<void>
}

export function FollowUpWizard({ api: apiProp, stepId, from, items, title, render }: { api?: SetupApi; stepId: SetupStepId; from: string; items: StepperItem[]; title: string; render(key: string, c: FollowUpCtx): { art?: ReactNode; body: ReactNode; canNext?: boolean; nextLabel?: string } }) {
  const { status: auth } = useSession()
  const authed = auth === 'authenticated'
  const nav = useNavigate()
  const { api, st, setSt, loadErr, load } = useSetupStatus(apiProp, authed)
  const [idx, setIdx] = useState(0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const loading = st === null
  useEffect(() => { document.getElementById('sw-h')?.focus() }, [idx, loading])
  const gate = loadState(st, loadErr, () => void load(), from)
  if (gate || !st) return gate
  const step = st.steps.find((s) => s.id === stepId)!
  const last = idx === items.length - 1
  const key = items[idx]!.key

  const ctx: FollowUpCtx = {
    api,
    status: st,
    step,
    authed,
    error,
    setError,
    async saveData(data) {
      const r = await api.saveData(stepId, data)
      if (!r.ok) {
        setError(r.reason)
        return false
      }
      setError('')
      setSt(r.data)
      return true
    },
    async finish() {
      setBusy(true)
      const r = step.status === 'done' ? null : await api.complete(stepId)
      setBusy(false)
      if (r && !r.ok) return setError(r.reason)
      if (r?.ok) {
        setSt(r.data)
        if (r.data.complete) markSetupDone()
      }
      nav(NEXT_URL)
    },
    async skip() {
      setBusy(true)
      const r = step.status === 'pending' ? await api.skip(stepId) : null
      setBusy(false)
      if (r && !r.ok) return setError(r.reason)
      nav(NEXT_URL)
    },
  }
  const v = render(key, ctx)
  return (
    <SetupPage animate back={{ to: NEXT_URL, label: 'Sonraki adımlar' }}>
      <Stepper items={items} current={key} label={`${title} ilerlemesi`} />
      <Card aria-labelledby="sw-h" className={`sw-frame${last ? ' sw-done' : ''}`}>
        {last && <><Confetti /><DoneBadge /></>}
        <div className="sw-frame-head">
          <span className="sw-head-ic" aria-hidden="true">{(() => { const I: LucideIcon = items[idx]!.Icon; return <I size={20} strokeWidth={1.75} /> })()}</span>
          <h2 id="sw-h" className="sw-title" tabIndex={-1}>{items[idx]!.label}</h2>
          <Lozenge>İsteğe bağlı</Lozenge>
          {step.status === 'done' && <Lozenge tone="done">Tamamlandı</Lozenge>}
        </div>
        {v.art && <div className="sw-art-wrap">{v.art}</div>}
        <div className="sw-body">{v.body}</div>
        {error && <p className="auth-error" role="alert">{error}</p>}
        <div className="sw-actions">
          {idx > 0 && <Button variant="subtle" onClick={() => { setError(''); setIdx(idx - 1) }}>Geri</Button>}
          <span className="sw-spacer" />
          {step.status === 'pending' && <Button variant="subtle" disabled={busy} onClick={() => void ctx.skip()}>Şimdilik atla</Button>}
          {last ? (
            <Button variant="primary" loading={busy} onClick={() => void ctx.finish()}>Bitir ve Sonraki adımlara dön</Button>
          ) : (
            <Button variant="primary" disabled={v.canNext === false} onClick={() => { setError(''); setIdx(idx + 1) }}>{v.nextLabel ?? 'İleri'}</Button>
          )}
        </div>
      </Card>
    </SetupPage>
  )
}
