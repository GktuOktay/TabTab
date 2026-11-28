import './zodConfig' // İLK import: api-contract şemaları kurulmadan önce zod JIT kapatılır.
import { installTrustedTypes } from './trustedTypes'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource/inter/latin-400.css'
import '@fontsource/inter/latin-500.css'
import '@fontsource/inter/latin-600.css'
import '@fontsource/inter/latin-700.css'
import '@fontsource/inter/latin-ext-400.css'
import '@fontsource/inter/latin-ext-500.css'
import '@fontsource/inter/latin-ext-600.css'
import '@fontsource/inter/latin-ext-700.css'
import '@fontsource/jetbrains-mono/latin-400.css'
import '@fontsource/jetbrains-mono/latin-500.css'
import '@fontsource/jetbrains-mono/latin-ext-400.css'
import '@fontsource/jetbrains-mono/latin-ext-500.css'
import './styles/tokens.css'
import './styles/base.css'
import './ui'
import './ui/motion.css'
import './app/app.css'
import './styles/utilities.css'
import './styles/dyn.css'
import './styles/prosemirror.css'
import { App } from './app/App'
import { initPreferences } from './app/preferences'

installTrustedTypes()
initPreferences()

const root = document.getElementById('root')
if (!root) throw new Error('#root bulunamadı')
createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
