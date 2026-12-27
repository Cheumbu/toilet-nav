import { describe, expect, it } from 'vitest'
import { groupRuntimeDisplay, isDisplayDuplicate, DUPLICATE_RADIUS_M } from '../src/core/dedupe.ts'
import { nameKey } from '../src/core/name-key.ts'
import type { Facility, LayerId } from '../src/data/types.ts'

function mk(over: Partial<Facility> & { id: string; layer: LayerId }): Facility {
  return {
    lat: 37.5665, lon: 126.978, name: '광화문 공중화장실', access: 'public', opening_hours: null, timezone: 'Asia/Seoul',
    fee: null, wheelchair: null, changing_table: null, source_refs: [over.id], source_updated_at: null,
    location_confidence: 0.85, ...over,
  } as Facility
}

describe('name_key 이식', () => {
  it('파이썬 name_key 와 같은 결과', () => {
    expect(nameKey('서울역 화장실')).toBe(nameKey('서울역(1호선) 화장실'))
    expect(nameKey('119안전체험관 화장실')).toBe('119안전체험관')
    expect(nameKey('   ')).toBeNull()
    expect(nameKey(null)).toBeNull()
    expect(nameKey('공중화장실')).toBeNull() // 단어 제거 후 빈 문자열 → null
  })
})

describe('런타임 전용 메모리 중복 묶음', () => {
  it('≤30m · name_key 일치 → 서울 대표로 하나, 출처 배지 + alsoIn', () => {
    const odbl = [mk({ id: 'osm:n1', layer: 'odbl', name: '광화문 공중화장실', lat: 37.5665, lon: 126.978 })],
      seoul = [mk({ id: 'pub:seoul-ssm:r1', layer: 'public-seoul', name: '광화문 화장실', lat: 37.56652, lon: 126.97803 })]
    const out = groupRuntimeDisplay(odbl, seoul)
    expect(out).toHaveLength(1)
    expect(out[0].id).toBe('pub:seoul-ssm:r1')
    expect(out[0].sourceBadge).toBe('seoul-detail')
    expect(out[0].alsoIn).toEqual(['odbl'])
    expect(out[0].groupedIds).toEqual(['osm:n1'])
  })

  it('30m 초과면 묶지 않는다', () => {
    const odbl = [mk({ id: 'osm:n1', layer: 'odbl', lat: 37.5665, lon: 126.978 })]
    const seoul = [mk({ id: 'pub:seoul-ssm:r1', layer: 'public-seoul', lat: 37.5665 + 0.0004, lon: 126.978 })] // 약 44m
    const out = groupRuntimeDisplay(odbl, seoul)
    expect(out).toHaveLength(2)
    expect(out.find((f) => f.id === 'osm:n1')?.sourceBadge).toBeUndefined()
    expect(out.find((f) => f.id === 'pub:seoul-ssm:r1')?.alsoIn).toBeUndefined()
    expect(out.find((f) => f.id === 'pub:seoul-ssm:r1')?.sourceBadge).toBe('seoul-detail')
  })

  it('이름이 다르면 같은 좌표여도 묶지 않는다', () => {
    const odbl = [mk({ id: 'osm:n1', layer: 'odbl', name: '세종문화회관 화장실' })]
    const seoul = [mk({ id: 'pub:seoul-ssm:r1', layer: 'public-seoul', name: '광화문광장 화장실' })]
    expect(groupRuntimeDisplay(odbl, seoul)).toHaveLength(2)
  })

  it('이름 없는 항목은 묶지 않는다', () => {
    const odbl = [mk({ id: 'osm:n1', layer: 'odbl', name: null })]
    const seoul = [mk({ id: 'pub:seoul-ssm:r1', layer: 'public-seoul', name: null })]
    expect(groupRuntimeDisplay(odbl, seoul)).toHaveLength(2)
  })

  it('층(level)·출입구(entrance)가 둘 다 있고 다르면 묶지 않는다', () => {
    const odbl = [mk({ id: 'osm:n1', layer: 'odbl', level: '1' })]
    const seoul = [mk({ id: 'pub:seoul-ssm:r1', layer: 'public-seoul', level: '2' })]
    expect(groupRuntimeDisplay(odbl, seoul)).toHaveLength(2)
    const odbl2 = [mk({ id: 'osm:n2', layer: 'odbl', entrance: 'A' })]
    const seoul2 = [mk({ id: 'pub:seoul-ssm:r2', layer: 'public-seoul', entrance: 'B' })]
    expect(groupRuntimeDisplay(odbl2, seoul2)).toHaveLength(2)
    // 한쪽에만 있으면 불일치로 보지 않는다
    const odbl3 = [mk({ id: 'osm:n3', layer: 'odbl', level: '1' })]
    const seoul3 = [mk({ id: 'pub:seoul-ssm:r3', layer: 'public-seoul' })]
    expect(groupRuntimeDisplay(odbl3, seoul3)).toHaveLength(1)
  })

  it('입력 배열·항목을 변형하지 않는다 (표시 전용)', () => {
    const o = mk({ id: 'osm:n1', layer: 'odbl' })
    const s = mk({ id: 'pub:seoul-ssm:r1', layer: 'public-seoul', lat: 37.56652 })
    const odbl = [o]
    const seoul = [s]
    const snapshotO = JSON.stringify(odbl)
    const snapshotS = JSON.stringify(seoul)
    const out = groupRuntimeDisplay(odbl, seoul)
    expect(JSON.stringify(odbl)).toBe(snapshotO)
    expect(JSON.stringify(seoul)).toBe(snapshotS)
    expect(out[0]).not.toBe(s)
    expect(DUPLICATE_RADIUS_M).toBe(30)
  })

  it('isDisplayDuplicate — 거리 경계', () => {
    const a = mk({ id: 'a', layer: 'odbl' })
    const b = mk({ id: 'b', layer: 'public-seoul', lat: 37.5665 + 0.00027 }) // 약 30m
    expect(isDisplayDuplicate(a, b)).toBe(false)
    const c = mk({ id: 'c', layer: 'public-seoul', lat: 37.5665 + 0.0001 }) // 약 11m
    expect(isDisplayDuplicate(a, c)).toBe(true)
  })

  it('서울 레이어 항목이 하나만 있어도 배지가 붙는다', () => {
    const out = groupRuntimeDisplay([], [mk({ id: 'pub:seoul-oa22586:9', layer: 'public-seoul' })])
    expect(out).toHaveLength(1)
    expect(out[0].sourceBadge).toBe('seoul-detail')
  })
})
