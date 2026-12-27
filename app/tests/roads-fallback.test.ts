import { describe, expect, it, vi } from 'vitest'
import {
  buildSketchModel, bundleKeyFor, bundleKeyForTile, decodeRoadLine, linesAround, linesInTile, tileKeyFor, type RoadLine, type RoadsBundle,
} from '../src/core/roads.ts'
import { PhoneMapController } from '../src/companion/map.ts'
import { packGray4, renderSketchGray4, sketchRawBytes, unpackGray4 } from '../src/glasses/sketch.ts'

function line(lat: number, lon: number, lat2: number, lon2: number, c = 3): RoadLine {
  return { classCode: c, points: [[lat, lon], [lat2, lon2]] }
}

describe('roads 인코딩·타일 키', () => {
  it('tile/bundle 키 — Python geo.tile_key 와 같은 값', () => {
    expect(tileKeyFor(35.1796, 129.0756)).toBe('t2503_6181')
    expect(tileKeyFor(35.1152, 129.0422)).toBe('t2502_6180')
    expect(tileKeyFor(35.12, 129.04)).toBe('t2502_6180')
    expect(bundleKeyFor(35.1152, 129.0422)).toBe('b250_618')
    expect(bundleKeyFor(37.5759, 126.9769)).toBe('b255_613')
    expect(bundleKeyForTile('t2503_6181')).toBe('b250_618')
  })

  it('decodeRoadLine — 타일 원점 + 1e-5° 델타 디코딩', () => {
    // 타일 t2503_6181 원점: lat = 2503/20-90 = 35.15, lon = 6181/20-180 = 129.05
    const ta = 2503, tb = 6181
    const lat0 = ta / 20 - 90, lon0 = tb / 20 - 180
    // [class, x0,y0, dx1,dy1] — x,y 는 (lat-lat0)*1e5, (lon-lon0)*1e5
    const x0 = Math.round((35.16 - lat0) * 1e5), y0 = Math.round((129.06 - lon0) * 1e5)
    const dx = 100, dy = 50
    const ln = [3, x0, y0, dx, dy, -20, 30]
    const dec = decodeRoadLine(ln, 't2503_6181')
    expect(dec.classCode).toBe(3)
    expect(dec.points).toHaveLength(3)
    expect(dec.points[0][0]).toBeCloseTo(35.16, 5)
    expect(dec.points[0][1]).toBeCloseTo(129.06, 5)
    expect(dec.points[1][0]).toBeCloseTo(lat0 + (x0 + dx) / 1e5, 5)
    expect(dec.points[1][1]).toBeCloseTo(lon0 + (y0 + dy) / 1e5, 5)
    expect(dec.points[2][0]).toBeCloseTo(lat0 + (x0 + dx - 20) / 1e5, 5)
  })

  it('linesInTile / linesAround — 3×3 이웃 타일 합치기', () => {
    const bundle: RoadsBundle = { b: 'b250_618', td: 0.05, tiles: { t2503_6181: [[1, 100, 100, 50, 0, 0, 50]] } }
    const bundles = new Map([['b250_618', bundle]])
    expect(linesInTile(bundle, 't2503_6181')).toHaveLength(1)
    expect(linesInTile(bundle, 't9999_9999')).toEqual([])
    expect(linesAround(bundles, 35.16, 129.06)).toHaveLength(1)
    expect(linesAround(new Map(), 35.16, 129.06)).toEqual([])
  })
})

