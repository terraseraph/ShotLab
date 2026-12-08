// ShotLab: the Export panel's choices (format, size, metadata, sharpening, name, watermark). The values live in
// lab/export-options (saved in this browser); exports read them from there.
import { useEffect, useState, type ReactNode } from 'react'
import type { OutSpace } from '@shotlab/grade'
import { DEFAULT_EXPORT, targetSize, DEFAULT_WATERMARK, expandName, FORMAT_EXT, FORMATS, loadExport, sanitizeExport, saveExport, spacesFor, supportedFormats, type Corner, type ExportFormat, type ExportOptions, type ResizeMode } from '../../lab/export-options'

const LABEL: Record<ExportFormat, string> = { jpeg: 'JPEG', png: 'PNG', webp: 'WebP', avif: 'AVIF', tiff: 'TIFF' }
const SPACE: Record<OutSpace, [string, string?]> = {
  srgb: ['sRGB'],
  p3: ['Display P3', 'Wider colours on screens that can show them.'],
  adobe: ['Adobe RGB', 'Adobe RGB (1998): wider greens and cyans, for print workflows.'],
  prophoto: ['ProPhoto', 'ProPhoto RGB: the widest; 16-bit TIFF only.'],
  gray: ['Grayscale', 'One channel, Gray Gamma 2.2 (luminance of the photo).']
}

/** The saved options as state, plus the formats this browser can write (an unsupported saved choice falls back to JPEG). */
export function useExportOptions(): { opts: ExportOptions; set: (patch: Partial<ExportOptions>) => void; formats: Set<ExportFormat> } {
  const [opts, setOpts] = useState<ExportOptions>(loadExport)
  const [formats, setFormats] = useState<Set<ExportFormat>>(() => new Set<ExportFormat>(['jpeg', 'tiff']))
  const set = (patch: Partial<ExportOptions>): void =>
    setOpts((o) => {
      // sanitize drops what the new format can't carry: 16-bit outside TIFF, a colour space the format can't hold, HDR outside JPEG
      const n = sanitizeExport({ ...o, ...patch })
      saveExport(n)
      return n
    })
  useEffect(() => {
    void supportedFormats().then((f) => {
      setFormats(f)
      setOpts((o) => {
        if (f.has(o.format)) return o
        const n = { ...o, format: 'jpeg' as const }
        saveExport(n)
        return n
      })
    })
  }, [])
  return { opts, set, formats }
}

/** A segmented control (the app's `.seg`). */
function Seg<T extends string | number>({ label, value, options, onChange, cls }: { label: string; value: T; options: [T, string, string?][]; onChange: (v: T) => void; cls?: string }) {
  return (
    <div className={`seg xo-seg ${cls ?? ''}`} role="radiogroup" aria-label={label}>
      {options.map(([v, text, tip]) => (
        <button key={String(v)} role="radio" aria-checked={value === v} className={value === v ? 'on' : ''} onClick={() => onChange(v)} title={tip}>
          {text}
        </button>
      ))}
    </div>
  )
}

/** Format buttons, only the ones this browser can write. */
export function FormatSeg({ opts, set, formats, cls }: { opts: ExportOptions; set: (p: Partial<ExportOptions>) => void; formats: Set<ExportFormat>; cls?: string }) {
  return <Seg label="Export format" cls={cls} value={opts.format} onChange={(format) => set({ format })} options={FORMATS.filter((f) => formats.has(f)).map((f) => [f, LABEL[f], f === 'tiff' ? 'Uncompressed, for further editing (8 or 16-bit)' : undefined])} />
}

const Row = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="xo-row">
    <span className="xo-lab">{label}</span>
    {children}
  </div>
)

const Section = ({ title, children }: { title: string; children: ReactNode }) => (
  <section className="xo-sec">
    <h4 className="xo-h">{title}</h4>
    {children}
  </section>
)

const CORNERS: [Corner, string, string][] = [['tl', '↖', 'Top left'], ['tr', '↗', 'Top right'], ['bl', '↙', 'Bottom left'], ['br', '↘', 'Bottom right']]
const UNIT: Record<ResizeMode, string> = { none: '', long: 'px', mp: 'MP', pct: '%' }

