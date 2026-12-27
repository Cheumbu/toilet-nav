import { describe, expect, it } from 'vitest'
import {
  DEFAULT_GRID_DEG,
  bboxDistanceM,
  geoCellCol,
  geoCellKey,
  geoCellKeysForRadius,
  geoCellRow,
  parseGeoIndex,
  selectGeoPacks,
  type GeoIndex,
} from '../src/data/geoindex.ts'

const RAW = {
  dataset: 'toilet-nav-geoindex',
  schema_version: 1,
  version: '2026.12.27.3',
  grid_deg: 0.25,
  packs: [
    ['kr', 'pseoul', 'packs/pseoul.111111111111.json.gz', 49001, 1735, [37.4, 126.8, 37.7, 127.1]],
    ['fr', 'pstras', 'packs/pstras.222222222222.json.gz', 40000, 900, [48.55, 7.70, 48.62, 7.80]],
    ['de', 'pkehl', 'packs/pkehl.333333333333.json.gz', 30000, 500, [48.55, 7.74, 48.62, 7.82]],
    ['us', 'pnyc', 'packs/pnyc.444444444444.json.gz', 50000, 1200, [40.7, -74.1, 40.8, -73.9]],
    ['fj', 'psuva', 'packs/psuva.555555555555.json.gz', 20000, 300, [-18.3, 177.5, -18.0, 180]],
    ['ws', 'papia', 'packs/papia.666666666666.json.gz', 20000, 300, [-14.1, -172.8, -13.7, -172.0]],
  ] as unknown[],
  cells: {
    // 서울 37.5665,126.978 → row 510, col 1227
    '510_1227': '0',
    // 스트라스부르 48.5734,7.7521 → row 554, col 751 (FR + DE 국경)
    '554_751': '1,2',
    // 뉴욕 40.7128,-74.006 → row 522, col 423
    '522_423': '3',
    // 피지 수바 부근 -18.14,178.44 → row 287, col 1433
    '287_1433': '4',
    // 사모아 아피아 부근 -13.83,-171.76 → row 304, col 32 (col = floor((8.24)/0.25)=32)
    '304_32': '5',
  },
}

function idx(): GeoIndex {
  return parseGeoIndex(RAW)
}

describe('geoindex 파싱', () => {
  it('packs·cells 를 읽고 version·gridDeg 를 채운다', () => {
    const g = idx()
    expect(g.gridDeg).toBe(0.25)
    expect(g.packs).toHaveLength(6)
    expect(g.packs[0]).toMatchObject({ cc: 'kr', p: 'pseoul', f: 'packs/pseoul.111111111111.json.gz', b: 49001, n: 1735 })
    expect(g.packs[0].bb).toEqual([37.4, 126.8, 37.7, 127.1])
    expect(g.cells['554_751']).toEqual([1, 2])
    expect(g.version).toBe('2026.12.27.3')
  })

  it('배열 형태 투영·숫자 배열 값도 읽는다', () => {
    const g = parseGeoIndex({
      grid_deg: 0.5,
      packs: [['kr', 'p1', 'packs/p1.aaaaaaaaaaaa.json.gz', 1, 1, [37, 126, 38, 127]]],
      cells: [[74, 612, [0]]],
    })
    expect(g.gridDeg).toBe(0.5)
    expect(g.cells['74_612']).toEqual([0])
  })

  it('형식이 어긋나면 Error', () => {
    expect(() => parseGeoIndex(null)).toThrow()
    expect(() => parseGeoIndex({ packs: [], cells: {} })).toThrow()
    expect(() => parseGeoIndex({ packs: [['kr']], cells: { '1_2': '0' } })).toThrow()
    expect(() => parseGeoIndex({ packs: [['kr', 'p', 'f', 1, 1, [1, 2, 3, 4]]], cells: {} })).toThrow()
  })
})

