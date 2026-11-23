import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { Link, Navigate } from 'react-router-dom'
import { ArrowLeft } from 'lucide-react'
import { DATA_SOURCE } from '../../repo'
import { TabTabMark } from '../../app/TabTabMark'
import { THEME_LABEL, usePreferences, type Theme } from '../../app/preferences'
import { Button, Segmented } from '../../ui'
import { createMockSetupApi, setupApi, type SetupApi, type SetupStatusT } from './setupApi'
import { NEXT_URL, SETUP_DONE_KEY } from './setupText'
import './setup.css'

let mockApi: SetupApi | undefined
const defaultApi = (): SetupApi => (DATA_SOURCE === 'http' ? setupApi() : (mockApi ??= createMockSetupApi()))

export const markSetupDone = (): void => {
  try {
    localStorage.setItem(SETUP_DONE_KEY, '1')
  } catch {
    /* depolama kapalı */
  }
}

/** Kurulum durumunu yükler; 401'i ayrı bildirir (girişe yönlendirme çağıranda). */
export function useSetupStatus(apiProp: SetupApi | undefined, deps: unknown) {
  const api = useMemo(() => apiProp ?? defaultApi(), [apiProp])
  const [st, setSt] = useState<SetupStatusT | null>(null)
  const [loadErr, setLoadErr] = useState<{ code: string; reason: string } | null>(null)
  const load = useCallback(async (): Promise<SetupStatusT | null> => {
    const r = await api.status()
    if (!r.ok) {
      setLoadErr({ code: r.code, reason: r.reason })
      return null
    }
    setLoadErr(null)
    setSt(r.data)
    if (r.data.complete) markSetupDone()
    return r.data
  }, [api])
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { void load() }, [load, deps])
  return { api, st, setSt, loadErr, load }
}

/** Ortak sayfa kabuğu: kaydırılabilir tam yükseklik, marka, tema anahtarı. `body` taşmayı gizlediği için kaydırma burada. */
export function SetupPage({ children, back }: { children: ReactNode; back?: { to: string; label: string } }) {
  const { theme, setTheme } = usePreferences()
  return (
    <div className="sw-page">
      <header className="sw-top">
        <div className="sw-brand"><TabTabMark size={20} /> TabTab <span className="subtle">Kurulum</span></div>
        {back && <Link className="sw-back" to={back.to}><ArrowLeft size={14} aria-hidden="true" /> {back.label}</Link>}
        <span className="sw-spacer" />
        <Segmented<Theme> aria-label="Tema" value={theme} onChange={setTheme} options={(['light', 'system', 'dark'] as Theme[]).map((v) => ({ value: v, label: THEME_LABEL[v] }))} />
      </header>
      <main className="sw-main">{children}</main>
    </div>
  )
}

/** Yükleme/hata durumları (ortak). `null` dönerse içerik hazırdır. */
export function loadState(st: SetupStatusT | null, loadErr: { code: string; reason: string } | null, retry: () => void, from: string): ReactNode {
  if (loadErr) {
    if (loadErr.code === 'unauthenticated') return <Navigate replace to="/giris" state={{ from }} />
    return (
      <SetupPage><div className="sw-error" role="alert">{loadErr.reason} <Button size="sm" onClick={retry}>Yeniden dene</Button></div></SetupPage>
    )
  }
  if (!st) return <SetupPage><p role="status" className="subtle">Kurulum durumu okunuyor…</p></SetupPage>
  return null
}

export { NEXT_URL }