function FormatAndQuality({ opts, set, formats, hdrOk, estimate, headroom }: { opts: ExportOptions; set: (p: Partial<ExportOptions>) => void; formats: Set<ExportFormat>; hdrOk?: boolean; estimate?: ReactNode; headroom?: ReactNode }) {
  const lossy = opts.format === 'jpeg' || opts.format === 'webp' || opts.format === 'avif'
  return (
    <>
      <FormatSeg opts={opts} set={set} formats={formats} />
      {opts.format === 'tiff' && (
        <Row label="Bit depth">
          <Seg label="TIFF bit depth" value={opts.bits} onChange={(bits) => set({ bits })} options={[[8, '8-bit', '8-bit: smaller file'], [16, '16-bit', '16-bit: smoother gradients for further editing (larger file)']]} />
        </Row>
      )}
      {opts.format === 'jpeg' && (
        <>
          <label className="xo-check">
            <input type="checkbox" aria-label="HDR (gain map)" checked={opts.hdr && !!hdrOk} disabled={!hdrOk || opts.space === 'gray'} onChange={(e) => set({ hdr: e.target.checked })} />
            <span>HDR (gain map)</span>
          </label>
          {hdrOk && headroom}
          <p className="xo-note">{hdrOk ? 'Brighter highlights on HDR screens; looks normal elsewhere.' : 'Brighter highlights on HDR screens; looks normal elsewhere. RAW photos only (needs their extra highlight detail).'}</p>
        </>
      )}
      {lossy && (
        <Row label="Quality">
          <input className="xo-range" type="range" min={1} max={100} value={opts.quality} onChange={(e) => set({ quality: Number(e.target.value) })} aria-label="Quality" />
          <span className="xo-val">{opts.quality}</span>
        </Row>
      )}
      {estimate}
    </>
  )
}

