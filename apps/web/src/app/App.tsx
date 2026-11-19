import { lazy, Suspense } from 'react'
import { BrowserRouter, Route, Routes } from 'react-router-dom'
import { DataProvider } from '../data'
import { AuthGate } from '../features/auth/AuthGate'
import { LoginPage } from '../features/auth/LoginPage'
import { RecoveryPage, SetupPage } from '../features/auth/CodeFlowPage'
import { SetupGate } from '../features/setup/SetupGate'
import { HelpPage } from '../features/help/HelpPage'
import { AppRoutes } from './routes'

// Sihirbaz api-contract (zod) ister: ana pakete girmez (bkz. zodConfig.ts).
const SetupWizard = lazy(() => import('../features/setup/SetupWizard').then((m) => ({ default: m.SetupWizard })))

/** Yönlendiriciden bağımsız uygulama ağacı (testte MemoryRouter ile kullanılır). */
export function AppTree() {
  return (
    <DataProvider>
      <Routes>
        <Route path="giris" element={<LoginPage />} />
        <Route path="kurulum" element={<SetupPage />} />
        <Route path="kurtarma" element={<RecoveryPage />} />
        <Route path="baslangic" element={<Suspense fallback={<p role="status">Yükleniyor…</p>}><SetupWizard /></Suspense>} />
        {/* Yardım kurulum bitmeden ve oturumsuz (ilk passkey öncesi) da açık: sihirbazın Rehber bağlantıları buraya gider. */}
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
