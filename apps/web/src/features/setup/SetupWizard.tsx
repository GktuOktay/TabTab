import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Navigate, useNavigate, useSearchParams } from 'react-router-dom'
import { Check, Lock } from 'lucide-react'
import { DATA_SOURCE } from '../../repo'
import { useSession } from '../../data'
import { TabTabMark } from '../../app/TabTabMark'
import { THEME_LABEL, usePreferences, type Theme } from '../../app/preferences'
import { Button, Segmented } from '../../ui'
import { dyn } from '../../ui/dyn'
import { createMockSetupApi, setupApi, type SetupApi, type SetupStatusT, type SetupStepId } from './setupApi'
import { AdminPanel, AgentPanel, BackupPanel, DonePanel, EnvPanel, ImportPanel, NotifyPanel, PenpotPanel, ProjectPanel, RunnerPanel, type Ctx } from './panels'
import { SETUP_DONE_KEY, STEPS, STEP_ORDER } from './setupText'
import './setup.css'

const isStep = (v: string | null): v is SetupStepId => v !== null && (STEP_ORDER as string[]).includes(v)

let mockApi: SetupApi | undefined
const defaultApi = (): SetupApi => (DATA_SOURCE === 'http' ? setupApi() : (mockApi ??= createMockSetupApi()))

/**
 * İlk kurulum sihirbazı (/baslangic). Oturum gerektirmez: süper admin oluşturulana kadar sunucu durumu kimliksiz verir (ADR-0008).
 * Gerekli adımlar bitene kadar uygulama buraya yönlendirir; sonra "Ayarlar > Kurulum" kartından sürdürülür.
 */
