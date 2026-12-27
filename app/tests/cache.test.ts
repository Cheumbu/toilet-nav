import { describe, expect, it } from 'vitest'
import { MemoryLayerCache, planEviction } from '../src/data/cache.ts'

const b = (n: number) => new Uint8Array(n).fill(7)

describe('레이어별 캐시 (20MB 상한·LRU)', () => {
  it('레이어 키가 분리된다 (odbl / public-seoul / roads)', async () => {
    const c = new MemoryLayerCache(1000)
    await c.put('odbl', 'a', b(10))
    await c.put('public-seoul', 'a', b(20))
    await c.put('roads', 'a', b(30))
    expect((await c.get('odbl', 'a'))?.byteLength).toBe(10)
    expect((await c.get('public-seoul', 'a'))?.byteLength).toBe(20)
    expect((await c.get('roads', 'a'))?.byteLength).toBe(30)
    expect(await c.layerBytes('odbl')).toBe(10)
    expect(await c.bytesUsed()).toBe(60)
    await c.clear('public-seoul')
    expect(await c.get('public-seoul', 'a')).toBeNull()
    expect(await c.get('odbl', 'a')).not.toBeNull()
  })

  it('상한을 넘으면 오래된 것부터 지운다', async () => {
    const c = new MemoryLayerCache(100)
    await c.put('odbl', 'k1', b(40))
    await c.put('odbl', 'k2', b(40))
    await c.get('odbl', 'k1') // k1 최근 사용 → LRU 는 k2
    await c.put('odbl', 'k3', b(40))
    expect(await c.bytesUsed()).toBeLessThanOrEqual(100)
    expect(await c.get('odbl', 'k2')).toBeNull()
    expect(await c.get('odbl', 'k1')).not.toBeNull()
    expect(await c.get('odbl', 'k3')).not.toBeNull()
  })

  it('한 항목이 상한보다 크면 저장하지 않는다', async () => {
    const c = new MemoryLayerCache(50)
    await c.put('odbl', 'big', b(51))
    expect(await c.get('odbl', 'big')).toBeNull()
    expect(await c.bytesUsed()).toBe(0)
  })

  it('planEviction — 순수 함수, 필요한 만큼만 오래된 순', () => {
    const entries = [
      { layer: 'odbl', key: 'a', size: 30, at: 1 },
      { layer: 'odbl', key: 'b', size: 30, at: 2 },
      { layer: 'odbl', key: 'c', size: 30, at: 3 },
    ]
    expect(planEviction(entries, 100, 40).map((e) => e.key)).toEqual(['a'])
    expect(planEviction(entries, 100, 10)).toEqual([])
    expect(planEviction(entries, 60, 30).map((e) => e.key)).toEqual(['a', 'b'])
  })
})
