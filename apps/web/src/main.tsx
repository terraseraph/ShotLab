import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import './theme/theme.css'
import './theme/shell.css'
import './styles.css'
import './library.css'
import './editor-overrides.css'
import './phone-editor.css'

// Phones: the page itself never zooms; only the photo does, by the editor's own pinch (pointer events, unaffected).
// iOS Safari ignores user-scalable=no and touch-action for pinches, so its gesture events and two-finger moves are
// cancelled here too. If the page ends up zoomed anyway, re-setting the viewport puts it back to 1.
const stop = (e: Event): void => e.preventDefault()
for (const t of ['gesturestart', 'gesturechange', 'gestureend']) document.addEventListener(t, stop, { passive: false })
document.addEventListener('touchmove', (e) => e.touches.length > 1 && e.preventDefault(), { passive: false })
window.visualViewport?.addEventListener('resize', () => {
  const m = document.querySelector<HTMLMetaElement>('meta[name=viewport]')
  if (m && window.visualViewport!.scale > 1.01) m.content = m.content.replace(/,?\s*maximum-scale=[\d.]+/, '') + ', maximum-scale=1'
})

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
)

// Offline shell: production web builds only (not the dev server, not Electron).
if ('serviceWorker' in navigator && import.meta.env.PROD && !window.desktop) {
  window.addEventListener('load', () => void navigator.serviceWorker.register(import.meta.env.BASE_URL + 'sw.js').catch(() => {}))
}
