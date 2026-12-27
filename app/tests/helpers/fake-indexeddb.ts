/**
 * v0.6.0 — 테스트용 최소 IndexedDB 구현(in-memory fake).
 *
 *  - 캐시·오프라인 팩 저장소가 쓰는 부분만 구현한다:
 *    open(버전 업그레이드) · createObjectStore · createIndex · transaction · get · put · delete ·
 *    clear · getAll · getAllKeys · openCursor(store/index, KeyRange) · count · abort.
 *  - 요청·커서 콜백은 queueMicrotask 로 비동기 전달, 트랜잭션 완료는 setTimeout(0) —
 *    실제 IndexedDB 처럼 "req 성공 콜백 안에서 다음 요청을 이어 보내는" 코드가 동작한다.
 *  - 구조화 복제는 structuredClone 으로 실제처럼 복사한다.
 *  - 실패 시뮬레이션: factory.failOpenWith(열기 실패) · factory.failPutWith(저장 공간 부족 등) ·
 *    factory.getAllCalls(전체 조회 호출 기록 — "put 마다 getAll 금지" 회귀 검증용).
 */
export type FakeKey = number | string | Date | FakeKey[]

interface StoreData {
  name: string
  keyPath: string
  records: Map<string, { key: FakeKey; value: unknown }>
  indexes: Map<string, { name: string; keyPath: string | string[] }>
}

function keyRank(k: FakeKey): number {
  if (typeof k === 'number') return 1
  if (k instanceof Date) return 2
  if (typeof k === 'string') return 3
  return 4 // array
}

export function compareKeys(a: FakeKey, b: FakeKey): number {
  const ra = keyRank(a)
  const rb = keyRank(b)
  if (ra !== rb) return ra - rb
  if (ra === 4) {
    const aa = a as FakeKey[]
    const bb = b as FakeKey[]
    const n = Math.min(aa.length, bb.length)
    for (let i = 0; i < n; i++) {
      const c = compareKeys(aa[i], bb[i])
      if (c !== 0) return c
    }
    return aa.length - bb.length
  }
  if (ra === 2) return (a as Date).getTime() - (b as Date).getTime()
  if (ra === 1) return (a as number) - (b as number)
  return (a as string) < (b as string) ? -1 : (a as string) > (b as string) ? 1 : 0
}

function serKey(k: FakeKey): string {
  return JSON.stringify(k, (_key, v: unknown) => (v instanceof Date ? { __date: v.getTime() } : v))
}

function extractByPath(value: unknown, path: string | string[]): FakeKey | undefined {
  // 배열 keyPath 는 실제 IndexedDB 처럼 **복합 키**(value.layer, value.at → [layer, at])
  if (Array.isArray(path)) {
    const out: FakeKey[] = []
    for (const p of path) {
      const k = extractByPath(value, p)
      if (k === undefined) return undefined
      out.push(k)
    }
    return out
  }
  let cur: unknown = value
  for (const p of path.split('.')) {
    if (cur == null || typeof cur !== 'object') return undefined
    cur = (cur as Record<string, unknown>)[p]
  }
  if (cur === undefined || cur === null) return undefined
  if (typeof cur === 'object' && !(cur instanceof Date) && !Array.isArray(cur)) return undefined
  return cur as FakeKey
}

export class FakeDomException extends Error {
  code?: number
  constructor(name: string, message: string = name, code?: number) {
    super(message)
    this.name = name
    this.code = code
  }
}

export class FakeKeyRange {
  constructor(
    readonly lower: FakeKey | undefined,
    readonly upper: FakeKey | undefined,
    readonly lowerOpen = false,
    readonly upperOpen = false,
  ) {}

  includes(k: FakeKey): boolean {
    if (this.lower !== undefined) {
      const c = compareKeys(k, this.lower)
      if (c < 0 || (c === 0 && this.lowerOpen)) return false
    }
    if (this.upper !== undefined) {
      const c = compareKeys(k, this.upper)
      if (c > 0 || (c === 0 && this.upperOpen)) return false
    }
    return true
  }

  static bound(lower: FakeKey, upper: FakeKey, lowerOpen = false, upperOpen = false): FakeKeyRange {
    return new FakeKeyRange(lower, upper, lowerOpen, upperOpen)
  }
  static only(key: FakeKey): FakeKeyRange {
    return new FakeKeyRange(key, key, false, false)
  }
  static lowerBound(lower: FakeKey, lowerOpen = false): FakeKeyRange {
    return new FakeKeyRange(lower, undefined, lowerOpen, false)
  }
  static upperBound(upper: FakeKey, upperOpen = false): FakeKeyRange {
    return new FakeKeyRange(undefined, upper, false, upperOpen)
  }
}