describe('약도 모델 — 북쪽 고정, roads 실패 시 점 약도 fallback', () => {
  const center = { lat: 35.1152, lon: 129.0422 }

  it('도로선 있음 → mode roads, 북쪽이 위(작은 y)', () => {
    const north = line(35.1152, 129.0422, 35.1152 + 0.001, 129.0422) // 북쪽 111m
    const model = buildSketchModel({ center, self: center, target: { lat: 35.1152 + 0.0009, lon: 129.0422 }, lines: [north] })
    expect(model.mode).toBe('roads')
    expect(model.lines).toHaveLength(1)
    const [sx, sy] = model.self!
    const [, ty] = model.lines[0].px[1]
    expect(ty).toBeLessThan(sy) // 북쪽 = 위쪽
    expect(model.target![1]).toBeLessThan(sy)
  })

  it('도로선이 화면 밖에만 있으면 점 약도 (no-lines-in-view)', () => {
    const far = line(37.5, 127.0, 37.5001, 127.0)
    const model = buildSketchModel({ center, self: center, target: center, lines: [far] })
    expect(model.mode).toBe('dots')
    expect(model.reason).toBe('no-lines-in-view')
    expect(model.lines).toEqual([])
  })

  it('roads 실패(null) → 즉시 점 약도(A안) fallback, 표식은 유지', () => {
    const model = buildSketchModel({ center, self: center, target: { lat: 35.11535, lon: 129.0422 }, lines: null })
    expect(model.mode).toBe('dots')
    expect(model.reason).toBe('roads-unavailable')
    expect(model.target).not.toBeNull()
    expect(model.self).toEqual([model.width / 2, model.height / 2])
    expect(model.width).toBe(288)
    expect(model.height).toBe(144)
  })
})

describe('288×144 4-bit 약도 픽셀·패킹', () => {
  it('packGray4 — 픽셀 2개/바이트, 288×144 → 20,736B', () => {
    const model = buildSketchModel({ center: { lat: 35.1152, lon: 129.0422 }, self: { lat: 35.1152, lon: 129.0422 }, target: { lat: 35.1155, lon: 129.0425 }, lines: [line(35.1151, 129.0421, 35.1154, 129.0424)] })
    const px = renderSketchGray4(model)
    expect(px).toHaveLength(288 * 144)
    expect(px.some((v) => v > 0)).toBe(true)
    const packed = packGray4(px)
    expect(packed).toHaveLength((288 * 144) / 2)
    expect(packed).toHaveLength(20736)
    const round = unpackGray4(packed, 288 * 144)
    expect(Array.from(round)).toEqual(Array.from(px))
    expect(sketchRawBytes(model)).toHaveLength(20736)
    // 도로선(B) vs 점(A) 모두 픽셀이 그려진다
    const dots = renderSketchGray4(buildSketchModel({ center: { lat: 35.1152, lon: 129.0422 }, self: { lat: 35.1152, lon: 129.0422 }, target: { lat: 35.1155, lon: 129.0425 }, lines: null }))
    expect(dots.some((v) => v > 0)).toBe(true)
  })
})

describe('폰 지도 fallback 체인 (MapLibre → roads 약도 → 점 약도)', () => {
  const center = { lat: 35.1152, lon: 129.0422 }
  it('MapLibre 실패 + roads 있음 → roads-sketch', async () => {
    const render = vi.fn()
    const ctrl = new PhoneMapController({
      supportsWebGL: () => true,
      loadMaplibre: async () => {
        throw new Error('webgl unavailable')
      },
      loadRoadLines: async () => [line(35.1151, 129.0421, 35.1155, 129.0425)],
      renderSketch: render,
    })
    const mode = await ctrl.start({ container: null, center })
    expect(mode).toBe('roads-sketch')
    expect(render).toHaveBeenCalledTimes(1)
    expect(render.mock.calls[0][0]).toBe('roads')
    expect(ctrl.lastSketch?.mode).toBe('roads')
  })

  it('MapLibre 실패 + roads 실패(null) → dot-sketch', async () => {
    const render = vi.fn()
    const ctrl = new PhoneMapController({
      supportsWebGL: () => true,
      loadMaplibre: async () => {
        throw new Error('no maplibre')
      },
      loadRoadLines: async () => null,
      renderSketch: render,
    })
    const mode = await ctrl.start({ container: null, center, target: center })
    expect(mode).toBe('dot-sketch')
    expect(render).toHaveBeenCalledWith('dots', expect.objectContaining({ mode: 'dots', reason: 'roads-unavailable' }))
  })

  it('MapLibre 실패 + roads 가 빈 배열이어도 dot-sketch', async () => {
    const ctrl = new PhoneMapController({
      supportsWebGL: () => false,
      loadRoadLines: async () => [],
      renderSketch: () => undefined,
    })
    expect(await ctrl.start({ container: null, center })).toBe('dot-sketch')
  })
})
