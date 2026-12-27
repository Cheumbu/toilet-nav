/**
 * v0.6.0 — 크기 상한 LRU 맵(항목 수 + 가중치 바이트).
 *
 *  - `get` 은 최근 사용으로 갱신한다(Map 재삽입).
 *  - `set` 은 항목 수·가중치 상한을 넘으면 가장 오래 안 쓴 항목부터 버린다.
 *  - 한 항목의 가중치가 상한보다 크면 저장하지 않는다(메모리 상한 보장).
 *  - 메모리 번들 캐시(`loader.ts` 한국 roads/kr)·`ofmTileMemo` 에 쓴다.
 */
export class BoundedLru<K, V> {
  private map = new Map<K, { value: V; weight: number }>()
  private usedWeight = 0

  constructor(readonly maxEntries: number, readonly maxWeight: number = Number.POSITIVE_INFINITY) {}

  get size(): number {
    return this.map.size
  }

  /** 저장된 가중치 합(바이트 추정) */
  get weight(): number {
    return this.usedWeight
  }

  get(key: K): V | undefined {
    const e = this.map.get(key)
    if (!e) return undefined
    this.map.delete(key)
    this.map.set(key, e)
    return e.value
  }

  has(key: K): boolean {
    return this.map.has(key)
  }

  set(key: K, value: V, weight = 1): void {
    const w = Number.isFinite(weight) && weight > 0 ? weight : 1
    const prev = this.map.get(key)
    if (prev) {
      this.map.delete(key)
      this.usedWeight -= prev.weight
    }
    if (w > this.maxWeight || this.maxEntries <= 0) return
    this.map.set(key, { value, weight: w })
    this.usedWeight += w
    for (const [k, e] of this.map) {
      if (this.map.size <= this.maxEntries && this.usedWeight <= this.maxWeight) break
      this.map.delete(k)
      this.usedWeight -= e.weight
    }
  }

  delete(key: K): boolean {
    const e = this.map.get(key)
    if (!e) return false
    this.map.delete(key)
    this.usedWeight -= e.weight
    return true
  }

  clear(): void {
    this.map.clear()
    this.usedWeight = 0
  }

  keys(): K[] {
    return [...this.map.keys()]
  }
}