export class FakeRequest<T> {
  result: T | undefined = undefined
  error: unknown = null
  onsuccess: ((ev?: unknown) => void) | null = null
  onerror: ((ev?: unknown) => void) | null = null
  onupgradeneeded: ((ev?: unknown) => void) | null = null
  onblocked: ((ev?: unknown) => void) | null = null
  transaction: FakeTransaction | null = null
}

interface CursorEntry {
  key: FakeKey
  value: unknown
  primaryKey: FakeKey
}

class FakeCursor {
  constructor(
    private entries: CursorEntry[],
    private idx: number,
    private req: FakeRequest<FakeCursor | null>,
    private tx: FakeTransaction,
  ) {}

  get value(): unknown {
    return structuredClone(this.entries[this.idx].value)
  }
  get key(): FakeKey {
    return this.entries[this.idx].key
  }
  get primaryKey(): FakeKey {
    return this.entries[this.idx].primaryKey
  }

  continue(): void {
    this.idx += 1
    this.fire()
  }

  private fire(): void {
    const idx = this.idx
    queueMicrotask(() => {
      if (this.tx.failed()) {
        this.req.error = this.tx.error
        this.req.onerror?.()
        return
      }
      if (idx >= this.entries.length) {
        this.req.result = null
        this.req.onsuccess?.()
        return
      }
      this.req.result = new FakeCursor(this.entries, idx, this.req, this.tx)
      this.req.onsuccess?.()
    })
  }
}

export class FakeTransaction {
  oncomplete: ((ev?: unknown) => void) | null = null
  onerror: ((ev?: unknown) => void) | null = null
  onabort: ((ev?: unknown) => void) | null = null
  error: unknown = null
  private errored = false
  private abortedByUser = false
  private completed = false
  private completionScheduled = false

  constructor(
    readonly db: FakeDatabase,
    readonly mode: 'readonly' | 'readwrite' | 'versionchange',
    readonly storeNames: string[],
  ) {
    for (const n of storeNames) {
      if (!db.stores.has(n)) throw new FakeDomException('NotFoundError', `no such store: ${n}`)
    }
  }

  failed(): boolean {
    return this.errored || this.abortedByUser
  }

  abort(): void {
    if (this.completed || this.errored) return
    this.abortedByUser = true
    this.error = new FakeDomException('AbortError', 'The transaction was aborted')
    queueMicrotask(() => {
      this.onerror?.()
      this.onabort?.()
    })
  }

  fail(err: unknown): void {
    if (this.completed || this.errored) return
    this.error = err
    this.errored = true
    queueMicrotask(() => {
      this.onerror?.()
      this.onabort?.()
    })
  }

  scheduleComplete(): void {
    if (this.completionScheduled || this.completed) return
    this.completionScheduled = true
    setTimeout(() => {
      if (this.completed || this.errored || this.abortedByUser) return
      this.completed = true
      this.oncomplete?.()
    }, 0)
  }

  objectStore(name: string): FakeObjectStore {
    const data = this.db.stores.get(name)
    if (!data) throw new FakeDomException('NotFoundError', `no such store: ${name}`)
    if (this.mode !== 'versionchange' && !this.storeNames.includes(name)) {
      throw new FakeDomException('NotFoundError', `store not in transaction: ${name}`)
    }
    return new FakeObjectStore(this, data)
  }
}

class FakeIndex {
  constructor(
    private tx: FakeTransaction,
    private data: StoreData,
    readonly name: string,
    readonly keyPath: string | string[],
  ) {}

  openCursor(range?: FakeKeyRange | null): FakeRequest<FakeCursor | null> {
    const req = new FakeRequest<FakeCursor | null>()
    req.transaction = this.tx
    this.tx.scheduleComplete()
    const entries: CursorEntry[] = [...this.data.records.values()]
      .map((r) => {
        const ikey = extractByPath(r.value, this.keyPath)
        return ikey === undefined ? null : { key: ikey, value: r.value, primaryKey: r.key }
      })
      .filter((e): e is CursorEntry => e !== null)
      .filter((e) => !range || range.includes(e.key))
      .sort((a, b) => compareKeys(a.key, b.key) || compareKeys(a.primaryKey, b.primaryKey))
    queueMicrotask(() => {
      if (this.tx.failed()) {
        req.error = this.tx.error
        req.onerror?.()
        return
      }
      req.result = entries.length > 0 ? new FakeCursor(entries, 0, req, this.tx) : null
      req.onsuccess?.()
    })
    return req
  }

