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
