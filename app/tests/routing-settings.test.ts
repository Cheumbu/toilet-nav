import { describe, expect, it } from 'vitest'
import {
  ROUTING_STORAGE_KEYS,
  RoutingSettingsStore,
  createMemoryRoutingStorage,
  localDateKey,
  maskKey,
  type RoutingStorageLike,
} from '../src/core/routing/settings.ts'

describe('BYOK 라우팅 설정 저장 (v0.4.0)', () => {
  it('maskKey — ey...**** 형식만 보여 준다(원문 노출 없음)', () => {
    expect(maskKey('eyJhbGciOiJIUzI1NiJ9.payload.signature')).toBe('ey...****')
    expect(maskKey('ab')).toBe('****')
    expect(maskKey('abcd')).toBe('****')
    expect(maskKey('')).toBe('')
    expect(maskKey(null)).toBe('')
    // 원문의 중간·끝부분이 마스킹 문자열에 없다
    const raw = 'TMAP-secret-key-99887766'
    expect(maskKey(raw)).toBe('TM...****')
    expect(maskKey(raw)).not.toContain('9988')
  })

  it('메모리 저장소 라운드트립 — provider·키·동의 저장/재로드, 화면엔 마스킹만', async () => {
    const mem = createMemoryRoutingStorage()
    const now = () => new Date('2026-12-27T15:00:00+09:00')
    const store = new RoutingSettingsStore(mem, { now })
    await store.load()
    expect(store.provider).toBe('ors')
    expect(store.hasKey('ors')).toBe(false)
    expect(store.hasConsent()).toBe(false)

    expect(await store.setProvider('tmap')).toBe(true)
    expect(await store.setKey('tmap', '  tmap-key-abcdef  ')).toBe(true)
    expect(await store.setConsent()).toBe(true)
    expect(store.provider).toBe('tmap')
    expect(store.hasKey('tmap')).toBe(true)
    expect(store.getKey('tmap')).toBe('tmap-key-abcdef') // 요청용 내부 getter 만 원문
    expect(store.maskedKey('tmap')).toBe('tm...****') // 소문자 그대로 앞 2자
    expect(mem.dump()[ROUTING_STORAGE_KEYS.key('tmap')]).toBe('tmap-key-abcdef')

    // 새 인스턴스로 다시 읽어도 유지
    const store2 = new RoutingSettingsStore(mem, { now })
    await store2.load()
    expect(store2.provider).toBe('tmap')
    expect(store2.hasKey('tmap')).toBe(true)
    expect(store2.hasConsent()).toBe(true)
    expect(store2.snapshot().maskedKey.tmap).toBe('tm...****')
    expect(store2.snapshot().storage).toBe('memory')
  })

  it('키 삭제는 즉시 저장소 값을 빈 문자열로 덮어쓴다', async () => {
    const mem = createMemoryRoutingStorage()
    const store = new RoutingSettingsStore(mem, { now: () => new Date('2026-12-27T15:00:00+09:00') })
    await store.load()
    await store.setKey('ors', 'eyJabcdefghijklmnop')
    expect(store.hasKey('ors')).toBe(true)
    expect(await store.deleteKey('ors')).toBe(true)
    expect(store.hasKey('ors')).toBe(false)
    expect(store.getKey('ors')).toBeNull()
    expect(store.maskedKey('ors')).toBe('')
    expect(mem.dump()[ROUTING_STORAGE_KEYS.key('ors')]).toBe('')
  })

  it('host 저장소 우선 — setLocalStorage 가 false 면 저장 실패(false)로 보고하고 상태를 바꾸지 않는다', async () => {
    const hostMap = new Map<string, string>()
    let failWrites = false
    const host: RoutingStorageLike = {
      async setLocalStorage(k, v) {
        if (failWrites) return false
        hostMap.set(k, v)
        return true
      },
      async getLocalStorage(k) {
        return hostMap.get(k) ?? ''
      },
    }
    const store = new RoutingSettingsStore(host, { now: () => new Date('2026-12-27T15:00:00+09:00') })
    await store.load()
    expect(store.snapshot().storage).toBe('host')
    expect(await store.setKey('ors', 'host-key-1234')).toBe(true)
    expect(hostMap.get(ROUTING_STORAGE_KEYS.key('ors'))).toBe('host-key-1234')
    failWrites = true
    expect(await store.setKey('ors', 'new-key-9999')).toBe(false)
    expect(store.getKey('ors')).toBe('host-key-1234') // 실패 시 이전 키 유지
    expect(store.snapshot().storage).toBe('failed')
    expect(await store.deleteKey('ors')).toBe(false)
    expect(store.hasKey('ors')).toBe(true)
  })

  it('host 읽기가 던져도 메모리 fallback 으로 load 가 끝난다', async () => {
    const host: RoutingStorageLike = {
      async setLocalStorage() {
        throw new Error('host down')
      },
      async getLocalStorage() {
        throw new Error('host down')
      },
    }
    const store = new RoutingSettingsStore(host, { now: () => new Date('2026-12-27T15:00:00+09:00') })
    await expect(store.load()).resolves.toBeUndefined()
    expect(store.provider).toBe('ors')
    expect(await store.setKey('ors', 'k1234')).toBe(false)
  })

  it('일일 카운터 — 날짜별 리셋, 저장값에는 날짜·횟수만(좌표·키 없음)', async () => {
    const mem = createMemoryRoutingStorage()
    // 러너 시간대와 무관하게 '로컬 날짜' 경계를 시험한다 — 로컬 시각 생성자를 쓴다.
    let nowMs = new Date(2026, 11, 27, 23, 50, 0).getTime()
    const now = () => new Date(nowMs)
    const store = new RoutingSettingsStore(mem, { now })
    await store.load()
    await store.setKey('ors', 'secret-key-xyz')
    expect(store.getDailyUsage()).toMatchObject({ date: '2026-12-27', count: 0, cap: 50 })
    expect(await store.incrementDaily()).toBe(1)
    expect(await store.incrementDaily()).toBe(2)
    expect(store.getDailyUsage().count).toBe(2)
    const storedDaily = mem.dump()[ROUTING_STORAGE_KEYS.daily]
    expect(storedDaily).toBe(JSON.stringify({ date: '2026-12-27', count: 2 }))
    expect(storedDaily).not.toContain('secret-key-xyz')
    expect(storedDaily).not.toMatch(/126\.|37\.|latitude|longitude|coord/i)
    // 자정이 지나면 새 날짜 · 0부터
    nowMs = new Date(2026, 11, 28, 0, 5, 0).getTime()
    expect(store.getDailyUsage()).toMatchObject({ date: '2026-12-28', count: 0 })
    expect(await store.incrementDaily()).toBe(1)
    // 재로드해도 같은 날 카운트 유지
    const store2 = new RoutingSettingsStore(mem, { now })
    await store2.load()
    expect(store2.getDailyUsage()).toMatchObject({ date: '2026-12-28', count: 1 })
    expect(localDateKey(new Date(2026, 0, 5))).toBe('2026-01-05')
  })

  it('키마다 따로 저장 — provider 를 바꿔도 다른 키가 남는다', async () => {
    const mem = createMemoryRoutingStorage()
    const store = new RoutingSettingsStore(mem, { now: () => new Date('2026-12-27T15:00:00+09:00') })
    await store.load()
    await store.setKey('ors', 'ors-key-1111')
    await store.setKey('tmap', 'tmap-key-2222')
    await store.setProvider('tmap')
    expect(store.getKey('ors')).toBe('ors-key-1111')
    expect(store.getKey('tmap')).toBe('tmap-key-2222')
    expect(store.maskedKey('ors')).toBe('or...****')
    await store.deleteKey('tmap')
    expect(store.hasKey('tmap')).toBe(false)
    expect(store.hasKey('ors')).toBe(true)
  })
})