  getAll(range?: FakeKeyRange | null): FakeRequest<unknown[]> {
    const req = new FakeRequest<unknown[]>()
    this.tx.scheduleComplete()
    const out = [...this.data.records.values()]
      .map((r) => ({ key: extractByPath(r.value, this.keyPath), value: r.value }))
      .filter((e): e is { key: FakeKey; value: unknown } => e.key !== undefined)
      .filter((e) => !range || range.includes(e.key))
      .sort((a, b) => compareKeys(a.key, b.key))
      .map((e) => structuredClone(e.value))
    queueMicrotask(() => {
      req.result = out
      req.onsuccess?.()
    })
    return req
  }
}

export class FakeObjectStore {
  constructor(private tx: FakeTransaction, private data: StoreData) {}

  private deliver<T>(req: FakeRequest<T>, produce: () => T): FakeRequest<T> {
    this.tx.scheduleComplete()
    queueMicrotask(() => {
      if (this.tx.failed()) {
        req.error = this.tx.error
        req.onerror?.()
        return
      }
      try {
        const r = produce()
        req.result = r
        req.onsuccess?.()
      } catch (e) {
        req.error = e
        this.tx.fail(e)
        req.onerror?.()
      }
    })
    return req
  }

  get(key: FakeKey): FakeRequest<unknown> {
    const req = new FakeRequest<unknown>()
    req.transaction = this.tx
    return this.deliver(req, () => {
      const rec = this.data.records.get(serKey(key))
      return rec ? structuredClone(rec.value) : undefined
    })
  }

  put(value: unknown): FakeRequest<FakeKey> {
    const req = new FakeRequest<FakeKey>()
    req.transaction = this.tx
    return this.deliver(req, () => {
      if (this.tx.mode === 'readonly') throw new FakeDomException('ReadOnlyError', 'readonly transaction')
      const factory = this.tx.db.factory
      const fail = factory?.failPutWith?.(this.data.name)
      if (fail) throw fail
      const key = extractByPath(value, this.data.keyPath)
      if (key === undefined) throw new FakeDomException('DataError', 'missing key')
      this.data.records.set(serKey(key), { key, value: structuredClone(value) })
      return key
    })
  }

  delete(key: FakeKey): FakeRequest<undefined> {
    const req = new FakeRequest<undefined>()
    return this.deliver(req, () => {
      if (this.tx.mode === 'readonly') throw new FakeDomException('ReadOnlyError', 'readonly transaction')
      this.data.records.delete(serKey(key))
      return undefined
    })
  }

  clear(): FakeRequest<undefined> {
    const req = new FakeRequest<undefined>()
    return this.deliver(req, () => {
      if (this.tx.mode === 'readonly') throw new FakeDomException('ReadOnlyError', 'readonly transaction')
      this.data.records.clear()
      return undefined
    })
  }

  getAll(): FakeRequest<unknown[]> {
    const req = new FakeRequest<unknown[]>()
    req.transaction = this.tx
    return this.deliver(req, () => {
      this.tx.db.factory?.getAllCalls.push({ db: this.tx.db.name, store: this.data.name })
      return [...this.data.records.values()].map((r) => structuredClone(r.value))
    })
  }

  getAllKeys(): FakeRequest<FakeKey[]> {
    const req = new FakeRequest<FakeKey[]>()
    return this.deliver(req, () => [...this.data.records.values()].map((r) => r.key))
  }

  count(): FakeRequest<number> {
    const req = new FakeRequest<number>()
    return this.deliver(req, () => this.data.records.size)
  }

  openCursor(range?: FakeKeyRange | null): FakeRequest<FakeCursor | null> {
    const req = new FakeRequest<FakeCursor | null>()
    req.transaction = this.tx
    this.tx.scheduleComplete()
    const entries: CursorEntry[] = [...this.data.records.values()]
      .filter((r) => !range || range.includes(r.key))
      .sort((a, b) => compareKeys(a.key, b.key))
      .map((r) => ({ key: r.key, value: r.value, primaryKey: r.key }))
    queueMicrotask(() => {
      if (this.tx.failed()) {
        req.error = this.tx.error
        req.onerror?.()
        return
      }
      req.result = entries.length > 0 ? new FakeCursor(entries, 0, req, this.tx) : null
      req.onsuccess?.()
    })
    return req
  }

