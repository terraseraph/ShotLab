import { useState } from 'react'
import { normalizeShotDropAddress, shotDropBlocker } from '@shotlab/sources'

const KEY = 'shotlab.shotdrop.address'
const saved = (): string => {
  try {
    return localStorage.getItem(KEY) ?? ''
  } catch {
    return ''
  }
}

/** Connect to a running ShotDrop: its address and, when it isn't this computer, the PIN from its Remote access settings. */
export function ShotDropDialog({ onConnect, onClose }: { onConnect: (address: string, pin: string) => Promise<void>; onClose: () => void }) {
  const [address, setAddress] = useState(saved() || 'localhost:8787')
  const [pin, setPin] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  let blocked: string | null = null
  try {
    blocked = address.trim() ? shotDropBlocker(normalizeShotDropAddress(address)) : null
  } catch {
    /* half-typed address */
  }

  const go = async (): Promise<void> => {
    setBusy(true)
    setErr(null)
    try {
      await onConnect(address, pin)
      try {
        localStorage.setItem(KEY, address.trim())
      } catch {
        /* storage blocked: fine */
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e))
      setBusy(false)
    }
  }

  return (
    <div className="sl-lib-scrim" style={{ display: 'grid', placeItems: 'center', zIndex: 50 }} onClick={onClose}>
      <form
        className="sl-empty"
        style={{ background: 'var(--panel)', border: '1px solid var(--line-2)', borderRadius: 10, minHeight: 0, maxWidth: 420, width: 'calc(100% - 32px)', textAlign: 'left' }}
        onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => (e.preventDefault(), void go())}
      >
        <h2>Connect to ShotDrop</h2>
        <label>
          Address
          <input value={address} onChange={(e) => setAddress(e.target.value)} placeholder="192.168.1.20:8787 or https://….trycloudflare.com" autoFocus style={{ width: '100%' }} />
        </label>
        <label>
          PIN <small className="muted">(not needed on the ShotDrop computer)</small>
          <input value={pin} onChange={(e) => setPin(e.target.value)} inputMode="numeric" autoComplete="off" style={{ width: '100%' }} />
        </label>
        {(blocked || err) && <p className="sl-error" role="alert" style={{ margin: 0 }}>{blocked ?? err}</p>}
        <div className="sl-actions">
          <button className="sl-btn" type="submit" disabled={busy || !address.trim() || !!blocked}>
            {busy ? 'Connecting…' : 'Connect'}
          </button>
          <button className="sl-btn sl-ghost" type="button" onClick={onClose}>
            Cancel
          </button>
        </div>
      </form>
    </div>
  )
}
