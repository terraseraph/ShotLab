/**
 * A tiny IndexedDB key-value store: presets, and sidecars for sources that can't be written to (picked files).
 * Every call degrades to "not stored" when IndexedDB is unavailable (private windows, blocked storage).
 */
const DB = 'shotlab'
const STORE = 'kv'
let opening: Promise<IDBDatabase | null> | null = null

function open(): Promise<IDBDatabase | null> {
  opening ??= new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB, 1)
      req.onupgradeneeded = () => req.result.createObjectStore(STORE)
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => resolve(null)
      req.onblocked = () => resolve(null)
    } catch {
      resolve(null)
    }
  })
  return opening
}

function run<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T | undefined> {
  return open().then(
    (db) =>
      new Promise<T | undefined>((resolve) => {
        if (!db) return resolve(undefined)
        try {
          const req = fn(db.transaction(STORE, mode).objectStore(STORE))
          req.onsuccess = () => resolve(req.result)
          req.onerror = () => resolve(undefined)
        } catch {
          resolve(undefined)
        }
      })
  )
}

export const idb = {
  get: <T>(key: string): Promise<T | undefined> => run<T>('readonly', (s) => s.get(key) as IDBRequest<T>),
  set: (key: string, value: unknown): Promise<void> => run('readwrite', (s) => s.put(value, key)).then(() => undefined),
  del: (key: string): Promise<void> => run('readwrite', (s) => s.delete(key)).then(() => undefined)
}