  index(name: string): FakeIndex {
    const idx = this.data.indexes.get(name)
    if (!idx) throw new FakeDomException('NotFoundError', `no such index: ${name}`)
    return new FakeIndex(this.tx, this.data, idx.name, idx.keyPath)
  }

  createIndex(name: string, keyPath: string | string[]): void {
    this.data.indexes.set(name, { name, keyPath })
  }

  get indexNames(): { contains(n: string): boolean; length: number } {
    return { contains: (n: string) => this.data.indexes.has(n), length: this.data.indexes.size }
  }
}

export class FakeDatabase {
  stores = new Map<string, StoreData>()
  factory: FakeIndexedDBFactory | null = null

  constructor(readonly name: string, public version: number) {}

  get objectStoreNames(): { contains(n: string): boolean; length: number } {
    return { contains: (n: string) => this.stores.has(n), length: this.stores.size }
  }

  createObjectStore(name: string, opts: { keyPath?: string } = {}): {
    createIndex: (n: string, kp: string | string[]) => void
    indexNames: { contains(n: string): boolean; length: number }
  } {
    const data: StoreData = { name, keyPath: opts.keyPath ?? 'id', records: new Map(), indexes: new Map() }
    this.stores.set(name, data)
    return {
      createIndex: (n: string, kp: string | string[]) => {
        data.indexes.set(n, { name: n, keyPath: kp })
      },
      get indexNames() {
        return { contains: (n: string) => data.indexes.has(n), length: data.indexes.size }
      },
    }
  }

  transaction(storeNames: string | string[], mode: 'readonly' | 'readwrite' | 'versionchange' = 'readonly'): FakeTransaction {
    const names = Array.isArray(storeNames) ? storeNames : [storeNames]
    return new FakeTransaction(this, mode, names)
  }

  close(): void {
    /* no-op */
  }
}

export class FakeIndexedDBFactory {
  dbs = new Map<string, FakeDatabase>()
  /** 열기 실패 시뮬레이션(손상·프라이빗 브라우징) */
  failOpenWith: unknown = null
  /** put 실패 시뮬레이션(저장 공간 부족) — 스토어 이름을 받아 오류 또는 null */
  failPutWith: ((storeName: string) => unknown) | null = null
  /** getAll 호출 기록(전체 조회 금지 회귀 검증용) */
  getAllCalls: Array<{ db: string; store: string }> = []

  open(name: string, version?: number): FakeRequest<FakeDatabase> {
    const req = new FakeRequest<FakeDatabase>()
    if (this.failOpenWith) {
      queueMicrotask(() => {
        req.error = this.failOpenWith
        req.onerror?.()
      })
      return req
    }
    queueMicrotask(() => {
      const old = this.dbs.get(name)
      const oldVersion = old?.version ?? 0
      const target = version ?? (oldVersion || 1)
      if (old && target < old.version) {
        req.error = new FakeDomException('VersionError', 'requested version is older than current')
        req.onerror?.()
        return
      }
      if (!old || target > oldVersion) {
        const db = old ?? new FakeDatabase(name, target)
        db.version = target
        db.factory = this
        this.dbs.set(name, db)
        const tx = new FakeTransaction(db, 'versionchange', Array.from(db.stores.keys()))
        req.result = db
        req.transaction = tx
        try {
          req.onupgradeneeded?.()
        } catch (e) {
          tx.fail(e)
        }
        setTimeout(() => {
          if (tx.failed()) {
            req.error = tx.error
            req.onerror?.()
            return
          }
          req.onsuccess?.()
        }, 0)
      } else {
        old.factory = this
        req.result = old
        queueMicrotask(() => req.onsuccess?.())
      }
    })
    return req
  }
}

/** 전역 IDBKeyRange 를 가짜로 채운다 — 테스트 파일에서 한 번 호출 */
export function installFakeKeyRange(): void {
  ;(globalThis as unknown as { IDBKeyRange: typeof FakeKeyRange }).IDBKeyRange = FakeKeyRange as unknown as typeof FakeKeyRange
}

export function uninstallFakeKeyRange(): void {
  delete (globalThis as { IDBKeyRange?: unknown }).IDBKeyRange
}
