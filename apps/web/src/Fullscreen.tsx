import { useEffect, useState } from 'react'

/**
 * ShotLab: full screen (hides the browser's address and navigation bars). Uses the Fullscreen API where the browser has
 * it (Chrome / Edge / Firefox, Android included); iPhone Safari doesn't, so the button isn't shown there. Installing the
 * site ("Add to Home screen") also opens it without browser bars (see public/manifest.webmanifest).
 */
export function FullscreenButton({ className = 'sl-ib' }: { className?: string }) {
  const [on, setOn] = useState(() => !!document.fullscreenElement)
  useEffect(() => {
    const f = (): void => setOn(!!document.fullscreenElement)
    document.addEventListener('fullscreenchange', f)
    return () => document.removeEventListener('fullscreenchange', f)
  }, [])
  if (!document.fullscreenEnabled) return null
  const toggle = (): void => {
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined)
    else void document.documentElement.requestFullscreen({ navigationUI: 'hide' }).catch(() => undefined)
  }
  return (
    <button className={className} onClick={toggle} aria-pressed={on} aria-label={on ? 'Exit full screen' : 'Full screen'} title={on ? 'Exit full screen' : 'Full screen'}>
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d={on ? 'M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5' : 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5'} />
      </svg>
    </button>
  )
}
