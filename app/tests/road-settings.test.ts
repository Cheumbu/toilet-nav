/**
 * v0.5.2 — 해외 실시간 도로 설정(자동 도로 정보 받기 · OFM 실시간) 저장소 테스트.
 */
import { describe, expect, it } from 'vitest'
import { DEFAULT_AUTO_LIVE_ROADS } from '../src/config.ts'
import { ROADS_SETTINGS_KEYS, RoadSettingsStore, type RoadSettingsStorageLike } from '../src/core/roads-settings.ts'

function makeStorage(): RoadSettingsStorageLike & { map: Map<string, string>; failWrites?: boolean } {
  const map = new Map<string, string>()
  const s: RoadSettingsStorageLike & { map: Map<string, string>; failWrites?: boolean } = {
    map,
    failWrites: false,
    async setLocalStorage(k: string, v: string) {
      if (s.failWrites) return false
      map.set(k, v)
      return true
    },
    async getLocalStorage(k: string) {
      return map.get(k) ?? ''
    },
  }
  return s
}

describe('v0.5.2 RoadSettingsStore — 자동 도로 정보 받기 (OFM 실시간) 토글', () => {
  it('기본값은 ON (저장된 값 없음)', async () => {
    expect(DEFAULT_AUTO_LIVE_ROADS).toBe(true)
    const store = new RoadSettingsStore(makeStorage())
    expect(store.autoLive).toBe(true)
    await store.load()
    expect(store.autoLive).toBe(true)
  })

  it('OFF → host 저장소에 "0" 저장, 새 인스턴스가 다시 읽으면 OFF', async () => {
    const storage = makeStorage()
    const a = new RoadSettingsStore(storage)
    await a.load()
    expect(await a.setAutoLive(false)).toBe(true)
    expect(a.autoLive).toBe(false)
    expect(storage.map.get(ROADS_SETTINGS_KEYS.autoLive)).toBe('0')
    const b = new RoadSettingsStore(storage)
    await b.load()
    expect(b.autoLive).toBe(false)
    expect(b.snapshot().storage).toBe('host')
    expect(await b.setAutoLive(true)).toBe(true)
    expect(storage.map.get(ROADS_SETTINGS_KEYS.autoLive)).toBe('1')
  })

  it('host 저장 쓰기 실패 → false 반환 · 메모리 값은 바뀌고 storage 는 failed', async () => {
    const storage = makeStorage()
    storage.failWrites = true
    const store = new RoadSettingsStore(storage)
    await store.load()
    expect(await store.setAutoLive(false)).toBe(false)
    expect(store.autoLive).toBe(false)
    expect(store.snapshot().storage).toBe('failed')
  })

  it('저장 값 "false"/"0" 는 OFF, 그 밖은 기본(ON)', async () => {
    const storage = makeStorage()
    storage.map.set(ROADS_SETTINGS_KEYS.autoLive, 'false')
    const a = new RoadSettingsStore(storage)
    await a.load()
    expect(a.autoLive).toBe(false)
    storage.map.set(ROADS_SETTINGS_KEYS.autoLive, 'garbage')
    const b = new RoadSettingsStore(storage)
    await b.load()
    expect(b.autoLive).toBe(true)
  })

  it('host 미지원 환경 → 메모리 저장', async () => {
    const store = new RoadSettingsStore(null)
    await store.load()
    expect(store.snapshot().storage).toBe('memory')
    expect(await store.setAutoLive(false)).toBe(true)
    expect(store.autoLive).toBe(false)
  })
})
