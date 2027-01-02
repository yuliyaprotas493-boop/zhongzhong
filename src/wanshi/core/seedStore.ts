import type { SeedShape } from './seedShape'
// A claim and its result share the same unique key. Reading a save never queues work.
export type SeedKey = [slot: string, branch: string, message: string]
export const kinds = ['画一张', '朗读', '短片', '小游戏', '人物卡', '可视化', '组件'] as const
export type SeedKind = (typeof kinds)[number]
export interface SeedRecord {
  shape?: SeedShape
  kind?: SeedKind
  fingerprint?: string
  disliked?: boolean
  bytes?: number
  key: SeedKey
  state: 'pending' | 'ready' | 'failed' | 'retired'
  at: number
  seen?: boolean
  liked?: boolean
}
let opening: Promise<IDBDatabase> | undefined
function database() {
  return (opening ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('wanshi-story-seeds', 2)
    let blocked = false
    request.onblocked = () => {
      blocked = true
      reject(Error('Close other story tabs to finish upgrade'))
    }
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains('items')) {
        request.result.createObjectStore('items', { keyPath: 'key' })
        request.result.createObjectStore('images')
      }
      request.result.createObjectStore('desk')
    }
    request.onsuccess = () => {
      if (blocked) {
        request.result.close()
        return
      }
      request.result.onversionchange = () => {
        request.result.close()
        opening = undefined
      }
      resolve(request.result)
    }
    request.onerror = () => reject(request.error)
  }).catch((error) => {
    opening = undefined
    throw error
  }))
}

async function run<T>(
  mode: IDBTransactionMode,
  work: (items: IDBObjectStore, images: IDBObjectStore, desk: IDBObjectStore) => IDBRequest<T>,
) {
  const db = await database()
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction(['items', 'images', 'desk'], mode)
    tx.onabort = () => reject(tx.error)
    const req = work(tx.objectStore('items'), tx.objectStore('images'), tx.objectStore('desk'))
    tx.oncomplete = () => resolve(req.result)
  })
}

export async function claimSeed(key: SeedKey, kind: SeedKind = '画一张', fingerprint?: string) {
  let repeated = false
  await run('readwrite', (items) => {
    const prefix = key.slice(0, 2)
    const read = items.getAll(IDBKeyRange.bound(prefix, [...prefix, []]))
    read.onsuccess = () => {
      if (fingerprint && read.result.some((row: SeedRecord) => row.fingerprint === fingerprint)) {
        repeated = true
        return
      }
      items.add({ key, kind, fingerprint, state: 'pending', at: Date.now() })
    }
    return read
  })
  if (repeated) throw new DOMException('duplicate scene', 'ConstraintError')
}
export function seedRecords(slot: string, branch: string): Promise<SeedRecord[]> {
  const prefix = [slot, branch]
  return run('readonly', (items) => items.getAll(IDBKeyRange.bound(prefix, [...prefix, []])))
}
export function seedImage(key: SeedKey): Promise<Blob | undefined> {
  return run('readonly', (_, images) => images.get(key))
}
export function changeSeed(
  key: SeedKey,
  patch: Partial<Pick<SeedRecord, 'seen' | 'liked' | 'disliked' | 'shape'>>,
  image?: Blob,
  failed = false,
) {
  return run('readwrite', (items, images) => {
    const read = items.get(key)
    read.onsuccess = () => {
      const row: SeedRecord | undefined = read.result
      if (!row) return
      if (image && row.state === 'pending') {
        images.add(image, key)
        row.state = 'ready'
        row.bytes = image.size
      } else if (failed && row.state === 'pending') row.state = 'failed'
      items.put({ ...row, ...patch })
    }
    return read
  })
}
// On reopening a book, only the newest 48 unpinned images keep their pixels.
// Keep the small receipt so that even an old publication cannot be billed twice.
export function trimSeeds(slot: string, branch: string, protectedId?: string) {
  const prefix = [slot, branch]
  return run('readwrite', (items, images) => {
    const query = items.getAll(IDBKeyRange.bound(prefix, [...prefix, []]))
    query.onsuccess = () => {
      const records: SeedRecord[] = query.result
      const unpinned = records.filter((row) => row.state === 'ready' && !row.liked)
      let bytes = 0,
        count = 0
      for (const row of unpinned.sort((a, b) => b.at - a.at)) {
        if (row.key[2] === protectedId) continue
        bytes += row.bytes || 0
        if (!row.disliked && ++count <= 48 && bytes <= 96 * 1024 * 1024) continue
        images.delete(row.key)
        items.put({ ...row, state: 'retired' })
      }
    }
    return query
  })
}
export function forgetSeeds(slot: string) {
  const range = IDBKeyRange.bound([slot], [slot, []])
  return run('readwrite', (items, images, desk) => {
    desk.delete(range)
    images.delete(range)
    return items.delete(range)
  })
}

export type Discussion = { id: string; question: string; answer: string; scene: string }
export type Desk = { history: Discussion[]; adopted: { id: string; text: string }[] }
export function deskState(key: SeedKey): Promise<Desk> {
  return run('readonly', (_, __, desk) => desk.get(key)).then((x) => x ?? { history: [], adopted: [] })
}
export async function editDesk(key: SeedKey, change: (state: Desk) => void) {
  await run('readwrite', (_, __, desk) => {
    const read = desk.get(key)
    read.onsuccess = () => {
      const state: Desk = read.result ?? { history: [], adopted: [] }
      change(state)
      state.history = state.history.slice(-16)
      state.adopted = state.adopted.slice(-8)
      desk.put(state, key)
    }
    return read
  })
  return deskState(key)
}
