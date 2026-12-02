// ShotLab: FTP / FTPS / SFTP connect dialog (desktop app only), modelled on ShotDropDialog.
import { useEffect, useState } from 'react'
import { desktop, type RemoteConnectRequest, type RemoteProfile, type RemoteProtocol } from './desktop'

const PORT: Record<RemoteProtocol, number> = { ftp: 21, ftps: 21, sftp: 22 }
const LABEL: Record<RemoteProtocol, string> = { ftp: 'FTP', ftps: 'FTPS (FTP over TLS)', sftp: 'SFTP (over SSH)' }

/** Connect to an FTP, FTPS or SFTP server, or reopen a saved connection. The connecting itself is done by the app's main process. */
export function RemoteDialog({ onConnect, onClose }: { onConnect: (req: RemoteConnectRequest) => Promise<void>; onClose: () => void }) {
  const [saved, setSaved] = useState<RemoteProfile[]>([])
  const [editing, setEditing] = useState<RemoteProfile | null>(null)
  const [protocol, setProtocol] = useState<RemoteProtocol>('sftp')
  const [host, setHost] = useState('')
  const [port, setPort] = useState('22')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [keyPath, setKeyPath] = useState('')
  const [passphrase, setPassphrase] = useState('')
  const [root, setRoot] = useState('')
  const [selfSigned, setSelfSigned] = useState(false)
  const [save, setSave] = useState(true)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  const reload = (): void => void desktop?.profiles.list().then(setSaved, () => undefined)
  useEffect(reload, [])

  const pick = (p: RemoteProtocol): void => {
    if (Number(port) === PORT[protocol]) setPort(String(PORT[p]))
    setProtocol(p)
    setErr(null)
  }

  /** Fill the form from a saved connection (its password stays in the app; leave the field blank to use it). */
  const edit = (p: RemoteProfile): void => {
    setEditing(p)
    setProtocol(p.protocol)
    setHost(p.host)
    setPort(String(p.port))
    setUsername(p.username)
    setPassword('')
    setKeyPath(p.keyPath ?? '')
    setPassphrase('')
    setRoot(p.root)
    setSelfSigned(p.acceptSelfSigned)
    setSave(true)
    setErr(null)
  }

  const run = async (req: RemoteConnectRequest): Promise<void> => {
    setBusy(true)
    setErr(null)
    try {
      await onConnect(req)
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e))
      setBusy(false)
    }
  }

  const connect = (): Promise<void> =>
    run(
      {
        save,
        profile: {
          ...(editing ? { id: editing.id, name: editing.name } : {}),
          protocol,
          host: host.trim(),
          port: Number(port),
          username: username.trim(),
          ...(password ? { password } : {}),
          ...(protocol === 'sftp' && keyPath ? { keyPath } : {}),
          ...(passphrase ? { passphrase } : {}),
          root: root.trim(),
          acceptSelfSigned: protocol === 'ftps' && selfSigned
        }
      }
    )

  /** One click: a saved connection whose password (or key) is kept connects straight away; otherwise it asks for the password. */
  const reopen = (p: RemoteProfile): void => {
    if (p.hasPassword || p.keyPath) void run({ profileId: p.id })
    else edit(p)
  }

  const remove = async (p: RemoteProfile): Promise<void> => {
    await desktop?.profiles.remove(p.id)
    if (editing?.id === p.id) setEditing(null)
    reload()
  }

  const browse = async (): Promise<void> => {
    const p = await desktop?.remote.pickKeyFile()
    if (p) setKeyPath(p)
  }

  const forget = async (): Promise<void> => {
    if (await desktop?.remote.forgetHostKey(host.trim(), Number(port))) setErr('Saved key forgotten. Connect again to review the new fingerprint.')
  }

  const usable = !!host.trim() && !!username.trim() && Number(port) > 0 && Number(port) < 65536

  return (
    <div className="sl-lib-scrim" style={{ display: 'grid', placeItems: 'center', zIndex: 50 }} onClick={onClose}>
      <form
        className="sl-empty"
        style={{ background: 'var(--panel)', border: '1px solid var(--line-2)', borderRadius: 10, minHeight: 0, maxWidth: 460, width: 'calc(100% - 32px)', maxHeight: 'calc(100% - 32px)', overflow: 'auto', textAlign: 'left' }}
        onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => (e.preventDefault(), void connect())}
      >
        <h2>Connect to FTP / SFTP</h2>

        {saved.length > 0 && (
          <div>
            <small className="muted">Saved connections</small>
            <ul style={{ listStyle: 'none', margin: '4px 0 0', padding: 0, display: 'grid', gap: 4 }}>
              {saved.map((p) => (
                <li key={p.id} style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                  <button className="sl-btn sl-ghost" type="button" disabled={busy} style={{ flex: 1, textAlign: 'left' }} onClick={() => reopen(p)} title={`${p.protocol.toUpperCase()} ${p.username}@${p.host}:${p.port}${p.root}`}>
                    {p.name} <small className="muted">{p.protocol.toUpperCase()} · {p.username}@{p.host}</small>
                  </button>
                  <button className="sl-btn sl-ghost" type="button" disabled={busy} onClick={() => edit(p)} aria-label={`Edit ${p.name}`}>
                    Edit
                  </button>
                  <button className="sl-btn sl-ghost" type="button" disabled={busy} onClick={() => void remove(p)} aria-label={`Remove ${p.name}`}>
                    Remove
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}

        <label>
          Protocol
          <select value={protocol} onChange={(e) => pick(e.target.value as RemoteProtocol)} style={{ width: '100%' }}>
            {(Object.keys(LABEL) as RemoteProtocol[]).map((p) => (
              <option key={p} value={p}>
                {LABEL[p]}
              </option>
            ))}
          </select>
        </label>
        <div style={{ display: 'flex', gap: 8 }}>
          <label style={{ flex: 1 }}>
            Host
            <input value={host} onChange={(e) => setHost(e.target.value)} placeholder="nas.local or 203.0.113.5" autoFocus autoComplete="off" spellCheck={false} style={{ width: '100%' }} />
          </label>
          <label style={{ width: 80 }}>
            Port
            <input value={port} onChange={(e) => setPort(e.target.value)} inputMode="numeric" style={{ width: '100%' }} />
          </label>
        </div>
        <label>
          User name
          <input value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="off" spellCheck={false} style={{ width: '100%' }} />
        </label>
        <label>
          Password {editing?.hasPassword && <small className="muted">(saved: leave blank to use it)</small>}
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="off" style={{ width: '100%' }} />
        </label>
        {protocol === 'sftp' && (
          <>
            <label>
              Private key file <small className="muted">(optional, instead of the password)</small>
              <span style={{ display: 'flex', gap: 6 }}>
                <input value={keyPath} readOnly placeholder="No key chosen" style={{ flex: 1 }} />
                <button className="sl-btn sl-ghost" type="button" onClick={() => void browse()}>
                  Browse…
                </button>
                {keyPath && (
                  <button className="sl-btn sl-ghost" type="button" onClick={() => setKeyPath('')}>
                    Clear
                  </button>
                )}
              </span>
            </label>
            {keyPath && (
              <label>
                Key passphrase {editing?.hasPassphrase && <small className="muted">(saved: leave blank to use it)</small>}
                <input type="password" value={passphrase} onChange={(e) => setPassphrase(e.target.value)} autoComplete="off" style={{ width: '100%' }} />
              </label>
            )}
          </>
        )}
        <label>
          Start folder <small className="muted">(blank: where the server puts you after login)</small>
          <input value={root} onChange={(e) => setRoot(e.target.value)} placeholder="/photos/2026" autoComplete="off" spellCheck={false} style={{ width: '100%' }} />
        </label>
        {protocol === 'ftps' && (
          <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
            <input type="checkbox" checked={selfSigned} onChange={(e) => setSelfSigned(e.target.checked)} />
            Accept a self-signed certificate <small className="muted">(only for a server you control)</small>
          </label>
        )}
        <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          <input type="checkbox" checked={save} onChange={(e) => setSave(e.target.checked)} />
          Save this connection <small className="muted">(the password is encrypted by your operating system and stays on this computer)</small>
        </label>
        {protocol === 'ftp' && <p className="muted" style={{ margin: 0 }}>Plain FTP sends your password and photos unencrypted. Prefer FTPS or SFTP if the server offers them.</p>}
        {protocol === 'sftp' && <p className="muted" style={{ margin: 0 }}>The first time you connect you'll be shown the server's key fingerprint to trust. ShotLab refuses to connect if it later changes.</p>}

        {err && (
          <p className="sl-error" role="alert" style={{ margin: 0 }}>
            {err}
            {/HOST KEY CHANGED/.test(err) && (
              <>
                {' '}
                <button className="sl-btn sl-ghost" type="button" onClick={() => void forget()}>
                  Forget saved key…
                </button>
              </>
            )}
          </p>
        )}
        <div className="sl-actions">
          <button className="sl-btn" type="submit" disabled={busy || !usable}>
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
