/**
 * v0.6.0 — BoundedLru(항목 수 + 가중치 상한 LRU) 단위 테스트.
 *  한국 roads/kr 번들 메모 캐시·OpenFreeMap 타일 메모 캐시가 쓴다.
 */
import { describe, expect, it } from 'vitest'
import { BoundedLru } from '../src/core/lru.ts'

describe('v0.6.0 BoundedLru — 항목 수·가중치 상한 LRU', () => {
  it('항목 수 상한 — 가장 오래 안 쓴 것부터 버리고 get 이 최근 사용으로 갱신한다', () => {
    const lru = new BoundedLru<string, number>(2)
    lru.set('a', 1)
    lru.set('b', 2)
    expect(lru.get('a')).toBe(1) // a 최근 사용 → b 가 가장 오래됨
    lru.set('c', 3)
    expect(lru.size).toBe(2)
    expect(lru.get('b')).toBeUndefined()
    expect(lru.get('a')).toBe(1)
    expect(lru.get('c')).toBe(3)
    expect(lru.keys()).toEqual(['a', 'c'])
  })

  it('가중치 상한 — 넘으면 오래된 것부터 버리고, 한 항목이 상한보다 크면 저장하지 않는다', () => {
    const lru = new BoundedLru<string, string>(10, 100)
    lru.set('a', 'A', 40)
    lru.set('b', 'B', 40)
    expect(lru.weight).toBe(80)
    lru.set('c', 'C', 40) // 120 > 100 → a 버림
    expect(lru.weight).toBeLessThanOrEqual(100)
    expect(lru.get('a')).toBeUndefined()
    expect(lru.get('c')).toBe('C')
    lru.set('big', 'X', 101) // 항목 자체가 상한 초과 → 저장 안 함
    expect(lru.get('big')).toBeUndefined()
    expect(lru.weight).toBeLessThanOrEqual(100)
  })

  it('같은 키 덮어쓰기 — 가중치를 빼고 다시 더한다 · delete · clear', () => {
    const lru = new BoundedLru<string, string>(10, 100)
    lru.set('a', 'A', 60)
    lru.set('a', 'AA', 30)
    expect(lru.weight).toBe(30)
    expect(lru.get('a')).toBe('AA')
    expect(lru.delete('a')).toBe(true)
    expect(lru.delete('a')).toBe(false)
    expect(lru.size).toBe(0)
    expect(lru.weight).toBe(0)
    lru.set('x', 'X', 10)
    lru.clear()
    expect(lru.size).toBe(0)
    expect(lru.weight).toBe(0)
  })

  it('상한 0 이면 아무것도 저장하지 않는다', () => {
    const lru = new BoundedLru<string, number>(0)
    lru.set('a', 1)
    expect(lru.size).toBe(0)
    expect(lru.get('a')).toBeUndefined()
  })
})
