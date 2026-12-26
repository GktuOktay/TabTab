import { useCallback, useEffect, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { Archive, PartyPopper, Smile, UserRound } from 'lucide-react'
import { useSession } from '../../data'
import { Card } from '../../ui'
import { RecoveryKey } from '../auth/RecoveryKey'
import { RK } from '../auth/loginCopy'
import { useDocumentTitle } from '../../app/useDocumentTitle'
import { AgentPanel } from './AgentPanel'
import { DonePanel, NextStepsPanel } from './CorePanels'
import { AdminPanel, BackupPanel, EnvPanel, NotifyPanel, ProjectPanel, RunnerPanel, WelcomePanel, type Ctx } from './panels'
import { SetupPage } from './Shell'
import { markSetupDone, useSetupStatus } from './Shell.lib'
import { loadState } from './loadState'
import { Stepper, type StepperItem } from './art'
import type { SetupApi, SetupStepId } from './setupApi'
import { CORE_FLOW, FOLLOW_UP, NEXT_URL, STEPS, type ScreenKey } from './setupText'

const SCREENS: ScreenKey[] = [...CORE_FLOW, 'sonraki', ...FOLLOW_UP]
const isScreen = (v: string | null): v is ScreenKey => v !== null && (SCREENS as string[]).includes(v)

const CORE_ITEMS: StepperItem[] = [
  { key: 'hos', label: 'Merhaba', Icon: Smile },
  { key: 'admin', label: 'Hesap', Icon: UserRound },
  { key: 'yedek', label: 'Yedek', Icon: Archive },
  { key: 'bitti', label: 'Hazır', Icon: PartyPopper },
]

const nextOf = (from: ScreenKey): ScreenKey => (from === 'admin' ? 'yedek' : from === 'yedek' ? 'bitti' : 'sonraki')
const prevOf = (from: ScreenKey): ScreenKey => (from === 'admin' ? 'hos' : from === 'yedek' ? 'admin' : 'sonraki')

/**
 * İlk kurulum sihirbazı (/baslangic). Çekirdek akış yalnız: karşılama → süper admin → (isteğe bağlı) yedek bilgisi → bitti.
 * Gerisi (proje, Claude, bildirim, ortam, runner) "Sonraki adımlar" kartlarından açılan isteğe bağlı sihirbazlardır;
 * veri aktarımı ve Penpot kendi rotalarında (`/baslangic/aktarim`, `/baslangic/penpot`).
 * Oturum gerektirmez: süper admin oluşturulana kadar sunucu durumu kimliksiz verir (ADR-0008).
 */
export function SetupWizard({ api: apiProp }: { api?: SetupApi }) {
  const { status: auth, refresh } = useSession()
  const authed = auth === 'authenticated'
  const nav = useNavigate()
  const [params, setParams] = useSearchParams()
  const { api, st, setSt, loadErr, load } = useSetupStatus(apiProp, authed)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  // Yalnız bellekte; devam düğmesine dek hiçbir kapı ya da durum okuması bu ekranın yerine geçmez (spec-0025 REQ-15).
  const [recoveryKey, setRecoveryKey] = useState<string | null>(null)

  const wanted = params.get('s')
  const locked = st?.phase !== 'ready' || !authed
  const firstOpen: ScreenKey = !st || locked ? 'hos' : st.steps.find((s) => s.id === 'yedek')?.status === 'pending' ? 'yedek' : st.steps.find((s) => s.id === 'bitti')?.status === 'pending' ? 'bitti' : 'sonraki'
  const requested: ScreenKey = isScreen(wanted) ? wanted : firstOpen
  // Süper admin yokken yalnız karşılama ve admin ekranı açık.
  const current: ScreenKey = locked && requested !== 'hos' && requested !== 'admin' ? 'hos' : requested
  const go = useCallback((id: ScreenKey) => { setError(''); setParams({ s: id }, { replace: false }) }, [setParams])
  // Ekran değişince başlığa odak (ekran okuyucu ve klavye).
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { document.getElementById('sw-h')?.focus() }, [current, st === null])

  useDocumentTitle('Başlangıç')

  const keyDone = async (): Promise<void> => {
    refresh()
    await load()
    go('yedek')
    setRecoveryKey(null)
  }
  if (recoveryKey !== null)
    return (
      <SetupPage animate>
        <Stepper items={CORE_ITEMS} current="admin" label="Kurulum ilerlemesi" />
        <Card className="sw-frame">
          <RecoveryKey recoveryKey={recoveryKey} continueLabel={RK.continue} onDone={() => void keyDone()} />
        </Card>
      </SetupPage>
    )

  const gate = loadState(st, loadErr, () => void load(), '/baslangic')
  if (gate || !st) return gate

  const core = (CORE_FLOW as readonly string[]).includes(current)
  const hasStep = current !== 'hos' && current !== 'sonraki'
  const step = hasStep ? st.steps.find((s) => s.id === (current as SetupStepId)) : undefined

  const after = (r: Awaited<ReturnType<SetupApi['complete']>>, from: ScreenKey): void => {
    if (!r.ok) return setError(r.reason)
    setSt(r.data)
    setError('')
    if (r.data.complete) markSetupDone()
    go(nextOf(from))
  }
  const ctx: Ctx | null = step
    ? {
        api,
        status: st,
        step,
        authed,
        busy,
        error,
        hasPrev: true,
        back: () => go(prevOf(current)),
        async reload() {
          await load()
        },
        async complete() {
          if (step.status !== 'pending') return go(nextOf(current))
          setBusy(true)
          const r = await api.complete(step.id)
          setBusy(false)
          after(r, current)
        },
        async skip() {
          setBusy(true)
          const r = await api.skip(step.id)
          setBusy(false)
          after(r, current)
        },
        async saveData(data) {
          const r = await api.saveData(step.id, data)
          if (!r.ok) {
            setError(r.reason)
            return false
          }
          setError('')
          setSt(r.data)
          return true
        },
      }
    : null

  /** "bitti"yi kapatır (bir kez), sonra istenen yere gider. */
  const finish = async (to: 'next' | 'dash') => {
    const bitti = st.steps.find((s) => s.id === 'bitti')
    setBusy(true)
    const r = bitti?.status === 'done' ? null : await api.complete('bitti')
    setBusy(false)
    if (r && !r.ok) return setError(r.reason)
    if (r?.ok) setSt(r.data)
    markSetupDone()
    if (to === 'next') go('sonraki')
    else nav('/')
  }

  const panel = (() => {
    switch (current) {
      case 'hos': return <WelcomePanel onStart={() => go('admin')} />
      case 'admin': return <AdminPanel ctx={ctx!} onKey={setRecoveryKey} />
      case 'yedek': return <BackupPanel ctx={ctx!} />
      case 'bitti': return <DonePanel status={st} busy={busy} error={error} onNext={() => void finish('next')} onFinish={() => void finish('dash')} />
      case 'sonraki': return <NextStepsPanel status={st} busy={busy} onFinish={() => void finish('dash')} />
      case 'proje': return <ProjectPanel ctx={ctx!} />
      case 'ajan': return <AgentPanel ctx={ctx!} />
      case 'bildirim': return <NotifyPanel ctx={ctx!} />
      case 'ortam': return <EnvPanel ctx={ctx!} />
      case 'runner': return <RunnerPanel ctx={ctx!} />
    }
  })()

  return (
    <SetupPage animate {...(core || current === 'sonraki' ? {} : { back: { to: NEXT_URL, label: 'Sonraki adımlar' } })}>
      {core && <Stepper items={CORE_ITEMS} current={current} label="Kurulum ilerlemesi" />}
      {!core && current !== 'sonraki' && <p className="sw-crumb subtle">Sonraki adımlar &rsaquo; {STEPS[current as SetupStepId].short}</p>}
      {panel}
    </SetupPage>
  )
}
