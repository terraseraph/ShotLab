import { describe, expect, it } from 'vitest'
import { newSidecar, parseSidecar, sidecarName, type Sidecar } from './sidecar'

const good = (): Sidecar => newSidecar({ name: 'a.jpg', size: 10, modified: 5 }, { exposure: 1 }, 'test/1')

describe('sidecar', () => {
  it('names the file next to the photo', () => expect(sidecarName('IMG_1.CR3')).toBe('IMG_1.CR3.json'))

  it('newSidecar makes one active v1 version', () => {
    const s = good()
    expect(s).toMatchObject({ format: 'shotlab/recipe', version: 1, active: 'v1', writer: 'test/1' })
    expect(s.versions).toEqual([{ id: 'v1', name: 'Original edit', recipe: { exposure: 1 } }])
  })

  it('round-trips through JSON', () => {
    const s = good()
    expect(parseSidecar(JSON.stringify(s))).toEqual(s)
    expect(parseSidecar(JSON.stringify(s, null, 2))).toEqual(s)
  })

  it('keeps fields it does not know (ShotDrop may add them)', () => {
    const s = { ...good(), future: { a: 1 }, versions: [{ id: 'v1', name: 'x', recipe: {}, extra: 'keep' }] }
    const back = parseSidecar(JSON.stringify(s)) as unknown as typeof s
    expect(back.future).toEqual({ a: 1 })
    expect(back.versions[0]!.extra).toBe('keep')
  })

  it('rejects other versions and formats', () => {
    expect(parseSidecar(JSON.stringify({ ...good(), version: 2 }))).toBeNull()
    expect(parseSidecar(JSON.stringify({ ...good(), version: '1' }))).toBeNull()
    expect(parseSidecar(JSON.stringify({ ...good(), format: 'shotdrop/recipe' }))).toBeNull()
  })

  it.each(['', '{', 'not json', 'null', '42', '"str"', '[]', '{}', 'true'])('returns null for %j', (t) => expect(parseSidecar(t)).toBeNull())

  it('rejects malformed versions', () => {
    const bad = (versions: unknown, active: unknown = 'v1') => parseSidecar(JSON.stringify({ ...good(), versions, active }))
    expect(bad('nope')).toBeNull()
    expect(bad([null])).toBeNull()
    expect(bad([{ id: 'v1', name: 'x' }])).toBeNull() // no recipe
    expect(bad([{ id: 'v1', name: 'x', recipe: 'r' }])).toBeNull()
    expect(bad([{ id: 1, name: 'x', recipe: {} }])).toBeNull()
    expect(bad([{ id: 'v1', recipe: {} }])).toBeNull() // no name
    expect(bad([{ id: 'v1', name: 'x', recipe: {} }], 7)).toBeNull()
  })

  // Observation, not asserted as a bug: `active` may name a version that does not exist; callers must cope.
  it('accepts an active id with no matching version (callers must handle it)', () => {
    expect(parseSidecar(JSON.stringify({ ...good(), active: 'gone' }))).not.toBeNull()
  })
})
