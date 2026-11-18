import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './styles/tokens.css'
import './styles/base.css'
import './ui'
import './app/app.css'
import './styles/utilities.css'
import './styles/dyn.css'
import './styles/prosemirror.css'
import { App } from './app/App'
import { initPreferences } from './app/preferences'

initPreferences()

const root = document.getElementById('root')
if (!root) throw new Error('#root bulunamadı')
createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
