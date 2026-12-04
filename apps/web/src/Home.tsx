import { useEffect, useState } from 'react'
import * as recents from './lab/recents'
import type { RecentFolder, RecentPhoto } from './lab/recents'
import { PhoneHome } from './home/PhoneHome'

interface Props {
  /** ShotLab: phones only: the system photo picker; "Open photos" then becomes Files (which also takes RAW). */
  onMedia?: () => void
  onPick: () => void
  onFolder?: () => void
  /** ShotLab: left out on phones, whose photo picker already reaches the cloud apps. */
  onDrive?: () => void
  onShotDrop?: () => void
  /** ShotLab: set when the build has a Dropbox app key. */
  onDropbox?: () => void
  /** ShotLab: set in the desktop app only. */
  onRemote?: () => void
  onOpen: (r: RecentFolder | RecentPhoto) => void
  /** Recent folders here too (off when the sidebar beside it already lists them). */
  showFolders?: boolean
}

/** The start screen: open something, or pick up where you left off. */
export function Home({ onMedia, onPick, onFolder, onDrive, onDropbox, onRemote, onShotDrop, onOpen, showFolders = true }: Props) {
  const [list, setList] = useState<{ folders: RecentFolder[]; photos: RecentPhoto[] } | null>(null)
  const reload = (): void => void recents.list().then(setList)
  useEffect(reload, [])
  const any = !!list && ((showFolders && list.folders.length > 0) || list.photos.length > 0)
  // ShotLab: phones get their own start screen (recents on a light table, the gallery picker as a shutter).
  if (onMedia) return <PhoneHome onMedia={onMedia} onPick={onPick} onOpen={onOpen} />

  return (
    <div className={`sl-home ${any ? 'has-recents' : ''}`}>
      <div className="sl-empty">
        <h1>Open something to develop</h1>
        <p>{onMedia ? 'Pick photos from your gallery, or from Files for RAW.' : 'Pick photos from this device, drag them in, or open a whole folder.'}</p>
        <div className="sl-actions">
          {onMedia ? (
            <>
              <button className="sl-btn" onClick={onMedia}>
                Photo library
              </button>
              <button className="sl-btn sl-ghost" onClick={onPick}>
                Files
              </button>
            </>
          ) : (
            <button className="sl-btn" onClick={onPick}>
              Open photos
            </button>
          )}
          {onFolder && (
            <button className="sl-btn sl-ghost" onClick={onFolder}>
              Open folder
            </button>
          )}
          {onDrive && (
            <button className="sl-btn sl-ghost" onClick={onDrive}>
              Google Drive
            </button>
          )}
          {onDropbox && (
            <button className="sl-btn sl-ghost" onClick={onDropbox}>
              Dropbox
            </button>
          )}
          {onRemote && (
            <button className="sl-btn sl-ghost" onClick={onRemote}>
              FTP / SFTP
            </button>
          )}
          {onShotDrop && (
            <button className="sl-btn sl-ghost" onClick={onShotDrop}>
              ShotDrop live
            </button>
          )}
        </div>
        <p className="muted">
          Decoding, editing and export all run on this device: your photos are never uploaded to ShotLab.
          {onDrive && <> Photos from Google Drive{onDropbox ? ' and Dropbox' : ''} are read straight from there, and edits and copies are saved back.{onRemote ? ' FTP, FTPS and SFTP servers work the same way.' : ' FTP and SFTP need the desktop app.'}</>}
        </p>
      </div>

      {any && (
        <section className="sl-recents" aria-label="Recent">
          {showFolders && list!.folders.length > 0 && (
            <>
              <div className="sl-rec-head">
                <h3>Recent folders</h3>
              </div>
              <div className="sl-rec-folders">
                {list!.folders.map((f) => (
                  <div key={f.id} className="sl-rec-folder">
                    <button onClick={() => onOpen(f)} title={`Open ${f.name}`}>
                      {f.drive ? (
                        <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                          <path d="M17.5 19a4.5 4.5 0 1 0-1.4-8.78A6 6 0 0 0 4.3 12.5 3.5 3.5 0 0 0 6.5 19z" />
                        </svg>
                      ) : (
                        <svg viewBox="0 0 24 24" aria-hidden="true">
                          <path d="M3 6.5A1.5 1.5 0 0 1 4.5 5H9l2 2h8.5A1.5 1.5 0 0 1 21 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5z" fill="currentColor" />
                        </svg>
                      )}
                      <span className="sl-rec-name">{f.name}</span>
                      <span className="sl-rec-when">{f.drive ? `${recents.cloudName(f.drive)}${driveWhere(f.drive) ? ' · ' + driveWhere(f.drive) : ''} · ` : ''}{recents.ago(f.at)}</span>
                    </button>
                    <button className="sl-rec-x" onClick={() => void recents.remove(f.id).then(reload)} aria-label={`Remove ${f.name} from recents`} title="Remove from recents">
                      ×
                    </button>
                  </div>
                ))}
              </div>
            </>
          )}
          {list!.photos.length > 0 && (
            <>
              <div className="sl-rec-head">
                <h3>Recent photos</h3>
              </div>
              <div className="sl-rec-photos">
                {list!.photos.map((p) => (
                  <RecentTile key={p.id} photo={p} onOpen={() => onOpen(p)} onRemove={() => void recents.remove(p.id).then(reload)} />
                ))}
              </div>
            </>
          )}
          <button className="sl-link sl-rec-clear" onClick={() => void recents.clear().then(reload)}>
            Clear recents
          </button>
        </section>
      )}

      <footer className="sl-foot">
        <span>ShotLab · a photo editor that runs in your browser</span>
        <a href="privacy.html">Privacy</a>
        <a href="terms.html">Terms</a>
        <a href="credits.html">Credits</a>
        <a href="https://github.com/terraseraph/ShotLab" target="_blank" rel="noreferrer">Source</a>
      </footer>
    </div>
  )
}

/** A Drive recent's place: the Picker-chosen folder (if any) and the path inside it. */
const driveWhere = (d: recents.DriveRef): string => (d.file ? '' : [d.label, d.path].filter(Boolean).join('/'))

function RecentTile({ photo, onOpen, onRemove }: { photo: RecentPhoto; onOpen: () => void; onRemove: () => void }) {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    if (!photo.thumb) return
    const u = URL.createObjectURL(photo.thumb)
    setUrl(u)
    return () => URL.revokeObjectURL(u)
  }, [photo.thumb])
  return (
    <div className="sl-rec-photo">
      <button className="sl-tile" onClick={onOpen} title={photo.dir ? `${photo.dir}/${photo.name}` : photo.name} data-clarity-unmask="true">
        {url ? <img src={url} alt="" /> : <span className="sl-kind">{photo.name.split('.').pop()?.toUpperCase()}</span>}
        <span className="sl-name">
          {photo.name}
          <br />
          <span className="sl-rec-sub">{(photo.drive ? `${recents.cloudName(photo.drive)}${driveWhere(photo.drive) ? '/' + driveWhere(photo.drive) : ''} · ` : photo.folder ? `${photo.folder.name}${photo.dir ? '/' + photo.dir : ''} · ` : '') + recents.ago(photo.at)}</span>
        </span>
      </button>
      <button className="sl-rec-x" onClick={onRemove} aria-label={`Remove ${photo.name} from recents`} title="Remove from recents">
        ×
      </button>
    </div>
  )
}
