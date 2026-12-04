import { useEffect, useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'

// ShotLab: offers to install the site as an app (the live site only; not when it already runs as one, and not again once
// answered). Chrome / Edge / Android hand us their install prompt (beforeinstallprompt); iPhones and iPads can't, so they
// get the Share › Add to Home Screen steps instead.

const KEY = 'shotlab.installAsked'
interface InstallEvent extends Event {
  prompt: () => Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}
const standalone = (): boolean => matchMedia('(display-mode: standalone), (display-mode: fullscreen)').matches || (navigator as { standalone?: boolean }).standalone === true
const ios = (): boolean => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
const asked = (): boolean => {
  try {
    return localStorage.getItem(KEY) === '1'
  } catch {
    return true
  }
}

export function InstallPrompt() {
  const [ev, setEv] = useState<InstallEvent | null>(null)
  const [iosHint, setIosHint] = useState(false)
  useEffect(() => {
    if (!import.meta.env.PROD || window.desktop || standalone() || asked()) return
    const on = (e: Event): void => {
      e.preventDefault()
      setEv(e as InstallEvent)
    }
    window.addEventListener('beforeinstallprompt', on)
    // iOS never sends it: a short while after opening, the manual steps
    const t = ios() ? setTimeout(() => setIosHint(true), 4000) : 0
    return () => {
      window.removeEventListener('beforeinstallprompt', on)
      clearTimeout(t)
    }
  }, [])
  const done = (): void => {
    try {
      localStorage.setItem(KEY, '1')
    } catch {
      /* asked again next time */
    }
    setEv(null)
    setIosHint(false)
  }
  const show = !!ev || iosHint
  return (
    <AnimatePresence>
      {show && (
        <motion.div className="install" role="dialog" aria-label="Install ShotLab" initial={{ opacity: 0, transform: 'translateY(16px)' }} animate={{ opacity: 1, transform: 'translateY(0px)' }} exit={{ opacity: 0, transform: 'translateY(16px)' }} transition={{ type: 'spring', visualDuration: 0.3, bounce: 0.15 }}>
          <img src={`${import.meta.env.BASE_URL}icon-192.png`} alt="" />
          <div className="install-t">
            <b>Install ShotLab as an app</b>
            <span>{ev ? 'Opens full screen from your home screen, and works offline.' : 'Tap the Share button, then “Add to Home Screen”.'}</span>
          </div>
          {ev ? (
            <button
              className="tb primary"
              onClick={async () => {
                await ev.prompt().catch(() => undefined)
                done()
              }}
            >
              Install
            </button>
          ) : null}
          <button className="tb" onClick={done}>
            {ev ? 'Not now' : 'Got it'}
          </button>
        </motion.div>
      )}
    </AnimatePresence>
  )
}

/**
 * ShotLab: a newer version of the site is out (the live index.html loads a different main script than this page did):
 * offer a reload. Checked a little after opening, whenever the tab comes back, and every 15 minutes. The service worker
 * serves pages from the network first, so a reload gets the new one (a waiting worker is told to take over too).
 */
export function UpdatePrompt() {
  const [fresh, setFresh] = useState(false)
  useEffect(() => {
    if (!import.meta.env.PROD || window.desktop) return
    const mine = document.querySelector<HTMLScriptElement>('script[type="module"][src*="/assets/index-"]')?.getAttribute('src')
    if (!mine) return
    let busy = false
    const check = async (): Promise<void> => {
      if (busy || document.hidden) return
      busy = true
      try {
        const html = await (await fetch(`${import.meta.env.BASE_URL}index.html`, { cache: 'no-store' })).text()
        const live = /src="([^"]*\/assets\/index-[^"]+\.js)"/.exec(html)?.[1]
        if (live && live !== mine) setFresh(true)
      } catch {
        /* offline: try again later */
      }
      busy = false
    }
    const first = setTimeout(check, 20_000)
    const every = setInterval(check, 15 * 60_000)
    const back = (): void => void (document.hidden || check())
    document.addEventListener('visibilitychange', back)
    return () => {
      clearTimeout(first)
      clearInterval(every)
      document.removeEventListener('visibilitychange', back)
    }
  }, [])
  const reload = async (): Promise<void> => {
    try {
      const reg = await navigator.serviceWorker?.getRegistration()
      reg?.waiting?.postMessage('skipWaiting')
    } catch {
      /* a plain reload still gets the new page */
    }
    location.reload()
  }
  return (
    <AnimatePresence>
      {fresh && (
        <motion.div className="install update" role="status" initial={{ opacity: 0, transform: 'translateY(16px)' }} animate={{ opacity: 1, transform: 'translateY(0px)' }} exit={{ opacity: 0, transform: 'translateY(16px)' }} transition={{ type: 'spring', visualDuration: 0.3, bounce: 0.15 }}>
          <div className="install-t">
            <b>A new version of ShotLab is ready</b>
            <span>Reload to get it. Your edits are saved.</span>
          </div>
          <button className="tb primary" onClick={() => void reload()}>
            Reload
          </button>
          <button className="tb" onClick={() => setFresh(false)}>
            Later
          </button>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
