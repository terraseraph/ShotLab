import { posix } from 'node:path'
import type { ConnectRequest, ProfileInput, Protocol } from './types'

// Every argument from the renderer goes through here before it touches the network or disk.

export const MAX_WRITE = 256 << 20
export const DEFAULT_PORT: Record<Protocol, number> = { ftp: 21, ftps: 21, sftp: 22 }

const bad = (what: string): never => {
  throw new Error(`Invalid ${what}`)
}
const BACKSLASH = String.fromCharCode(92)
const CONTROL =/[\x00-\x1f\x7f]/

function text(v: unknown, what: string, max: number, min = 0): string {
  if (typeof v !== 'string' || v.length > max || v.length < min || CONTROL.test(v)) bad(what)
  return v as string
}

/** A path below a session's root, as '/'-joined clean segments ('' is the root). Throws on `..`, control characters and backslashes. */
export function cleanRel(rel: unknown): string {
  const s = text(rel, 'path', 4096)
  if (s.includes(BACKSLASH)) bad('path')
  const out: string[] = []
  for (const part of s.split('/')) {
    if (part === '' || part === '.') continue
    if (part === '..') bad('path (cannot leave the folder)')
    out.push(part)
  }
  return out.join('/')
}

/** A session's start folder, normalised: '' or an absolute posix path without a trailing slash. */
export function cleanRoot(root: unknown): string {
  const s = text(root, 'start folder', 4096)
  if (s.includes(BACKSLASH)) bad('start folder')
  if (s.trim() === '') return ''
  const n = posix.normalize(s.trim().startsWith('/') ? s.trim() : '/' + s.trim())
  return n === '/' ? '/' : n.replace(/\/+$/, '')
}

/** The server path for a source-relative path. `root` is absolute (already resolved). */
export function joinUnder(root: string, rel: unknown): string {
  if (!root.startsWith('/')) bad('root')
  const r = cleanRel(rel)
  const out = !r ? root : root === '/' ? '/' + r : `${root}/${r}`
  if (out !== root && !out.startsWith(root === '/' ? '/' : root + '/')) bad('path')
  return out
}

/** A name from a server listing that is safe to use as one path segment. */
export const safeName = (n: string): boolean => n !== '' && n !== '.' && n !== '..' && !n.includes('/') && !n.includes(BACKSLASH) && !CONTROL.test(n)

const ID = /^[A-Za-z0-9_-]{1,64}$/
export const parseId = (v: unknown, what = 'id'): string => (typeof v === 'string' && ID.test(v) ? v : bad(what))

const obj = (v: unknown, what: string): Record<string, unknown> => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : bad(what))
const optText = (v: unknown, what: string, max: number): string | undefined => (v === undefined || v === null ? undefined : text(v, what, max))

export function parseProfile(x: unknown): ProfileInput {
  const o = obj(x, 'connection')
  const protocol = o.protocol
  if (protocol !== 'ftp' && protocol !== 'ftps' && protocol !== 'sftp') bad('protocol')
  const p = protocol as Protocol
  const host = text(o.host, 'host', 253, 1)
  if (!/^[A-Za-z0-9._:\-[\]]+$/.test(host)) bad('host')
  const port = o.port === undefined ? DEFAULT_PORT[p] : o.port
  if (typeof port !== 'number' || !Number.isInteger(port) || port < 1 || port > 65535) bad('port')
  const keyPath = optText(o.keyPath, 'key file', 1024)
  if (keyPath && p !== 'sftp') bad('key file (SFTP only)')
  if (o.acceptSelfSigned !== undefined && typeof o.acceptSelfSigned !== 'boolean') bad('certificate option')
  return {
    ...(o.id === undefined ? {} : { id: parseId(o.id) }),
    name: optText(o.name, 'name', 100)?.trim() || host,
    protocol: p,
    host,
    port: port as number,
    username: text(o.username, 'user name', 256, 1),
    ...(keyPath ? { keyPath } : {}),
    root: cleanRoot(o.root ?? ''),
    acceptSelfSigned: p === 'ftps' && o.acceptSelfSigned === true,
    password: optText(o.password, 'password', 1024),
    passphrase: optText(o.passphrase, 'passphrase', 1024)
  }
}

export function parseConnect(x: unknown): ConnectRequest {
  const o = obj(x, 'request')
  if ('profileId' in o) return { profileId: parseId(o.profileId, 'connection'), password: optText(o.password, 'password', 1024), passphrase: optText(o.passphrase, 'passphrase', 1024) }
  return { profile: parseProfile(o.profile), save: o.save === true }
}

export const MAX_RANGE = 16 << 20

/** A byte range of a file: integers, a bounded length. */
export function parseRange(offset: unknown, length: unknown): { offset: number; length: number } {
  if (typeof offset !== 'number' || !Number.isSafeInteger(offset) || offset < 0) bad('offset')
  if (typeof length !== 'number' || !Number.isInteger(length) || length < 1 || length > MAX_RANGE) bad('length')
  return { offset: offset as number, length: length as number }
}

export function parseBytes(v: unknown): Buffer {
  const b = v instanceof ArrayBuffer ? Buffer.from(v) : ArrayBuffer.isView(v) ? Buffer.from(v.buffer, v.byteOffset, v.byteLength) : bad('data')
  if ((b as Buffer).length > MAX_WRITE) bad('data (too large)')
  return b as Buffer
}
