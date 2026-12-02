import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import './theme/theme.css'
import './theme/shell.css'
import './styles.css'
import './library.css'
import './editor-overrides.css'
import './phone-editor.css'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
)

// Offline shell: production web builds only (not the dev server, not Electron).
if ('serviceWorker' in navigator && import.meta.env.PROD && !window.desktop) {
  window.addEventListener('load', () => void navigator.serviceWorker.register(import.meta.env.BASE_URL + 'sw.js').catch(() => {}))
}
