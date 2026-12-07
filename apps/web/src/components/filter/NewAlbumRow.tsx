import { useState } from 'react'

/** A small "name the new album" row: a text field with Save and Cancel (replaces the browser's prompt box). */
export function NewAlbumRow({ onSave, onCancel }: { onSave: (name: string) => void; onCancel: () => void }) {
  const [name, setName] = useState('')
  const save = (): void => {
    if (name.trim()) onSave(name.trim())
  }
  return (
    <div className="fl-newalbum" data-filter="new-album">
      <input
        className="fl-name"
        autoFocus
        value={name}
        placeholder="Album name"
        aria-label="Album name"
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => (e.key === 'Enter' ? save() : e.key === 'Escape' && (onCancel(), e.stopPropagation()))}
      />
      <button className="tb on" onClick={save} disabled={!name.trim()}>Save</button>
      <button className="tb" onClick={onCancel}>Cancel</button>
    </div>
  )
}
