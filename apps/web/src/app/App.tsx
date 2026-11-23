import { lazy, Suspense } from 'react'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import { DataProvider } from '../data'
import { AuthGate } from '../features/auth/AuthGate'
import { LoginPage } from '../features/auth/LoginPage'
import { RecoveryPage } from '../features/auth/CodeFlowPage'
import { SetupGate } from '../features/setup/SetupGate'
import { HelpPage } from '../features/help/HelpPage'
import { AppRoutes } from './routes'

// Sihirbaz api-contract (zod) ister: ana pakete girmez (bkz. zodConfig.ts).
const SetupWizard = lazy(() => import('../features/setup/SetupWizard').then((m) => ({ default: m.SetupWizard })))
const ImportWizard = lazy(() => import('../features/setup/ImportWizard').then((m) => ({ default: m.ImportWizard })))
const PenpotWizard = lazy(() => import('../features/setup/PenpotWizard').then((m) => ({ default: m.PenpotWizard })))

/** Yönlendiriciden bağımsız uygulama ağacı (testte MemoryRouter ile kullanılır). */
export function AppTree() {
  return (
    <DataProvider>
      <Routes>
        <Route path="giris" element={<LoginPage />} />
        {/* Eski adres: ilk kurulum artık sihirbazın ilk adımıdır (süper admin oluştur). */}
        <Route path="kurulum" element={<Navigate replace to="/baslangic" />} />
        <Route path="kurtarma" element={<RecoveryPage />} />
        <Route path="baslangic" element={<Suspense fallback={<p role="status">Yükleniyor…</p>}><SetupWizard /></Suspense>} />
        {/* Ayrı isteğe bağlı sihirbazlar: çekirdek kurulumdan bağımsız, "Sonraki adımlar" kartlarından açılır. */}
        <Route path="baslangic/aktarim" element={<Suspense fallback={<p role="status">Yükleniyor…</p>}><ImportWizard /></Suspense>} />
        <Route path="baslangic/penpot" element={<Suspense fallback={<p role="status">Yükleniyor…</p>}><PenpotWizard /></Suspense>} />
        {/* Yardım kurulum bitmeden ve oturumsuz (süper admin öncesi) da açık: sihirbazın Rehber bağlantıları buraya gider. */}
        <Route path="yardim" element={<HelpPage />} />
        <Route path="yardim/:slug" element={<HelpPage />} />
        <Route
          path="*"
          element={
            <SetupGate>
              <AuthGate>
                <AppRoutes />
              </AuthGate>
            </SetupGate>
          }
        />
      </Routes>
    </DataProvider>
  )
}

export function App() {
  return (
    <BrowserRouter>
      <AppTree />
    </BrowserRouter>
  )
}
