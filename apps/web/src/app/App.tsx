import { BrowserRouter, Route, Routes } from 'react-router-dom'
import { DataProvider } from '../data'
import { AuthGate } from '../features/auth/AuthGate'
import { LoginPage } from '../features/auth/LoginPage'
import { RecoveryPage, SetupPage } from '../features/auth/CodeFlowPage'
import { AppRoutes } from './routes'

/** Yönlendiriciden bağımsız uygulama ağacı (testte MemoryRouter ile kullanılır). */
export function AppTree() {
  return (
    <DataProvider>
      <Routes>
        <Route path="giris" element={<LoginPage />} />
        <Route path="kurulum" element={<SetupPage />} />
        <Route path="kurtarma" element={<RecoveryPage />} />
        <Route
          path="*"
          element={
            <AuthGate>
              <AppRoutes />
            </AuthGate>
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
