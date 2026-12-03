import { useEffect, useRef, useState, type ReactNode } from 'react'

// ShotLab: a sideways-scrolling row with a soft fade and chevron at each end that has more to show (tap it to scroll).
// Rows that wrap or fit show nothing.

export function HScroll({ className, children }: { className: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  const [more, setMore] = useState({ l: false, r: false })
  const check = (): void => {
    const el = ref.current
    if (!el) return
    const l = el.scrollLeft > 4, r = el.scrollLeft + el.clientWidth < el.scrollWidth - 4
    setMore((m) => (m.l === l && m.r === r ? m : { l, r }))
  }
  // After every render too: thumbnails and pills change the row's width without resizing it.
  useEffect(check)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const ro = new ResizeObserver(check)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const go = (dir: number) => (): void => ref.current?.scrollBy({ left: dir * ref.current.clientWidth * 0.8, behavior: 'smooth' })
  return (
    <div className="hs">
      <div ref={ref} className={className} onScroll={check}>
        {children}
      </div>
      <button className={`hs-ch l ${more.l ? 'on' : ''}`} onClick={go(-1)} tabIndex={-1} aria-hidden>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M15 6l-6 6 6 6" /></svg>
      </button>
      <button className={`hs-ch r ${more.r ? 'on' : ''}`} onClick={go(1)} tabIndex={-1} aria-hidden>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M9 6l6 6-6 6" /></svg>
      </button>
    </div>
  )
}