function Rest({ opts, set, srcSize }: { opts: ExportOptions; set: (p: Partial<ExportOptions>) => void; srcSize?: { w: number; h: number } | null }) {
  // what the file will be, from the cropped size and the resize setting
  const out = srcSize ? targetSize(srcSize.w, srcSize.h, opts.resize) : null
  const wm = opts.watermark
  const setWm = (p: Partial<NonNullable<ExportOptions['watermark']>>): void => set({ watermark: { ...(wm ?? DEFAULT_WATERMARK), ...p } })
  const sample = expandName(opts.nameTemplate, { name: 'IMG_0001', date: '2026-01-31', n: 1, w: 6000, h: 4000, camera: 'Canon EOS R5' })
  return (
    <>
      <Section title="Size">
        <Seg label="Resize" value={opts.resize.mode} onChange={(mode) => set({ resize: { ...opts.resize, mode } })} options={[['none', 'Original'], ['long', 'Long edge'], ['mp', 'Megapixels'], ['pct', 'Percent']]} />
        {opts.resize.mode !== 'none' && (
          <Row label={`Size (${UNIT[opts.resize.mode]})`}>
            <input className="xo-num" type="number" min={opts.resize.mode === 'mp' ? 0.1 : 1} step={opts.resize.mode === 'mp' ? 0.1 : 1} value={opts.resize.value} onChange={(e) => set({ resize: { ...opts.resize, value: Number(e.target.value) || 1 } })} aria-label="Resize value" />
            <span className="xo-note">Never larger than the original</span>
          </Row>
        )}
        {out && <p className="xo-note xo-outsize" data-export="out-size">{out.w} × {out.h} px · ~{Math.max(0.1, (out.w * out.h) / 1e6).toFixed(out.w * out.h >= 9.5e6 ? 0 : 1)} MP</p>}
      </Section>
      {spacesFor(opts.format, opts.bits).length > 1 && <Section title="Colour">
        <Seg label="Colour space" value={opts.space} onChange={(space) => set({ space })} options={spacesFor(opts.format, opts.bits).map((s) => [s, SPACE[s][0], SPACE[s][1] ? `${SPACE[s][1]} The profile is always embedded.` : undefined])} />
        {opts.format === 'tiff' && opts.bits === 8 && <p className="xo-note">ProPhoto RGB needs 16-bit TIFF.</p>}
        {opts.space === 'gray' && <p className="xo-note">Saved as a single grey channel.</p>}
      </Section>}
      <Section title="Metadata">
        <Seg label="Metadata" value={opts.exif} onChange={(exif) => set({ exif })} options={[['none', 'None'], ['camera', 'Camera info', 'Make, model, lens, exposure, date. Never location.']]} />
        {opts.space === 'srgb' ? (
          <label className="xo-check">
            <input type="checkbox" checked={opts.icc} onChange={(e) => set({ icc: e.target.checked })} />
            <span>Embed sRGB profile</span>
          </label>
        ) : (
          <p className="xo-note">The {SPACE[opts.space][0]} profile is embedded.</p>
        )}
        {(opts.format === 'webp' || opts.format === 'avif') && <p className="xo-note">WebP and AVIF files don't carry camera info or the profile yet.</p>}
      </Section>
      <Section title="Sharpen">
        <Seg label="Output sharpening" value={opts.sharpen.target} onChange={(target) => set({ sharpen: { ...opts.sharpen, target } })} options={[['off', 'Off'], ['screen', 'Screen'], ['matte', 'Matte'], ['glossy', 'Glossy']]} />
        {opts.sharpen.target !== 'off' && <Seg label="Sharpen amount" value={opts.sharpen.amount} onChange={(amount) => set({ sharpen: { ...opts.sharpen, amount } })} options={[['low', 'Low'], ['std', 'Standard'], ['high', 'High']]} />}
      </Section>
      <Section title="Name">
        <input className="xo-text" value={opts.nameTemplate} onChange={(e) => set({ nameTemplate: e.target.value })} onBlur={() => !opts.nameTemplate.trim() && set({ nameTemplate: DEFAULT_EXPORT.nameTemplate })} maxLength={120} aria-label="File name template" spellCheck={false} />
        <p className="xo-note">
          {'{name} {date} {n} {w} {h} {camera}'} → <b>{sample}.{FORMAT_EXT[opts.format]}</b>
        </p>
      </Section>
      <Section title="Watermark">
        <input className="xo-text" value={wm?.text ?? ''} onChange={(e) => (e.target.value.trim() ? setWm({ text: e.target.value }) : set({ watermark: null }))} placeholder="Text, e.g. © Your name (empty = none)" maxLength={80} aria-label="Watermark text" />
        {wm && (
          <>
            <Row label="Corner">
              <Seg label="Watermark corner" value={wm.corner} onChange={(corner) => setWm({ corner })} options={CORNERS.map(([v, t, tip]) => [v, t, tip])} />
            </Row>
            <Row label="Size">
              <input className="xo-range" type="range" min={1} max={10} step={0.5} value={wm.sizePct} onChange={(e) => setWm({ sizePct: Number(e.target.value) })} aria-label="Watermark size" />
              <span className="xo-val">{wm.sizePct}%</span>
            </Row>
            <Row label="Opacity">
              <input className="xo-range" type="range" min={10} max={100} step={5} value={Math.round(wm.opacity * 100)} onChange={(e) => setWm({ opacity: Number(e.target.value) / 100 })} aria-label="Watermark opacity" />
              <span className="xo-val">{Math.round(wm.opacity * 100)}%</span>
            </Row>
          </>
        )}
      </Section>
    </>
  )
}

/**
 * Desktop: every section. Phone (`compact`): Format and Quality, with the rest folded into one "More options" section
 * that scrolls inside the drawer.
 */
export function ExportOptionsPanel({ opts, set, formats, compact, hdrOk, srcSize, estimate, headroom }: { opts: ExportOptions; set: (p: Partial<ExportOptions>) => void; formats: Set<ExportFormat>; compact?: boolean; hdrOk?: boolean; srcSize?: { w: number; h: number } | null; /** The size estimate, under the quality. */ estimate?: ReactNode; /** The HDR headroom meter, by the HDR option. */ headroom?: ReactNode }) {
  const [more, setMore] = useState(false)
  if (!compact) {
    return (
      <div className="xo">
        <Section title="Format & quality">
          <FormatAndQuality opts={opts} set={set} formats={formats} hdrOk={hdrOk} estimate={estimate} headroom={headroom} />
        </Section>
        <Rest opts={opts} set={set} srcSize={srcSize} />
      </div>
    )
  }
  return (
    <div className="xo xo-phone">
      <FormatAndQuality opts={opts} set={set} formats={formats} hdrOk={hdrOk} estimate={estimate} headroom={headroom} />
      <button className="imd-link xo-more" onClick={() => setMore((v) => !v)} aria-expanded={more}>
        More options <span>{more ? 'Hide' : 'Size, metadata, sharpen, name, watermark'}</span>
      </button>
      {more && (
        <div className="xo-scroll">
          <Rest opts={opts} set={set} srcSize={srcSize} />
        </div>
      )}
    </div>
  )
}