export function SetupWizard({ api: apiProp }: { api?: SetupApi }) {
  const api = useMemo(() => apiProp ?? defaultApi(), [apiProp])
  const { status: auth } = useSession()
  const authed = auth === 'authenticated'
  const nav = useNavigate()
  const [params, setParams] = useSearchParams()
  const { theme, setTheme } = usePreferences()
  const [st, setSt] = useState<SetupStatusT | null>(null)
  const [loadErr, setLoadErr] = useState<{ code: string; reason: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const headRef = useRef<HTMLDivElement>(null)

  const load = useCallback(async (): Promise<SetupStatusT | null> => {
    const r = await api.status()
    if (!r.ok) {
      setLoadErr({ code: r.code, reason: r.reason })
      return null
    }
    setLoadErr(null)
    setSt(r.data)
    if (r.data.complete) {
      try {
        localStorage.setItem(SETUP_DONE_KEY, '1')
      } catch {
        /* depolama kapalı */
      }
    }
    return r.data
  }, [api])
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { void load() }, [load, authed])

  const wanted = params.get('s')
  const current: SetupStepId = isStep(wanted) ? wanted : (st?.nextStep ?? 'bitti')
  const idx = STEP_ORDER.indexOf(current)
  const go = useCallback((id: SetupStepId) => setParams({ s: id }, { replace: false }), [setParams])
  // Adım değişince başlığa odak (ekran okuyucu ve klavye).
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { document.getElementById('sw-h')?.focus() }, [current, st === null])

  if (loadErr) {
    if (loadErr.code === 'unauthenticated') return <Navigate replace to="/giris" state={{ from: '/baslangic' }} />
    return (
      <main className="sw-page"><div className="sw-error" role="alert">{loadErr.reason} <Button size="sm" onClick={() => void load()}>Yeniden dene</Button></div></main>
    )
  }
  if (!st) return <main className="sw-page"><p role="status" className="subtle">Kurulum durumu okunuyor…</p></main>

  const step = st.steps.find((s) => s.id === current)!
  const pre = st.phase === 'pre-admin'
  // Süper admin oluşana kadar yalnız ilk adım açık; oturum yoksa (admin var ama giriş yok) 401 zaten girişe atar.
  const locked = (id: SetupStepId): boolean => (pre || !authed) && STEP_ORDER.indexOf(id) > 0

  const nextId = (from: SetupStepId): SetupStepId => STEP_ORDER[Math.min(STEP_ORDER.indexOf(from) + 1, STEP_ORDER.length - 1)]!
  const after = (r: Awaited<ReturnType<SetupApi['complete']>>, from: SetupStepId): boolean => {
    if (!r.ok) {
      setError(r.reason)
      return false
    }
    setSt(r.data)
    setError('')
    if (r.data.complete) {
      try {
        localStorage.setItem(SETUP_DONE_KEY, '1')
      } catch {
        /* depolama kapalı */
      }
    }
    go(nextId(from))
    return true
  }
  const ctx: Ctx = {
    api,
    status: st,
    step,
    authed,
    busy,
    error,
    hasPrev: idx > 0,
    back: () => go(STEP_ORDER[Math.max(idx - 1, 0)]!),
    async reload() {
      await load()
    },
    async complete() {
      if (step.status !== 'pending') return go(nextId(current))
      setBusy(true)
      const r = await api.complete(current)
      setBusy(false)
      after(r, current)
    },
    async skip() {
      setBusy(true)
      const r = await api.skip(current)
      setBusy(false)
      after(r, current)
    },
    async saveData(data) {
      const r = await api.saveData(current, data)
      if (!r.ok) {
        setError(r.reason)
        return false
      }
      setError('')
      setSt(r.data)
      return true
    },
  }

  const finish = async () => {
    setBusy(true)
    const r = step.status === 'done' ? null : await api.complete('bitti')
    setBusy(false)
    if (r && !r.ok) return setError(r.reason)
    try {
      localStorage.setItem(SETUP_DONE_KEY, '1')
    } catch {
      /* depolama kapalı */
    }
    nav('/')
  }

  const panel = (() => {
    switch (current) {
      case 'admin': return <AdminPanel ctx={ctx} />
      case 'ortam': return <EnvPanel ctx={ctx} />
      case 'yedek': return <BackupPanel ctx={ctx} />
      case 'proje': return <ProjectPanel ctx={ctx} />
      case 'ajan': return <AgentPanel ctx={ctx} />
      case 'bildirim': return <NotifyPanel ctx={ctx} />
      case 'aktarim': return <ImportPanel ctx={ctx} />
      case 'penpot': return <PenpotPanel ctx={ctx} />
      case 'runner': return <RunnerPanel ctx={ctx} />
      case 'bitti': return <DonePanel ctx={ctx} onFinish={() => void finish()} />
    }
  })()

  return (
    <div className="sw-page">
      <header className="sw-top" ref={headRef}>
        <div className="sw-brand"><TabTabMark size={20} /> TabTab <span className="subtle">Kurulum</span></div>
        <div className="sw-progress" role="group" aria-label="Kurulum ilerlemesi">
          <div className="dash-bar" aria-hidden="true"><i className="dv-w" ref={dyn({ '--dv-w': `${st.percent}%` })} /></div>
          <span>Kurulum %{st.percent}</span>
        </div>
        <Segmented<Theme> aria-label="Tema" value={theme} onChange={setTheme} options={(['light', 'system', 'dark'] as Theme[]).map((v) => ({ value: v, label: THEME_LABEL[v] }))} />
      </header>
      <div className="sw-layout">
        <nav className="sw-nav" aria-label="Kurulum adımları">
          <ol>
            {STEP_ORDER.map((id, i) => {
              const s = st.steps.find((x) => x.id === id)!
              const lock = locked(id)
              return (
                <li key={id}>
                  <button type="button" className={`sw-nav-item${id === current ? ' cur' : ''}`} aria-current={id === current ? 'step' : undefined} disabled={lock} onClick={() => go(id)}>
                    <span className={`sw-dot ${s.status}`} aria-hidden="true">{lock ? <Lock size={11} /> : s.status === 'done' ? <Check size={12} strokeWidth={2.5} /> : i + 1}</span>
                    <span className="sw-nav-t">{STEPS[id].short}{s.required ? '' : <span className="sw-opt"> (isteğe bağlı)</span>}</span>
                    <span className="sr-only">{s.status === 'done' ? ', tamamlandı' : s.status === 'skipped' ? ', atlandı' : lock ? ', kilitli' : ''}</span>
                  </button>
                </li>
              )
            })}
          </ol>
        </nav>
        <main className="sw-main">{panel}</main>
      </div>
    </div>
  )
}