describe('0.25° 셀 계산', () => {
  it('row·col·key — 서울·파리·스트라스부르', () => {
    expect(geoCellRow(37.5665, DEFAULT_GRID_DEG)).toBe(510)
    expect(geoCellCol(126.978, DEFAULT_GRID_DEG)).toBe(1227)
    expect(geoCellKey(510, 1227)).toBe('510_1227')
    expect(geoCellRow(48.5734, 0.25)).toBe(554)
    expect(geoCellCol(7.7521, 0.25)).toBe(751)
  })

  it('경도 -180°~180° 경계: col 은 0…1439 로 감싼다', () => {
    expect(geoCellCol(-180, 0.25)).toBe(0)
    expect(geoCellCol(179.99, 0.25)).toBe(1439)
    expect(geoCellCol(180, 0.25)).toBe(1440) // 호출부가 % cols 로 감싼다
  })

  it('반경 사각형이 걸치는 셀 — 기본은 1개, 반경이 크면 여러 개', () => {
    expect(geoCellKeysForRadius(37.5665, 126.978, 1500, 0.25)).toEqual(['510_1227'])
    const keys = geoCellKeysForRadius(37.5665, 126.978, 5000, 0.25)
    expect(keys).toContain('510_1227')
    expect(keys.length).toBeGreaterThanOrEqual(1)
    expect(keys.length).toBeLessThanOrEqual(4)
  })

  it('날짜변경선 — 피지(178.44E)·사모아(-171.76W)에서도 셀을 찾는다', () => {
    expect(geoCellKeysForRadius(-18.14, 178.44, 15000, 0.25)).toContain('287_1433')
    expect(geoCellKeysForRadius(-13.83, -171.76, 15000, 0.25)).toContain('304_32')
    // 180° 바로 서쪽(-179.99)의 넓은 반경은 감싼 col 0 도 포함한다
    const keys = geoCellKeysForRadius(-18.0, 179.99, 20000, 0.25)
    expect(keys.some((k) => k.endsWith('_0'))).toBe(true)
  })
})

describe('selectGeoPacks — 주변 실제 팩 선택', () => {
  it('서울: 셀의 팩 1개, 반경 안(bb 거리)', () => {
    const packs = selectGeoPacks(idx(), 37.5665, 126.978, 1500)
    expect(packs.map((p) => p.p)).toEqual(['pseoul'])
  })

  it('국경(스트라스부르): 같은 셀의 FR·DE 팩을 모두 고른다 — bb 거리 동률이면 bbox 면적이 작은 쪽 먼저', () => {
    const packs = selectGeoPacks(idx(), 48.5734, 7.7521, 1500)
    expect(packs.map((p) => p.cc)).toEqual(['de', 'fr'])
    expect(packs.map((p) => p.p)).toEqual(['pkehl', 'pstras'])
  })

  it('반경 밖 팩은 고르지 않는다(자동 확장 없음) — 빈 배열', () => {
    // 같은 셀에 팩이 없는 대양 한가운데
    expect(selectGeoPacks(idx(), 0, -150, 1500)).toEqual([])
    // 셀은 있지만 bb 가 반경보다 멂(서울 팩에서 3km 북쪽 → bb 밖? 37.5665+0.03=37.5965 < 37.7 → 내부)
    // 셀 경계 밖: 서울 팩 bb 남쪽 끝 37.4 에서 30km 남쪽(37.1) → 셀도 다르고 팩 없음
    expect(selectGeoPacks(idx(), 37.1, 126.978, 1500)).toEqual([])
  })

  it('maxPacks 로 자른다 — 가까운 순', () => {
    const packs = selectGeoPacks(idx(), 48.5734, 7.7521, 1500, 1)
    expect(packs.map((p) => p.p)).toEqual(['pkehl'])
  })

  it('잘못된 좌표·0 이하 반경은 빈 배열', () => {
    expect(selectGeoPacks(idx(), 95, 200, 1500)).toEqual([])
    expect(selectGeoPacks(idx(), NaN, 0, 1500)).toEqual([])
    expect(selectGeoPacks(idx(), 37.5665, 126.978, 0)).toEqual([])
  })

  it('bboxDistanceM — bbox 안이면 0, 밖이면 가장 가까운 변까지', () => {
    const bb: [number, number, number, number] = [37.4, 126.8, 37.7, 127.1]
    expect(bboxDistanceM(37.5665, 126.978, bb)).toBe(0)
    const d = bboxDistanceM(37.8, 126.978, bb)
    expect(d).toBeGreaterThan(11000)
    expect(d).toBeLessThan(11200)
  })
})
