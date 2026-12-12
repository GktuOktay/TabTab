import { Navigate } from 'react-router-dom'
import type { ReactNode } from 'react'
import { Button } from '../../ui'
import type { SetupStatusT } from './setupApi'
import { SetupPage } from './Shell'

/** Yükleme/hata durumları (ortak). `null` dönerse içerik hazırdır. */
export function loadState(st: SetupStatusT | null, loadErr: { code: string; reason: string } | null, retry: () => void, from: string): ReactNode {
  if (loadErr) {
    if (loadErr.code === 'unauthenticated') return <Navigate replace to="/giris" state={{ from }} />
    return (
      <SetupPage animate><div className="sw-error" role="alert">{loadErr.reason} <Button size="sm" onClick={retry}>Yeniden dene</Button></div></SetupPage>
    )
  }
  if (!st) return <SetupPage animate><p role="status" className="subtle">Kurulum durumu okunuyor…</p></SetupPage>
  return null
}
