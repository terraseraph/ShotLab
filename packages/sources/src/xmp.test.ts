import { describe, expect, it } from 'vitest'
import { kindOf } from './files'
import { mergeMarks, parseMarks, xmpName } from './xmp'

const foreign = `<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
<rdf:Description rdf:about="" xmlns:xmp="http://ns.adobe.com/xap/1.0/" xmlns:dc="http://purl.org/dc/elements/1.1/" xmp:Rating="2" xmp:Label="Red">
<dc:title><rdf:Alt><rdf:li xml:lang="x-default">Beach</rdf:li></rdf:Alt></dc:title></rdf:Description></rdf:RDF></x:xmpmeta>`

describe('xmp marks', () => {
  it('names the sidecar after the photo without its extension', () => expect(xmpName('IMG_1.CR3')).toBe('IMG_1.xmp'))
  it('never lists .xmp files as photos', () => expect(kindOf('IMG_1.xmp')).toBeNull())

  it('round-trips a new file', () => {
    for (const m of [{ rating: 4, flag: 1 }, { rating: 0, flag: -1 }, { rating: 5, flag: 0 }] as const) expect(parseMarks(mergeMarks(null, m))).toEqual(m)
  })

  it('keeps unknown content when changing marks', () => {
    const out = mergeMarks(foreign, { rating: 5, flag: -1 })
    expect(out).toContain('xmp:Label="Red"')
    expect(out).toContain('Beach')
    expect(out).toContain('xmlns:dc=')
    expect(parseMarks(out)).toEqual({ rating: 5, flag: -1 })
    // clearing removes only our attributes, and the result still reads back
    const cleared = mergeMarks(out, { rating: 0, flag: 0 })
    expect(cleared).toContain('xmp:Label="Red"')
    expect(cleared).not.toContain('shotlab:Flag')
    expect(parseMarks(cleared)).toEqual({ rating: 0, flag: 0 })
  })

  it('reads the element form and a foreign reject', () => {
    expect(parseMarks('<xmp:Rating>3</xmp:Rating>')).toEqual({ rating: 3, flag: 0 })
    expect(parseMarks('<x xmp:Rating="-1"/>')).toEqual({ rating: 0, flag: -1 })
    const out = mergeMarks('<rdf:Description><xmp:Rating>3</xmp:Rating></rdf:Description>', { rating: 1, flag: 0 })
    expect(parseMarks(out).rating).toBe(1)
  })

  it('ignores junk', () => expect(parseMarks('not xml')).toEqual({ rating: 0, flag: 0 }))
})
