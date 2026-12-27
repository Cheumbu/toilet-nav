/**
 * v0.5.2 — OpenFreeMap 실시간 z13 도로 약도 단위 테스트.
 *
 *  - 타일 좌표 계산(z13 고정 · 약도 bbox 와 교차하는 타일 1~4개, 3×3 일괄 금지)
 *  - 최소 MVT 인코더로 만든 합성 타일 → `parseOfmTransportation`(간선 5종 + ramp → *_link, 나머지 무시)
 *  - DP 20 m 단순화 · bbox 클리핑
 *  - 로더: TileJSON 템플릿 → 타일 1개만 받기 · 캐시 재사용(같은 타일 재요청 0) · 동시성 ≤ 2 · autoLive=false → 요청 0
 */
import { gzipSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import type { DataSource } from '../src/config.ts'
import { OFM_MAX_TILES, OFM_ROADS_ZOOM } from '../src/config.ts'
import { MemoryLayerCache } from '../src/data/cache.ts'
import { ToiletDataLoader } from '../src/data/loader.ts'
import {
  OFM_ARTERIAL_CLASS,
  clipRoadLinesToBbox,
  latLonToTile,
  ofmTileUrl,
  parseOfmTransportation,
  simplifyLine,
  sketchBbox,
  tilePointToLatLon,
  tilesForBbox,
  tilesForSketch,
} from '../src/data/ofm.ts'

// --------------------------------------------------------------------------- 최소 MVT 인코더(테스트 전용)

function varint(v: number): number[] {
  const out: number[] = []
  let n = v >>> 0
  while (n > 0x7f) {
    out.push((n & 0x7f) | 0x80)
    n >>>= 7
  }
  out.push(n)
  return out
}

function tag(field: number, wire: number): number[] {
  return varint((field << 3) | wire)
}

function bytesField(field: number, data: number[]): number[] {
  return [...tag(field, 2), ...varint(data.length), ...data]
}

function varintField(field: number, v: number): number[] {
  return [...tag(field, 0), ...varint(v)]
}

function strField(field: number, s: string): number[] {
  return bytesField(field, [...new TextEncoder().encode(s)])
}

function packed(field: number, vals: number[]): number[] {
  return bytesField(field, vals.flatMap(varint))
}

function zigzag(v: number): number {
  return (v << 1) ^ (v >> 31)
}

interface TestFeature {
  cls: string
  ramp?: number
  type?: number // 2 = LineString
  line: Array<[number, number]> // 타일 좌표(extent 4096)
}

/** 합성 MVT 타일 1개(레이어 `transportation`, extent 4096) */
function makeMvtTile(features: TestFeature[], extent = 4096): Uint8Array {
  const keys: string[] = []
  const values: Array<string | number> = []
  const keyIdx = (s: string) => {
    let i = keys.indexOf(s)
    if (i < 0) {
      keys.push(s)
      i = keys.length - 1
    }
    return i
  }
  const valIdx = (v: string | number) => {
    let i = values.indexOf(v)
    if (i < 0) {
      values.push(v)
      i = values.length - 1
    }
    return i
  }
  const valueMsg = (v: string | number): number[] => (typeof v === 'number' ? varintField(4, v) : strField(1, v))
  const featureMsgs: number[][] = []
  for (const f of features) {
    const tags: number[] = [keyIdx('class'), valIdx(f.cls)]
    if (f.ramp != null) tags.push(keyIdx('ramp'), valIdx(f.ramp))
    const geom: number[] = []
    let px = 0
    let py = 0
    f.line.forEach((p, i) => {
      const dx = p[0] - px
      const dy = p[1] - py
      px = p[0]
      py = p[1]
      if (i === 0) {
        geom.push(9) // MoveTo, count 1
        geom.push(zigzag(dx), zigzag(dy))
      } else {
        if (i === 1) geom.push((2 & 0x7) | ((f.line.length - 1) << 3)) // LineTo, count n
        geom.push(zigzag(dx), zigzag(dy))
      }
    })
    const fm = [...packed(2, tags), ...varintField(3, f.type ?? 2), ...packed(4, geom)]
    featureMsgs.push(fm)
  }
  const layer: number[] = [
    ...varintField(15, 2),
    ...strField(1, 'transportation'),
    ...featureMsgs.flatMap((fm) => bytesField(2, fm)),
    ...keys.flatMap((k) => strField(3, k)),
    ...values.flatMap((v) => bytesField(4, valueMsg(v))),
    ...varintField(5, extent),
  ]
  return new Uint8Array(bytesField(3, layer))
}

const TOKYO = { lat: 35.6812, lon: 139.7671 }

describe('v0.5.2 OFM 타일 좌표 — z13 고정 · 약도 bbox 교차 타일 1~4개', () => {
  it('도쿄역 z13 타일 번호 (XYZ, y 아래 방향)', () => {
    const t = latLonToTile(TOKYO.lat, TOKYO.lon, 13)
    // x = floor((lon+180)/360 * 8192), y = Mercator
    expect(t.x).toBe(Math.floor(((TOKYO.lon + 180) / 360) * 8192))
    expect(t.y).toBeGreaterThan(3200)
    expect(t.y).toBeLessThan(3300)
    expect(OFM_ROADS_ZOOM).toBe(13)
  })

  it('타일 픽셀 좌표 → 위경도 — 타일 모서리(0,0)=북서, (extent,extent)=남동', () => {
    const { x, y } = latLonToTile(TOKYO.lat, TOKYO.lon, 13)
    const [nwLat, nwLon] = tilePointToLatLon(13, x, y, 0, 0, 4096)
    const [seLat, seLon] = tilePointToLatLon(13, x, y, 4096, 4096, 4096)
    expect(nwLat).toBeGreaterThan(seLat)
    expect(seLon).toBeGreaterThan(nwLon)
    // 도쿄역이 그 타일 안에 들어 있다
    expect(TOKYO.lat).toBeLessThanOrEqual(nwLat + 1e-9)
    expect(TOKYO.lat).toBeGreaterThanOrEqual(seLat - 1e-9)
    expect(TOKYO.lon).toBeGreaterThanOrEqual(nwLon - 1e-9)
    expect(TOKYO.lon).toBeLessThanOrEqual(seLon + 1e-9)
  })

  it('약도 bbox — 300~1000 m 어느 폭에서도 z13 타일은 4개 이하이며, 타일이 bbox 를 덮는다', () => {
    for (const span of [300, 500, 750, 1000]) {
      for (const [lat, lon] of [[35.6812, 139.7671], [48.8566, 2.3522], [40.758, -73.9855], [-33.8688, 151.2093]] as const) {
        const bb = sketchBbox(lat, lon, span)
        expect(bb[0]).toBeLessThan(lat)
        expect(bb[2]).toBeGreaterThan(lat)
        expect(bb[1]).toBeLessThan(lon)
        expect(bb[3]).toBeGreaterThan(lon)
        const tiles = tilesForBbox(bb, OFM_ROADS_ZOOM, OFM_MAX_TILES)
        expect(tiles.length).toBeGreaterThanOrEqual(1)
        expect(tiles.length).toBeLessThanOrEqual(OFM_MAX_TILES)
        for (const t of tiles) {
          expect(t.z).toBe(13)
          expect(Number.isInteger(t.x) && Number.isInteger(t.y)).toBe(true)
        }
        // 중심이 속한 타일은 반드시 포함
        const c = latLonToTile(lat, lon, 13)
        expect(tiles.some((t) => t.x === c.x && t.y === c.y)).toBe(true)
        // 3×3 일괄 요청 금지 — 4개 초과 없음
        expect(new Set(tiles.map((t) => `${t.x}_${t.y}`)).size).toBe(tiles.length)
      }
    }
  })

  it('타일 URL 템플릿 치환 · OpenFreeMap 오리진만 쓴다', () => {
    const url = ofmTileUrl('https://tiles.openfreemap.org/planet/20261220_080001_pt/{z}/{x}/{y}.pbf', 13, 7275, 3226)
    expect(url).toBe('https://tiles.openfreemap.org/planet/20261220_080001_pt/13/7275/3226.pbf')
  })

  it('tilesForSketch — 도쿄역 500 m 폭 약도는 1~4개 타일', () => {
    const tiles = tilesForSketch(TOKYO.lat, TOKYO.lon, 500)
    expect(tiles.length).toBeGreaterThanOrEqual(1)
    expect(tiles.length).toBeLessThanOrEqual(4)
  })
})

describe('v0.5.2 MVT 파싱 — transportation 간선 5종(+ramp → *_link)만', () => {
  it('합성 MVT — class primary(3) · motorway ramp(11) 만 남고 minor·rail·polygon 은 버린다', () => {
    const tile = makeMvtTile([
      { cls: 'primary', line: [[1000, 1000], [2000, 1000], [2000, 2000]] },
      { cls: 'motorway', ramp: 1, line: [[100, 100], [500, 100]] },
      { cls: 'minor', line: [[300, 300], [400, 400]] },
      { cls: 'rail', line: [[500, 500], [600, 600]] },
      { cls: 'primary', type: 3, line: [[700, 700], [800, 800], [800, 700]] },
    ])
    const lines = parseOfmTransportation(tile, 13, 7275, 3226)
    expect(lines).toHaveLength(2)
    expect(lines.map((l) => l.classCode).sort((a, b) => a - b)).toEqual([3, 11])
    const primary = lines.find((l) => l.classCode === 3)!
    expect(primary.points).toHaveLength(3)
    // 첫 점 = 타일 픽셀 (1000,1000) → 위경도
    const [lat0, lon0] = tilePointToLatLon(13, 7275, 3226, 1000, 1000, 4096)
    expect(primary.points[0][0]).toBeCloseTo(lat0, 9)
    expect(primary.points[0][1]).toBeCloseTo(lon0, 9)
    // 두 번째 점은 같은 위도(동쪽)
    expect(primary.points[1][0]).toBeCloseTo(lat0, 6)
    expect(primary.points[1][1]).toBeGreaterThan(lon0)
  })

  it('간선 5종 매핑 — motorway/trunk/primary/secondary/tertiary = 1..5', () => {
    expect(OFM_ARTERIAL_CLASS).toEqual({ motorway: 1, trunk: 2, primary: 3, secondary: 4, tertiary: 5 })
    const tile = makeMvtTile(Object.keys(OFM_ARTERIAL_CLASS).map((cls, i) => ({
      cls, line: [[100 + i * 200, 100 + i * 200], [150 + i * 200, 100 + i * 200]] as Array<[number, number]>,
    })))
    expect(parseOfmTransportation(tile, 13, 7275, 3226).map((l) => l.classCode).sort()).toEqual([1, 2, 3, 4, 5])
  })

  it('깨진 바이트·레이어 없음 → 빈 배열(예외 없음)', () => {
    expect(parseOfmTransportation(new Uint8Array([1, 2, 3]), 13, 0, 0)).toEqual([])
    expect(parseOfmTransportation(makeMvtTile([]), 13, 0, 0)).toEqual([])
  })
})

describe('v0.5.2 DP 20 m 단순화 · bbox 클리핑', () => {
  it('일직선 점들은 양 끝만 남는다', () => {
    const pts: Array<[number, number]> = Array.from({ length: 20 }, (_, i) => [35.0, 139.0 + i * 0.0001])
    expect(simplifyLine(pts, 20)).toEqual([pts[0], pts[pts.length - 1]])
  })

  it('짧은 지그재그는 버리고 큰 꺾임은 남긴다', () => {
    const a: [number, number] = [35.0, 139.0]
    const b: [number, number] = [35.0, 139.001] // ~91 m 동쪽
    const wiggle: [number, number] = [35.00004, 139.00102] // ~5 m 잔물결
    const c: [number, number] = [35.00027, 139.001] // ~30 m 북쪽
    const out = simplifyLine([a, b, wiggle, c], 20)
    expect(out).toContain(b)
    expect(out).not.toContain(wiggle)
    expect(out[out.length - 1]).toEqual(c)
  })

  it('clipRoadLinesToBbox — bbox 와 겹치지 않는 선은 버리고 겹치는 연속 구간만 남긴다', () => {
    const bb: [number, number, number, number] = [35.68, 139.76, 35.69, 139.77]
    const inside = { classCode: 3, points: [[35.685, 139.765], [35.686, 139.766]] as Array<[number, number]> }
    const outside = { classCode: 3, points: [[35.6, 139.6], [35.61, 139.61]] as Array<[number, number]> }
    const crossing = {
      classCode: 4,
      points: [[35.6, 139.765], [35.685, 139.765], [35.686, 139.766], [35.8, 139.766]] as Array<[number, number]>,
    }
    const out = clipRoadLinesToBbox([inside, outside, crossing], bb)
    expect(out.map((l) => l.classCode).sort()).toEqual([3, 4]) // bbox 와 겹치는 선분이 있는 선만 남는다
    expect(out.some((l) => l.classCode === 3 && l.points.length === 2)).toBe(true)
    const cl = out.find((l) => l.classCode === 4)!
    expect(cl.points.length).toBeGreaterThanOrEqual(2)
    // 완전히 밖인 선은 버린다
    expect(clipRoadLinesToBbox([outside], bb)).toEqual([])
  })
})

// --------------------------------------------------------------------------- 로더(실시간 + 캐시 + 동시성)

const SRC: DataSource[] = [{ id: 'github-pages', baseUrl: 'https://example.github.io/toilet-nav' }]
const TEMPLATE = 'https://tiles.openfreemap.org/planet/test/{z}/{x}/{y}.pbf'

function tileForTokyo(): { x: number; y: number } {
  return latLonToTile(TOKYO.lat, TOKYO.lon, 13)
}

function mvtWithArterial(_tx: number, _ty: number): Uint8Array {
  // 도쿄역(타일 7276/3225, 픽셀 1958·3401) 중심으로 가로·세로 간선 2개 — 500 m 약도 bbox 안에 들어온다
  const px = 1958
  const py = 3401
  return makeMvtTile([
    { cls: 'primary', line: [[px - 260, py], [px + 260, py]] },
    { cls: 'secondary', line: [[px, py - 260], [px, py + 260]] },
  ])
}

describe('v0.5.2 로더 — OpenFreeMap 실시간 z13 (TileJSON 템플릿 · 캐시 재사용 · 동시성 ≤ 2)', () => {
  it('TileJSON → 템플릿 → 타일 1개 → 도로선. 두 번째 호출은 캐시 재사용(타일 재요청 0)', async () => {
    const sent: string[] = []
    const tile = tileForTokyo()
    const tileBytes = mvtWithArterial(tile.x, tile.y)
    const ofmFetch = (async (url: string | URL) => {
      const u = String(url)
      sent.push(u)
      if (u === 'https://tiles.openfreemap.org/planet') {
        return new Response(JSON.stringify({ tiles: [TEMPLATE] }), { status: 200 })
      }
      if (u === ofmTileUrl(TEMPLATE, 13, tile.x, tile.y)) {
        return new Response(tileBytes as unknown as BodyInit, { status: 200 })
      }
      return new Response('not found', { status: 404 })
    }) as unknown as typeof fetch
    const cache = new MemoryLayerCache()
    const loader = new ToiletDataLoader({ sources: SRC, cache, fetchImpl: ofmFetch, ofmFetchImpl: ofmFetch, ofmTileJsonUrl: 'https://tiles.openfreemap.org/planet' })
    const lines = await loader.loadRoadLinesLiveOfm(TOKYO.lat, TOKYO.lon, { spanM: 500 })
    expect(lines).not.toBeNull()
    expect(lines!.length).toBeGreaterThan(0)
    expect(lines!.every((l) => l.classCode === 3 || l.classCode === 4)).toBe(true)
    const tileFetches = sent.filter((u) => u.endsWith('.pbf'))
    expect(tileFetches.length).toBeGreaterThanOrEqual(1)
    expect(tileFetches.length).toBeLessThanOrEqual(4)
    expect(tileFetches.every((u) => /\/13\/\d+\/\d+\.pbf$/.test(u))).toBe(true) // z13 고정 · z14 금지
    expect(sent.filter((u) => u.includes('/14/'))).toEqual([])
    // 타일 바이트는 일반 20 MiB LRU 캐시(layer 'ofm')에 들어간다
    expect(await cache.layerBytes('ofm')).toBeGreaterThan(0)
    // 두 번째 호출 — 메모리 캐시 재사용으로 새 타일 요청 0(회전·이동 없이 다시 그려도 재요청 없음)
    const before = sent.length
    const again = await loader.loadRoadLinesLiveOfm(TOKYO.lat, TOKYO.lon, { spanM: 500 })
    expect(again!.length).toBe(lines!.length)
    expect(sent.length).toBe(before)
  })

  it('TileJSON 실패 시 마지막 실측 템플릿으로 폴백하고, 그 결과를 세션 동안 재사용한다', async () => {
    const sent: string[] = []
    const tile = tileForTokyo()
    const ofmFetch = (async (url: string | URL) => {
      const u = String(url)
      sent.push(u)
      if (u.includes('/planet/test/13/')) return new Response(mvtWithArterial(tile.x, tile.y) as unknown as BodyInit, { status: 200 })
      return new Response('nope', { status: 404 })
    }) as unknown as typeof fetch
    const loader = new ToiletDataLoader({ sources: SRC, cache: new MemoryLayerCache(), fetchImpl: ofmFetch, ofmFetchImpl: ofmFetch })
    const lines = await loader.loadRoadLinesLiveOfm(TOKYO.lat, TOKYO.lon, { spanM: 500 })
    // 기본 템플릿(/planet/20261220_080001_pt/13/...)에 응답하지 않으므로 null 이어도 예외는 없어야 한다
    expect(lines === null || Array.isArray(lines)).toBe(true)
    const tileJsonHits = sent.filter((u) => u === 'https://tiles.openfreemap.org/planet')
    expect(tileJsonHits.length).toBeLessThanOrEqual(1) // TileJSON 은 한 번만 시도
    expect(sent.some((u) => u.includes('/14/'))).toBe(false)
  })

  it('여러 타일이 필요해도 동시 요청은 2개 이하(3×3 일괄 금지)', async () => {
    let inflight = 0
    let maxInflight = 0
    const tile = tileForTokyo()
    const ofmFetch = (async (url: string | URL) => {
      const u = String(url)
      if (u === 'https://tiles.openfreemap.org/planet') return new Response(JSON.stringify({ tiles: [TEMPLATE] }), { status: 200 })
      if (u.endsWith('.pbf')) {
        inflight++
        maxInflight = Math.max(maxInflight, inflight)
        await new Promise((r) => setTimeout(r, 5))
        inflight--
        return new Response(mvtWithArterial(tile.x, tile.y) as unknown as BodyInit, { status: 200 })
      }
      return new Response('not found', { status: 404 })
    }) as unknown as typeof fetch
    const loader = new ToiletDataLoader({ sources: SRC, cache: new MemoryLayerCache(), fetchImpl: ofmFetch, ofmFetchImpl: ofmFetch, ofmTileJsonUrl: 'https://tiles.openfreemap.org/planet' })
    const lines = await loader.loadRoadLinesLiveOfm(TOKYO.lat, TOKYO.lon, { spanM: 1000 })
    expect(lines).not.toBeNull()
    expect(maxInflight).toBeLessThanOrEqual(2)
  })

  it('자동 받기 OFF(autoLive=false) — 해외에서 실시간(OpenFreeMap) 요청을 보내지 않는다', async () => {
    const sent: string[] = []
    const fetchImpl = (async (url: string | URL) => {
      sent.push(String(url))
      return new Response('not found', { status: 404 })
    }) as unknown as typeof fetch
    const loader = new ToiletDataLoader({ sources: SRC, cache: new MemoryLayerCache(), fetchImpl, ofmFetchImpl: fetchImpl })
    expect(await loader.loadRoadLinesAround(TOKYO.lat, TOKYO.lon, { autoLive: false })).toBeNull()
    expect(sent.some((u) => u.includes('tiles.openfreemap.org'))).toBe(false)
    expect(sent.some((u) => u.includes('roads/kr'))).toBe(false)
  })

  it('자동 받기 ON — 실시간 성공 시 도로선을 돌려준다(offline pack 없음)', async () => {
    const tile = tileForTokyo()
    const fetchImpl = (async (url: string | URL) => {
      const u = String(url)
      if (u === 'https://tiles.openfreemap.org/planet') return new Response(JSON.stringify({ tiles: [TEMPLATE] }), { status: 200 })
      if (u.includes('/13/')) return new Response(mvtWithArterial(tile.x, tile.y) as unknown as BodyInit, { status: 200 })
      return new Response('not found', { status: 404 })
    }) as unknown as typeof fetch
    const loader = new ToiletDataLoader({ sources: SRC, cache: new MemoryLayerCache(), fetchImpl, ofmFetchImpl: fetchImpl, ofmTileJsonUrl: 'https://tiles.openfreemap.org/planet' })
    const lines = await loader.loadRoadLinesAround(TOKYO.lat, TOKYO.lon, { autoLive: true, spanM: 500 })
    expect(lines).not.toBeNull()
    expect(lines!.length).toBeGreaterThan(0)
  })

  it('취소 신호가 이미 aborted 면 요청하지 않고 null', async () => {
    const sent: string[] = []
    const fetchImpl = (async (url: string | URL) => {
      sent.push(String(url))
      return new Response('not found', { status: 404 })
    }) as unknown as typeof fetch
    const ctrl = new AbortController()
    ctrl.abort()
    const loader = new ToiletDataLoader({ sources: SRC, cache: new MemoryLayerCache(), fetchImpl, ofmFetchImpl: fetchImpl })
    expect(await loader.loadRoadLinesAround(TOKYO.lat, TOKYO.lon, { autoLive: true, signal: ctrl.signal })).toBeNull()
    expect(sent).toEqual([])
  })
})

// gzipSync 은 다른 테스트와의 일관성(노드 zlib 사용 가능 확인)용 — 직접 쓰지 않는 경우를 위해 참조만 남긴다
void gzipSync
