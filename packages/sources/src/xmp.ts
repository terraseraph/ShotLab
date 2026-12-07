/**
 * Star ratings and pick/reject flags in an XMP sidecar (`<photo>.xmp`, next to the original, where Lightroom, Bridge
 * and darktable also look). Only two things are ever touched; every other byte of an existing file is kept.
 *
 *   xmp:Rating      0-5 stars. Written for stars only.
 *   shotlab:Flag    "pick" | "reject" (absent = no flag)
 *
 * Reject is NOT written as xmp:Rating="-1" (the XMP spec's reject): that would erase the star count, and un-rejecting
 * would not bring it back. On read, a foreign xmp:Rating of -1 is still understood as a reject.
 *
 * This is a small text edit, not an XML parser: it handles the attribute form (`xmp:Rating="3"`) and the element form
 * (`<xmp:Rating>3</xmp:Rating>`) on the first rdf:Description, which is what the common tools write.
 */
export interface Marks {
  /** 0-5 */
  rating: number
  flag: 1 | -1 | 0
}

export const XMP_NS = 'http://ns.shotlab.app/1.0/'
const XMP_URI = 'http://ns.adobe.com/xap/1.0/'

export const xmpName = (photoName: string): string => photoName.replace(/\.[^./\\]+$/, '') + '.xmp'

const clampRating = (n: number): number => (Number.isFinite(n) ? Math.max(0, Math.min(5, Math.round(n))) : 0)

/** `name="v"` / `name='v'` as an attribute anywhere in the text, or the element `<name>v</name>`. */
function read(xmp: string, name: string): string | null {
  const attr = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(xmp)
  if (attr) return attr[1] ?? attr[2] ?? ''
  const el = new RegExp(`<${name}>([^<]*)</${name}>`).exec(xmp)
  return el ? el[1]!.trim() : null
}

/** What the file says. Anything missing or unreadable reads as unrated and unflagged. */
export function parseMarks(xmp: string): Marks {
  const r = Number(read(xmp, 'xmp:Rating'))
  const f = read(xmp, 'shotlab:Flag')
  const flag: Marks['flag'] = f === 'pick' ? 1 : f === 'reject' || r === -1 ? -1 : 0
  return { rating: clampRating(r), flag }
}

/** Remove one attribute or element, keeping everything around it. */
function drop(xmp: string, name: string): string {
  return xmp
    .replace(new RegExp(`\\s+${name}\\s*=\\s*(?:"[^"]*"|'[^']*')`), '')
    .replace(new RegExp(`\\s*<${name}>[^<]*</${name}>`), '')
}

const TEMPLATE = (attrs: string): string =>
  `<?xpacket begin="\uFEFF" id="W5M0MpCehiHzreSzNTczkc9d"?>\n<x:xmpmeta xmlns:x="adobe:ns:meta/">\n <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">\n  <rdf:Description rdf:about="" xmlns:xmp="${XMP_URI}" xmlns:shotlab="${XMP_NS}"${attrs}/>\n </rdf:RDF>\n</x:xmpmeta>\n<?xpacket end="w"?>\n`

/**
 * Set rating and flag in `xmp` (null = no file yet) and return the new text. A rating of 0 with no flag removes our
 * attributes again, so an unmarked photo never gets a pointless sidecar content.
 */
export function mergeMarks(xmp: string | null, m: Marks): string {
  const rating = clampRating(m.rating)
  const attrs = (rating ? ` xmp:Rating="${rating}"` : '') + (m.flag ? ` shotlab:Flag="${m.flag === 1 ? 'pick' : 'reject'}"` : '')
  if (xmp === null || !/<rdf:Description\b/.test(xmp)) return TEMPLATE(attrs)
  let out = drop(drop(xmp, 'xmp:Rating'), 'shotlab:Flag')
  // add the namespaces the new attributes need, then the attributes, to the first rdf:Description
  out = out.replace(/<rdf:Description\b([^>]*?)(\/?)>/, (_all, rest: string, close: string) => {
    let r = rest
    if (attrs.includes('xmp:') && !/xmlns:xmp\s*=/.test(r)) r += ` xmlns:xmp="${XMP_URI}"`
    if (attrs.includes('shotlab:') && !/xmlns:shotlab\s*=/.test(r)) r += ` xmlns:shotlab="${XMP_NS}"`
    return `<rdf:Description${r}${attrs}${close}>`
  })
  return out
}
