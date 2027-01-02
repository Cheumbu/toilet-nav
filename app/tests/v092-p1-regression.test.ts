/**
 * v0.9.2 Beta — v0.9.1 감사 P1 패치 회귀 테스트 (D-17 보강).
 *
 *  ① 방향 카드 기하(D-01·DX-07·MX-02) — 0°/90°/180°/270° 잘림·문자 겹침 0, 이탈 배너 시 가용 영역 자동 축소
 *  ② 방향 보기 이탈 배너(D-07) — 카드 상단 고대비 띠 + 5개 국어 글리프·폭(≤282px)
 *  ③ 캐시 예산 집행 계층(D-04·GM-20·GM-21·DZ-21·GX-01) — ofm-detail 6 MiB 독립 상한 · 재시작 복원 · put 실패 롤백
 *  ④ 실패·부분 수신 상태 계약(D-03·DX-01·DX-02·DZ-33·DX-03·DZ-34·DX-04) — 재시도 백오프 · partial 커버리지 · empty · disabled
 *  ⑤ 라벨 폴백(D-06) — name:en 폴백 · 미지원 시 안전 생략 / 축척바 백킹(D-02)
 *  ⑥ 메뉴 4항목 순서·힌트(길게: 메뉴 1회) · 라벨 폭
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { MAP_POLICY, SKETCH_HEIGHT, SKETCH_WIDTH } from '../src/config.ts'
import { MESSAGES, SUPPORTED_LANGUAGES, glassesLanguage, t, type MessageKey } from '../src/i18n/index.ts'
import { fitLinePx, textWidthPx } from '../src/glasses/metrics.ts'
import { BANNER_FONT } from '../src/glasses/banner-font.generated.ts'
import {
  BANNER_H,
  bannerTextWidthPx,
  drawMapLabel,
  drawScaleBar,
  labelTextSupported,
  renderSketchGray4,
} from '../src/glasses/sketch.ts'
import {
  DIRECTION_CARD_ARROW_MAX_R,
  DIRECTION_CARD_CY,
  DIRECTION_CARD_HEIGHT,
  DIRECTION_CARD_RING_R,
  DIRECTION_CARD_WIDTH,
  directionCardGeometry,
  directionCardKey,
  directionCardRawBytes,
  renderDirectionCardGray4,
} from '../src/glasses/direction-view.ts'
import {
  DetailByteBudget,
  mergeOfmDetailTiles,
  parseOfmDetailTile,
  type DetailLoadResult,
  type DetailTileCoverage,
} from '../src/data/ofm-detail.ts'
import {
  DEFAULT_LAYER_CAPS,
  IndexedDbLayerCache,
  LayerBudgetExceededError,
  MemoryLayerCache,
} from '../src/data/cache.ts'
import { ToiletDataLoader } from '../src/data/loader.ts'
import { latLonToTile, ofmTileUrl, tilePointToLatLon, type OfmTile } from '../src/data/ofm.ts'
import { buildDetailGeometry, buildSketchModel, type RoadLine, type SketchDetailSource } from '../src/core/roads.ts'
import { ToiletGlassesPlugin, type PageSpec } from '../src/glasses/plugin.ts'
import type { DisplayFacility } from '../src/core/dedupe.ts'
import {
  FakeIndexedDBFactory,
  installFakeKeyRange,
  uninstallFakeKeyRange,
} from './helpers/fake-indexeddb.ts'

const NOW0 = new Date('2026-12-29T12:00:00+09:00').getTime()
const BASE = { lat: 35.1578, lon: 129.0596 } // 부산 서면역
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

// =========================================================================== ① 방향 카드 기하
describe('v0.9.2 ① 방향 카드 기하 — 0°/90°/180°/270° 잘림·겹침 0 · 배너 시 가용 영역 축소(D-01·DX-07·MX-02)', () => {
  it('기본 기하 — CY 48 · 링 42 · 화살표 최대 R 43 · 숫자 영역 top 96', () => {
    const g = directionCardGeometry()
    expect(g.cy).toBe(DIRECTION_CARD_CY)
    expect(g.cy).toBe(48)
    expect(g.ringR).toBe(DIRECTION_CARD_RING_R)
    expect(g.ringR).toBe(42)
    expect(g.arrowMaxR).toBe(DIRECTION_CARD_ARROW_MAX_R)
    expect(g.arrowMaxR).toBeLessThanOrEqual(43)
    expect(g.textTop).toBe(96)
    expect(g.cy - g.arrowMaxR).toBeGreaterThanOrEqual(0) // 위쪽 여유 5px
    expect(g.cy + g.arrowMaxR).toBeLessThan(g.textTop) // 숫자 영역(96..)과 겹치지 않음
  })

  it('배너 기하 — 상단 24px 아래 26..94 만 사용(중심 60 · 화살표 R 34)', () => {
    const g = directionCardGeometry({ banner: true })
    expect(g.bannerH).toBe(BANNER_H)
    expect(g.cy - g.arrowMaxR).toBeGreaterThanOrEqual(g.bannerH + 2)
    expect(g.cy + g.arrowMaxR).toBeLessThanOrEqual(g.textTop - 2)
    expect(g.arrowMaxR).toBeLessThan(directionCardGeometry().arrowMaxR)
    expect(g.cy - g.ringR - g.tickLong).toBeGreaterThanOrEqual(g.bannerH)
  })

  for (const arrowDeg of [0, 90, 180, 270] as const) {
    it(`${arrowDeg}° — 화살표·링이 화면 밖으로 잘리지 않고 거리 숫자 영역(96..)을 침범하지 않는다`, () => {
      const model = { mode: 'arrow' as const, arrowDeg, distanceText: '45m' }
      const px = renderDirectionCardGray4(model)
      expect(px.length).toBe(DIRECTION_CARD_WIDTH * DIRECTION_CARD_HEIGHT)
      const g = directionCardGeometry()
      // 화살표(밝기 15)는 모두 y ≤ 95, 숫자 영역(96..)에는 15 가 없다(숫자는 밝기 14)
      let arrowCount = 0
      let maxR = 0
      let minY = Infinity
      let maxY = -Infinity
      let minX = Infinity
      let maxX = -Infinity
      for (let y = 0; y < DIRECTION_CARD_HEIGHT; y++) {
        for (let x = 0; x < DIRECTION_CARD_WIDTH; x++) {
          const v = px[y * DIRECTION_CARD_WIDTH + x]
          if (v === 15) {
            arrowCount++
            expect(y, `arrow pixel at y=${y}`).toBeLessThan(g.textTop)
            maxR = Math.max(maxR, Math.hypot(x - g.cx, y - g.cy))
            minY = Math.min(minY, y)
            maxY = Math.max(maxY, y)
            minX = Math.min(minX, x)
            maxX = Math.max(maxX, x)
          }
        }
      }
      expect(arrowCount).toBeGreaterThan(100)
      // 잘림 0 — 화살촉이 화면 안(0..143)에 들어오고 최대 반지름 ≤ 43(+AA 0.5)
      expect(maxR).toBeLessThanOrEqual(g.arrowMaxR + 0.75)
      expect(minY).toBeGreaterThanOrEqual(0)
      expect(maxY).toBeLessThanOrEqual(g.textTop - 1)
      expect(minX).toBeGreaterThanOrEqual(0)
      expect(maxX).toBeLessThanOrEqual(DIRECTION_CARD_WIDTH - 1)
      // 0°는 위쪽 끝(5..7), 180°는 아래쪽 끝(88..92)까지 화살촉이 닿는다 — 잘리지 않고 실제로 그려진다
      if (arrowDeg === 0) expect(minY).toBeLessThanOrEqual(7)
      if (arrowDeg === 180) {
        expect(maxY).toBeGreaterThanOrEqual(88)
        expect(maxY).toBeLessThanOrEqual(92)
      }
      if (arrowDeg === 90) expect(maxX).toBeGreaterThanOrEqual(184)
      if (arrowDeg === 270) expect(minX).toBeLessThanOrEqual(103)
      // 링(밝기 5)·눈금(7)도 화면 안 · 숫자 영역 위
      for (let y = g.textTop; y < DIRECTION_CARD_HEIGHT; y++) {
        for (let x = 0; x < DIRECTION_CARD_WIDTH; x++) {
          const v = px[y * DIRECTION_CARD_WIDTH + x]
          // 96.. 행에는 거리 숫자(14)만 있다 — 링·화살표 밝기(5,6,7,15) 없음
          expect([5, 6, 7, 15]).not.toContain(v)
        }
      }
      // 거리 숫자(14)가 실제로 그려졌다
      expect(Array.from(px).filter((v) => v === 14).length).toBeGreaterThan(30)
    })
  }

  it('0°·180° 픽셀 회전 대칭 — 위·아래 모두 잘림 없이 같은 픽셀 수', () => {
    const up = renderDirectionCardGray4({ mode: 'arrow', arrowDeg: 0, distanceText: '45m' })
    const down = renderDirectionCardGray4({ mode: 'arrow', arrowDeg: 180, distanceText: '45m' })
    const c15 = (a: Uint8Array) => Array.from(a).filter((v) => v === 15).length
    expect(Math.abs(c15(up) - c15(down))).toBeLessThan(20)
  })

  it('이탈 배너 카드 — 상단 0..23 고대비 띠 + 화살표는 26..94 안 · 숫자 영역 침범 0', () => {
    const banner = '경로 이탈 45m · 메뉴에서 재탐색'
    const model = { mode: 'arrow' as const, arrowDeg: 180, distanceText: '45m' }
    const px = renderDirectionCardGray4(model, DIRECTION_CARD_WIDTH, DIRECTION_CARD_HEIGHT, banner)
    const g = directionCardGeometry({ banner: true })
    // 배너 띠: 밝기 15 배경 + 검정 0 글자
    let bandZeros = 0
    for (let y = 0; y < BANNER_H; y++) {
      for (let x = 0; x < DIRECTION_CARD_WIDTH; x++) {
        if (y === 0 || y === BANNER_H - 1) expect(px[y * DIRECTION_CARD_WIDTH + x]).toBe(15)
        if (px[y * DIRECTION_CARD_WIDTH + x] === 0) bandZeros++
      }
    }
    expect(bandZeros).toBeGreaterThan(100)
    // 화살표는 배너 아래·숫자 위에만
    for (let y = 0; y < DIRECTION_CARD_HEIGHT; y++) {
      for (let x = 0; x < DIRECTION_CARD_WIDTH; x++) {
        if (px[y * DIRECTION_CARD_WIDTH + x] !== 15) continue
        if (y < BANNER_H) continue // 배너 배경
        expect(y).toBeGreaterThanOrEqual(g.cy - g.arrowMaxR - 1)
        expect(y).toBeLessThan(g.textTop)
        expect(Math.hypot(x - g.cx, y - g.cy)).toBeLessThanOrEqual(g.arrowMaxR + 1)
      }
    }
    // 캐시 키에 배너 문구가 포함된다
    expect(directionCardKey(model, 288, 144, banner)).not.toBe(directionCardKey(model, 288, 144))
    expect(directionCardKey(model, 288, 144, banner)).toContain(banner)
    // 배너 유무에 따라 바이트가 다르다
    expect(directionCardRawBytes(model, 288, 144, banner)).not.toEqual(directionCardRawBytes(model, 288, 144))
  })
})

// =========================================================================== ② 이탈 배너 5개 국어
describe('v0.9.2 ② 이탈 배너 — 5개 국어 배너 글리프 146 · 폭 ≤282(D-07)', () => {
  it('routeBanner(45m)·routeBannerLimit — 모든 글자가 banner-font 에 있고 가용 폭 282px 이내', () => {
    for (const lang of SUPPORTED_LANGUAGES) {
      const l = glassesLanguage(lang)
      const texts = [t(l, 'routeBanner', { dist: '45m' }), t(l, 'routeBanner', { dist: '120m' }), t(l, 'routeBannerLimit')]
      for (const s of texts) {
        for (const ch of s) expect(BANNER_FONT[ch], `${lang}: ${ch} in ${s}`).toBeTruthy()
        expect(bannerTextWidthPx(s), `${lang} ${s}`).toBeLessThanOrEqual(288 - 2 * 3)
      }
      // 방향 카드 배너에도 같은 문구를 쓴다
      const px = renderDirectionCardGray4({ mode: 'arrow', arrowDeg: 0, distanceText: '45m' }, 288, 144, t(l, 'routeBanner', { dist: '45m' }))
      expect(px.length).toBe(288 * 144)
    }
    expect(t('ko', 'routeBanner', { dist: '45m' })).toBe('경로 이탈 45m · 메뉴에서 재탐색')
    expect(t('ja', 'routeBanner', { dist: '45m' })).toBe('経路逸脱 45m · メニューで再検索')
  })

  it('MX-01 힌트 `길게: 메뉴` — 5개 국어 이탈 배너 힌트(방향·지도 보기)가 572px 안에 들어간다', () => {
    expect(t('ko', 'hintLongPressMenu')).toBe('길게: 메뉴')
    for (const lang of SUPPORTED_LANGUAGES) {
      const l = glassesLanguage(lang)
      for (const k of ['hintMoveRoute', 'hintMoveRouteDirection'] as const) {
        const s = `${t(l, k)} · ${t(l, 'hintLongPressMenu')}`
        expect(textWidthPx(s), `${lang}.${k} ${s}`).toBeLessThanOrEqual(572)
        expect(fitLinePx(s, 572), `${lang}.${k}`).toBe(s)
      }
    }
  })

  it('모든 사전 5개 국어 키 일치 — 메뉴 라벨 32 UTF-8B 이하', () => {
    for (const lang of SUPPORTED_LANGUAGES) {
      expect(Object.keys(MESSAGES[lang]).sort(), lang).toEqual(Object.keys(MESSAGES.en).sort())
      const l = glassesLanguage(lang)
      for (const k of ['menuBack', 'menuReroute', 'menuToDirect', 'menuRefreshLocation'] as MessageKey[]) {
        expect(new TextEncoder().encode(t(l, k)).length, `${lang}.${k}`).toBeLessThanOrEqual(32)
      }
      expect(t(l, 'menuRefreshLocation').length).toBeGreaterThan(0)
    }
  })
})

// =========================================================================== ③ 캐시 예산 집행 계층
describe('v0.9.2 ③ 캐시 예산 — ofm-detail 6 MiB 독립 상한 · LRU 축출 · 재시작 복원 · put 롤백(D-04·GM-20·GM-21·DZ-21·GX-01)', () => {
  const b = (n: number, v = 7) => new Uint8Array(n).fill(v)

  it('DEFAULT_LAYER_CAPS — ofm-detail 기본 6 MiB', () => {
    expect(DEFAULT_LAYER_CAPS['ofm-detail']).toBe(MAP_POLICY.detailCacheMaxBytes)
    expect(DEFAULT_LAYER_CAPS['ofm-detail']).toBe(6 * 1024 * 1024)
  })

  it('MemoryLayerCache — 레이어 상한을 넘으면 같은 레이어 안에서만 오래된 것부터 축출(다른 레이어 침식 0)', async () => {
    const cache = new MemoryLayerCache(100_000, { 'ofm-detail': 1000 })
    await cache.put('ofm', 'z13', b(900))
    await cache.put('ofm-detail', 't1', b(400))
    await cache.put('ofm-detail', 't2', b(400))
    await cache.get('ofm-detail', 't1') // t1 최근 사용 → LRU 는 t2
    await cache.put('ofm-detail', 't3', b(400))
    expect(await cache.layerBytes('ofm-detail')).toBeLessThanOrEqual(1000)
    expect(await cache.get('ofm-detail', 't2')).toBeNull()
    expect(await cache.get('ofm-detail', 't1')).not.toBeNull()
    expect(await cache.get('ofm-detail', 't3')).not.toBeNull()
    // 공용 z13 레이어는 그대로(침식 0)
    expect(await cache.get('ofm', 'z13')).not.toBeNull()
    expect(await cache.layerBytes('ofm')).toBe(900)
  })

  it('GM-20 — 상한보다 큰 항목은 기존 항목을 비우지 않고 저장 거부(LayerBudgetExceededError)', async () => {
    const cache = new MemoryLayerCache(100_000, { 'ofm-detail': 1000 })
    await cache.put('ofm-detail', 'a', b(400))
    await cache.put('ofm-detail', 'b', b(400))
    await expect(cache.put('ofm-detail', 'huge', b(1200))).rejects.toBeInstanceOf(LayerBudgetExceededError)
    expect(await cache.layerBytes('ofm-detail')).toBe(800)
    expect(await cache.get('ofm-detail', 'a')).not.toBeNull()
    expect(await cache.get('ofm-detail', 'b')).not.toBeNull()
    expect(await cache.get('ofm-detail', 'huge')).toBeNull()
  })

  it('DetailByteBudget — 상한 초과 새 키는 기존 항목 유지 · 거부(GM-20)', () => {
    const bd = new DetailByteBudget(1000)
    expect(bd.admit('a', 400)).toEqual([])
    expect(bd.admit('b', 400)).toEqual([])
    expect(bd.admit('big', 1001)).toEqual([])
    expect(bd.has('big')).toBe(false)
    expect(bd.bytes).toBe(800)
    expect(bd.keys()).toEqual(['a', 'b'])
  })
})

describe('v0.9.2 ③ IndexedDB ofm-detail 6 MiB — 재시작 복원·강제 집행', () => {
  let factory: FakeIndexedDBFactory
  beforeEach(() => {
    installFakeKeyRange()
    factory = new FakeIndexedDBFactory()
  })
  afterEach(() => uninstallFakeKeyRange())
  const b = (n: number, v = 7) => new Uint8Array(n).fill(v)

  it('세션 재시작(새 캐시 인스턴스) 뒤에도 IndexedDB stats 로 용량을 복원해 6 MiB 상한을 지킨다', async () => {
    const caps = { 'ofm-detail': 1000 }
    const c1 = new IndexedDbLayerCache(factory as unknown as IDBFactory, 100_000, 'db-ofm-detail', caps)
    await c1.put('ofm-detail', 't1', b(400))
    await c1.put('ofm-detail', 't2', b(400))
    await c1.get('ofm-detail', 't1') // t1 최근 사용 → t2 가 오래됨
    c1.close()

    const c2 = new IndexedDbLayerCache(factory as unknown as IDBFactory, 100_000, 'db-ofm-detail', caps)
    expect(await c2.layerBytes('ofm-detail')).toBe(800) // 재시작 복원
    await c2.put('ofm-detail', 't3', b(400))
    expect(await c2.layerBytes('ofm-detail')).toBeLessThanOrEqual(1000)
    expect(await c2.get('ofm-detail', 't2')).toBeNull() // 오래된 것부터 축출
    expect(await c2.get('ofm-detail', 't1')).not.toBeNull()
    expect(await c2.get('ofm-detail', 't3')).not.toBeNull()
    c2.close()
  })

  it('enforceLayerCap — 이전 버전이 6 MiB 를 넘겨 쌓아 둔 레이어도 세션 시작 시 정리한다', async () => {
    const c1 = new IndexedDbLayerCache(factory as unknown as IDBFactory, 100_000, 'db-ofm-detail-trim', { 'ofm-detail': 5000 })
    await c1.put('ofm-detail', 't1', b(400))
    await c1.put('ofm-detail', 't2', b(400))
    await c1.put('ofm-detail', 't3', b(400))
    c1.close()
    expect(factory.dbs.get('db-ofm-detail-trim')).toBeTruthy()
    const c2 = new IndexedDbLayerCache(factory as unknown as IDBFactory, 100_000, 'db-ofm-detail-trim', { 'ofm-detail': 1000 })
    expect(await c2.layerBytes('ofm-detail')).toBe(1200)
    await c2.enforceLayerCap('ofm-detail')
    expect(await c2.layerBytes('ofm-detail')).toBeLessThanOrEqual(1000)
    expect(await c2.get('ofm-detail', 't1')).toBeNull() // 가장 오래된 것 축출
    expect(await c2.get('ofm-detail', 't3')).not.toBeNull()
    c2.close()
  })

  it('초과 항목 저장 거부 — IndexedDB 에서도 기존 항목 유지', async () => {
    const cache = new IndexedDbLayerCache(factory as unknown as IDBFactory, 100_000, 'db-ofm-detail-big', { 'ofm-detail': 1000 })
    await cache.put('ofm-detail', 'a', b(400))
    await expect(cache.put('ofm-detail', 'big', b(1001))).rejects.toBeInstanceOf(LayerBudgetExceededError)
    expect(await cache.layerBytes('ofm-detail')).toBe(400)
    expect(await cache.get('ofm-detail', 'a')).not.toBeNull()
    cache.close()
  })

  it('ResilientLayerCache — 예산 초과는 강등 사유가 아니다(그대로 전달)', async () => {
    const { ResilientLayerCache } = await import('../src/data/cache.ts')
    const cache = new ResilientLayerCache(
      new MemoryLayerCache(100_000, { 'ofm-detail': 100 }),
      new MemoryLayerCache(100_000, { 'ofm-detail': 100 }),
    )
    await expect(cache.put('ofm-detail', 'x', b(200))).rejects.toBeInstanceOf(LayerBudgetExceededError)
    expect(await cache.get('ofm-detail', 'x')).toBeNull()
  })
})

// =========================================================================== ④ 로더 상태 계약
function varint(n: number): number[] {
  const out: number[] = []
  let v = n >>> 0
  while (v >= 0x80) {
    out.push((v & 0x7f) | 0x80)
    v >>>= 7
  }
  out.push(v)
  return out
}
function tagBytes(field: number, wire: number): number[] {
  return varint((field << 3) | wire)
}
function strField(field: number, s: string): number[] {
  const b = Array.from(new TextEncoder().encode(s))
  return [...tagBytes(field, 2), ...varint(b.length), ...b]
}
function bytesField(field: number, b: number[]): number[] {
  return [...tagBytes(field, 2), ...varint(b.length), ...b]
}
function varintField(field: number, n: number): number[] {
  return [...tagBytes(field, 0), ...varint(n)]
}
function packed(field: number, nums: number[]): number[] {
  const body = nums.flatMap(varint)
  return [...tagBytes(field, 2), ...varint(body.length), ...body]
}
function zigzag(n: number): number {
  return ((n << 1) ^ (n >> 31)) >>> 0
}
interface TestFeature {
  layer: 'building' | 'transportation' | 'park' | 'landcover' | 'water' | 'poi' | 'transportation_name'
  props: Record<string, string | number>
  type: 1 | 2 | 3
  points: Array<[number, number]>
}
function makeDetailMvt(features: TestFeature[], extent = 4096): Uint8Array {
  const layers = new Map<string, TestFeature[]>()
  for (const f of features) {
    if (!layers.has(f.layer)) layers.set(f.layer, [])
    layers.get(f.layer)!.push(f)
  }
  const layerMsgs: number[][] = []
  for (const [name, feats] of layers) {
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
    for (const f of feats) {
      const tags: number[] = []
      for (const [k, v] of Object.entries(f.props)) tags.push(keyIdx(k), valIdx(v))
      const geom: number[] = []
      if (f.type === 1) {
        geom.push((1 & 0x7) | (1 << 3), zigzag(f.points[0][0]), zigzag(f.points[0][1]))
      } else if (f.type === 2) {
        geom.push((1 & 0x7) | (1 << 3), zigzag(f.points[0][0]), zigzag(f.points[0][1]))
        geom.push((2 & 0x7) | ((f.points.length - 1) << 3))
        let px = f.points[0][0]
        let py = f.points[0][1]
        for (let i = 1; i < f.points.length; i++) {
          geom.push(zigzag(f.points[i][0] - px), zigzag(f.points[i][1] - py))
          px = f.points[i][0]
          py = f.points[i][1]
        }
      } else {
        geom.push((1 & 0x7) | (1 << 3), zigzag(f.points[0][0]), zigzag(f.points[0][1]))
        geom.push((2 & 0x7) | ((f.points.length - 1) << 3))
        let px = f.points[0][0]
        let py = f.points[0][1]
        for (let i = 1; i < f.points.length; i++) {
          geom.push(zigzag(f.points[i][0] - px), zigzag(f.points[i][1] - py))
          px = f.points[i][0]
          py = f.points[i][1]
        }
        geom.push((7 & 0x7) | (1 << 3))
      }
      featureMsgs.push([...packed(2, tags), ...varintField(3, f.type), ...packed(4, geom)])
    }
    layerMsgs.push([
      ...varintField(15, 2), ...strField(1, name),
      ...featureMsgs.flatMap((fm) => bytesField(2, fm)),
      ...keys.flatMap((k) => strField(3, k)),
      ...values.flatMap((v) => bytesField(4, valueMsg(v))),
      ...varintField(5, extent),
    ])
  }
  return new Uint8Array(layerMsgs.flatMap((lm) => bytesField(3, lm)))
}

const TX = 14065
const TY = 6480
const PX = 2048
const PY = 2048
const CENTER_LL = tilePointToLatLon(14, TX, TY, PX, PY, 4096)
const TEMPLATE = 'https://tiles.openfreemap.org/planet/test/{z}/{x}/{y}.pbf'
const SRC = [{ id: 'github-pages' as const, baseUrl: 'https://example.invalid' }]

function sampleDetailTile(): Uint8Array {
  return makeDetailMvt([
    { layer: 'building', props: { class: 'yes' }, type: 3, points: [[PX - 40, PY - 40], [PX + 40, PY - 40], [PX + 40, PY + 40], [PX - 40, PY + 40]] },
    { layer: 'transportation', props: { class: 'minor' }, type: 2, points: [[PX - 300, PY], [PX + 300, PY]] },
    { layer: 'poi', props: { class: 'railway', subclass: 'subway', name: '서면' }, type: 1, points: [[PX - 10, PY - 60]] },
  ])
}

/** 실패를 지정한 타일 키 목록과 수신 카운트를 가진 로더 — 시계 주입 가능 */
function makeDetailLoader(opts: { failTiles?: string[]; emptyTiles?: string[]; start?: number; cache?: MemoryLayerCache } = {}) {
  const bytes = sampleDetailTile()
  const sent: string[] = []
  let nowMs = opts.start ?? NOW0
  const fail = new Set(opts.failTiles ?? [])
  const empty = new Set(opts.emptyTiles ?? [])
  const ofmFetch = (async (url: string | URL) => {
    const u = String(url)
    sent.push(u)
    if (u === 'https://tiles.openfreemap.org/planet') {
      return new Response(JSON.stringify({ tiles: [TEMPLATE] }), { status: 200 })
    }
    const m = u.match(/\/14\/(\d+)\/(\d+)\.pbf$/)
    if (m) {
      const key = `14/${m[1]}/${m[2]}`
      if (fail.has(key)) return new Response('nope', { status: 503 })
      if (empty.has(key)) return new Response(bytes.slice(0, 4), { status: 200 })
      return new Response(bytes as unknown as BodyInit, { status: 200 })
    }
    return new Response('not found', { status: 404 })
  }) as unknown as typeof fetch
  const cache = opts.cache ?? new MemoryLayerCache()
  const loader = new ToiletDataLoader({
    sources: SRC, cache, fetchImpl: ofmFetch, ofmFetchImpl: ofmFetch,
    ofmTileJsonUrl: 'https://tiles.openfreemap.org/planet', ofmTemplate: TEMPLATE,
    hostTimeoutMs: 4000, totalTimeoutMs: 15000,
    now: () => nowMs,
  })
  return {
    loader, cache, sent,
    advance: (ms: number) => { nowMs += ms },
    now: () => nowMs,
    pbfSent: () => sent.filter((u) => u.endsWith('.pbf')),
  }
}

// 타일 경계 바로 위(남쪽 경계 + 약 55m) — z14 타일 2장(TY·TY+1)에 걸친다
const BOUNDARY_LAT = tilePointToLatLon(14, TX, TY + 1, 0, 0)[0]
const TWO_TILE_CENTER = { lat: BOUNDARY_LAT + 0.0005, lon: CENTER_LL[1] }

describe('v0.9.2 ④ 로더 상태 계약 — ready/partial/empty/failed · 타일 백오프(D-03·DX-01·DX-02·DZ-34)', () => {
  it('ready — 전 타일 성공 · coverage bbox 포함 · missing 0 · retryAt null', async () => {
    const h = makeDetailLoader()
    const res = await h.loader.loadDetailSketchAround(CENTER_LL[0], CENTER_LL[1], { spanM: 300 })
    expect(res.status).toBe('ready')
    expect(res.missing).toEqual([])
    expect(res.retryAt).toBeNull()
    expect(res.tiles.length).toBeGreaterThanOrEqual(1)
    for (const tile of res.tiles) {
      expect(tile.status).toBe('ok')
      expect(tile.bbox[2]).toBeGreaterThan(tile.bbox[0])
      expect(tile.bbox[3]).toBeGreaterThan(tile.bbox[1])
    }
    expect(res.source!.buildings.length).toBe(1)
  })

  it('partial — 1장 성공 + 1장 실패 → 성공 타일 bbox 만 커버리지, 실패 타일은 missing + retryAt', async () => {
    const tiles = await (async () => {
      // 실제 bbox 교차 타일을 먼저 확인하기 위해 실패 목록을 비워 한 번 조회
      const probe = makeDetailLoader()
      const r = await probe.loader.loadDetailSketchAround(TWO_TILE_CENTER.lat, TWO_TILE_CENTER.lon, { spanM: 300 })
      return r.tiles.map((x) => x.key)
    })()
    expect(tiles.length).toBeGreaterThanOrEqual(2)
    const failKey = tiles.find((k) => k !== `14/${TX}/${TY}`) ?? tiles[1]
    const h = makeDetailLoader({ failTiles: [failKey] })
    const res = await h.loader.loadDetailSketchAround(TWO_TILE_CENTER.lat, TWO_TILE_CENTER.lon, { spanM: 300 })
    expect(res.status).toBe('partial')
    expect(res.source).not.toBeNull()
    expect(res.missing).toContain(failKey)
    expect(res.retryAt).toBeGreaterThan(h.now())
    const ok = res.tiles.filter((x) => x.status === 'ok')
    const failed = res.tiles.filter((x) => x.status === 'failed')
    expect(ok.length).toBeGreaterThanOrEqual(1)
    expect(failed.length).toBeGreaterThanOrEqual(1)
    expect(failed.map((x) => x.key)).toEqual(res.missing)
    expect(ok.length + failed.length).toBe(res.tiles.length)
  })

  it('D-03·DX-01 — 실패 타일은 백오프 동안 네트워크를 다시 치지 않는다(같은 영역·다른 영역 키 모두)', async () => {
    const probe = makeDetailLoader()
    const r0 = await probe.loader.loadDetailSketchAround(TWO_TILE_CENTER.lat, TWO_TILE_CENTER.lon, { spanM: 300 })
    const keys = r0.tiles.map((x) => x.key)
    expect(keys.length).toBeGreaterThanOrEqual(2)
    const failKey = keys.find((k) => k !== `14/${TX}/${TY}`)!
    const h = makeDetailLoader({ failTiles: [failKey] })
    const first = await h.loader.loadDetailSketchAround(TWO_TILE_CENTER.lat, TWO_TILE_CENTER.lon, { spanM: 300 })
    expect(first.status).toBe('partial')
    const callsAfterFirst = h.pbfSent().length
    const failedCalls = h.pbfSent().filter((u) => u.includes(failKey.split('/').slice(1).join('/')))
    expect(failedCalls.length).toBe(1)
    // 같은 위치 재호출 — 실패 타일 재요청 0(나머지는 세션 메모리)
    await h.loader.loadDetailSketchAround(TWO_TILE_CENTER.lat, TWO_TILE_CENTER.lon, { spanM: 300 })
    expect(h.pbfSent().length).toBe(callsAfterFirst)
    // 영역 키가 바뀌어도(DX-01) 같은 실패 타일이 포함되면 그 타일은 재요청하지 않는다
    await h.loader.loadDetailSketchAround(TWO_TILE_CENTER.lat - 0.0002, TWO_TILE_CENTER.lon, { spanM: 300 })
    expect(h.pbfSent().filter((u) => u.includes(failKey.split('/').slice(1).join('/'))).length).toBe(1)
    // 백오프(30s) 뒤에는 다시 시도한다
    h.advance(MAP_POLICY.detailRetryBaseMs + 1000)
    const after = await h.loader.loadDetailSketchAround(TWO_TILE_CENTER.lat, TWO_TILE_CENTER.lon, { spanM: 300 })
    expect(h.pbfSent().filter((u) => u.includes(failKey.split('/').slice(1).join('/'))).length).toBe(2)
    expect(after.status).toBe('partial')
  })

  it('백오프 2회 연속 실패 → 간격 2배(60s) 로 늘어난다', async () => {
    const probe = makeDetailLoader()
    const r0 = await probe.loader.loadDetailSketchAround(CENTER_LL[0], CENTER_LL[1], { spanM: 300 })
    const key = r0.tiles[0].key
    const h = makeDetailLoader({ failTiles: [key] })
    await h.loader.loadDetailSketchAround(CENTER_LL[0], CENTER_LL[1], { spanM: 300 })
    const n1 = h.pbfSent().length
    h.advance(MAP_POLICY.detailRetryBaseMs + 100)
    await h.loader.loadDetailSketchAround(CENTER_LL[0], CENTER_LL[1], { spanM: 300 })
    expect(h.pbfSent().length).toBe(n1 + 1)
    // 2회차 실패 → 다음 백오프는 60초
    h.advance(MAP_POLICY.detailRetryBaseMs + 100)
    await h.loader.loadDetailSketchAround(CENTER_LL[0], CENTER_LL[1], { spanM: 300 })
    expect(h.pbfSent().length).toBe(n1 + 1) // 60초 전이라 미요청
    h.advance(MAP_POLICY.detailRetryBaseMs + 100)
    await h.loader.loadDetailSketchAround(CENTER_LL[0], CENTER_LL[1], { spanM: 300 })
    expect(h.pbfSent().length).toBe(n1 + 2)
  })

  it('DX-02 — 정상 빈 타일은 empty(재시도 대상 아님) 로 구분한다', async () => {
    const probe = makeDetailLoader()
    const r0 = await probe.loader.loadDetailSketchAround(CENTER_LL[0], CENTER_LL[1], { spanM: 300 })
    const keys = r0.tiles.map((x) => x.key)
    const h = makeDetailLoader({ emptyTiles: keys })
    const res = await h.loader.loadDetailSketchAround(CENTER_LL[0], CENTER_LL[1], { spanM: 300 })
    expect(res.status).toBe('empty')
    expect(res.source).toBeNull()
    expect(res.missing).toEqual([])
    expect(res.retryAt).toBeNull()
    expect(res.tiles.every((x) => x.status === 'empty')).toBe(true)
    const n = h.pbfSent().length
    const again = await h.loader.loadDetailSketchAround(CENTER_LL[0], CENTER_LL[1], { spanM: 300 })
    expect(again.status).toBe('empty')
    expect(h.pbfSent().length).toBe(n) // 재요청 0
  })

  it('failed — 전 타일 실패 · source null · retryAt (무한 즉시 재요청 차단)', async () => {
    const probe = makeDetailLoader()
    const keys = (await probe.loader.loadDetailSketchAround(CENTER_LL[0], CENTER_LL[1], { spanM: 300 })).tiles.map((x) => x.key)
    const h = makeDetailLoader({ failTiles: keys })
    const res = await h.loader.loadDetailSketchAround(CENTER_LL[0], CENTER_LL[1], { spanM: 300 })
    expect(res.status).toBe('failed')
    expect(res.source).toBeNull()
    expect(res.missing.length).toBe(keys.length)
    expect(res.retryAt).toBeGreaterThan(h.now())
    const n = h.pbfSent().length
    await h.loader.loadDetailSketchAround(CENTER_LL[0], CENTER_LL[1], { spanM: 300 })
    expect(h.pbfSent().length).toBe(n)
  })
})

// =========================================================================== ③-b 로더 캐시 예산 롤백
describe('v0.9.2 ③-b 로더 — ofm-detail 6 MiB 강제 · 초과 타일 저장 거부 · put 실패 롤백(GM-21·DX-05)', () => {
  it('타일이 레이어 상한보다 크면 저장하지 않고 데이터는 정상 반환 · cacheBytes 0', async () => {
    const cache = new MemoryLayerCache(100_000, { 'ofm-detail': 100 }) // 타일(수백 B)보다 작은 상한
    const h = makeDetailLoader({ cache })
    const res = await h.loader.loadDetailSketchAround(CENTER_LL[0], CENTER_LL[1], { spanM: 300 })
    expect(res.status).toBe('ready')
    expect(res.source).not.toBeNull()
    expect(await cache.layerBytes('ofm-detail')).toBe(0)
    expect(h.loader.detailCacheStats().cacheBytes).toBe(0)
    expect(h.loader.detailCacheStats().memoEntries).toBeGreaterThanOrEqual(1)
  })

  it('캐시 put 이 실패해도 데이터는 정상 반환 · 예산 계정은 저장소 실측값(0)으로 롤백', async () => {
    const real = new MemoryLayerCache(100_000, { 'ofm-detail': MAP_POLICY.detailCacheMaxBytes })
    const failing = {
      maxBytes: real.maxBytes,
      get: (layer: any, key: string) => real.get(layer, key),
      put: async () => { throw new Error('quota') },
      bytesUsed: () => real.bytesUsed(),
      layerBytes: (layer: any) => real.layerBytes(layer),
      clear: (layer?: any) => real.clear(layer),
    }
    const h = makeDetailLoader({ cache: real })
    // 로더 캐시를 put 실패 스토어로 교체
    ;(h.loader as any).cache = failing
    const res = await h.loader.loadDetailSketchAround(CENTER_LL[0], CENTER_LL[1], { spanM: 300 })
    expect(res.status).toBe('ready')
    expect(res.source).not.toBeNull()
    expect(h.loader.detailCacheStats().cacheBytes).toBe(0) // 롤백 — 저장 안 된 바이트를 계상하지 않는다
  })

  it('6 MiB 상한 — 작은 상한(1장 크기×2)으로 재시작해도 layerBytes 가 상한을 넘지 않는다', async () => {
    const bytes = sampleDetailTile()
    const cap = bytes.byteLength * 2
    const cache = new MemoryLayerCache(100_000, { 'ofm-detail': cap })
    const h1 = makeDetailLoader({ cache })
    // 타일 1장(TX/TY)만 성공하는 영역
    await h1.loader.loadDetailSketchAround(CENTER_LL[0], CENTER_LL[1], { spanM: 300 })
    const used = await cache.layerBytes('ofm-detail')
    expect(used).toBeGreaterThan(0)
    expect(used).toBeLessThanOrEqual(cap)
    // 다른 영역(다른 타일)을 하나 더 받으면 상한 이내로 LRU 축출
    const otherLat = tilePointToLatLon(14, TX, TY - 1, PX, PY, 4096)[0]
    const h2 = makeDetailLoader({ cache })
    await h2.loader.loadDetailSketchAround(otherLat, CENTER_LL[1], { spanM: 300 })
    expect(await cache.layerBytes('ofm-detail')).toBeLessThanOrEqual(cap)
  })
})

// =========================================================================== ⑤ 라벨 폴백 · 축척바 백킹
describe('v0.9.2 ⑤ 라벨 폴백(D-06) · 축척바 검정 백킹(D-02)', () => {
  it('name:ko 글리프 미지원 → name:en 폴백으로 그린다(서울역 → Seoul Station)', () => {
    const tile = makeDetailMvt([
      { layer: 'poi', props: { class: 'railway', subclass: 'subway', 'name:ko': '서울역', 'name:en': 'Seoul Station' }, type: 1, points: [[PX, PY]] },
    ])
    const parsed = parseOfmDetailTile(tile, 14, TX, TY)
    expect(parsed.stations[0].text).toBe('서울역')
    expect(parsed.stations[0].alts).toEqual(['Seoul Station'])
    const bb: [number, number, number, number] = [CENTER_LL[0] - 0.003, CENTER_LL[1] - 0.003, CENTER_LL[0] + 0.003, CENTER_LL[1] + 0.003]
    const merged = mergeOfmDetailTiles([parsed], bb)
    expect(merged.label!.text).toBe('서울역')
    expect(merged.label!.alts).toEqual(['Seoul Station'])
    expect(labelTextSupported('서울역')).toBe(true) // v1.4.1 K1 — 한글 라벨 글리프 확충으로 서울역도 직접 표시
    expect(labelTextSupported('東京駅')).toBe(false) // 미지원 한자 → 다음 후보(영문) 폴백 대상
    expect(labelTextSupported('Seoul Station')).toBe(true)
    // 도로명도 같은 폴백
    const roadTile = makeDetailMvt([
      { layer: 'transportation_name', props: { class: 'primary', 'name:ko': '테헤란로', 'name:en': 'Teheran-ro' }, type: 2, points: [[PX, PY], [PX + 10, PY]] },
    ])
    const roadParsed = parseOfmDetailTile(roadTile, 14, TX, TY)
    expect(roadParsed.roads[0].text).toBe('테헤란로')
    expect(roadParsed.roads[0].alts).toEqual(['Teheran-ro'])
  })

  it('drawMapLabel — 대표 이름 미지원이면 alts 폴백을 그리고, 모두 미지원이면 안전 생략(null)', () => {
    const baseObstacles = { bannerH: 0, compass: [266, 22, 15] as [number, number, number], target: null, self: null }
    // 대표 이름(한글) 미지원 → 영문 폴백
    const buf = new Uint8Array(288 * 144)
    const rect = drawMapLabel(buf, 288, 144, '서울역', 144, 72, { ...baseObstacles, alts: ['Seoul Station'] })
    expect(rect).not.toBeNull()
    expect(Array.from(buf).filter((v) => v === 12).length).toBeGreaterThan(10)
    // 대표 이름이 지원되면 대표 이름을 그린다(폴백 미사용)
    const buf2 = new Uint8Array(288 * 144)
    const r2 = drawMapLabel(buf2, 288, 144, '서면', 144, 72, { ...baseObstacles, alts: ['Seomyeon'] })
    expect(r2).not.toBeNull()
    expect((r2!.x1 - r2!.x0)).toBeLessThan(drawMapLabel(new Uint8Array(288 * 144), 288, 144, 'Seomyeon', 144, 72, baseObstacles)!.x1 - drawMapLabel(new Uint8Array(288 * 144), 288, 144, 'Seomyeon', 144, 72, baseObstacles)!.x0)
    // 모두 미지원 → null(안전 생략 · 깨진 글자 없음)
    expect(drawMapLabel(new Uint8Array(288 * 144), 288, 144, '無名', 144, 72, { ...baseObstacles, alts: ['無名駅'] })).toBeNull()
  })

  it('buildDetailGeometry · renderSketchGray4 — alts 가 상세 모델·렌더까지 전달된다', () => {
    const detail: SketchDetailSource = {
      buildings: [], parks: [], water: [], minor: [],
      label: { text: '서울역', alts: ['Seoul Station'], lat: BASE.lat, lon: BASE.lon, kind: 'station' },
    }
    const proj = (lat: number, lon: number): [number, number] => [144 + (lon - BASE.lon) * 10000, 72 - (lat - BASE.lat) * 10000]
    const g = buildDetailGeometry(detail, proj, SKETCH_WIDTH, SKETCH_HEIGHT)!
    expect(g.label).toMatchObject({ text: '서울역', alts: ['Seoul Station'] })
    const model = buildSketchModel({ center: BASE, self: null, target: null, lines: null, spanM: 300, detail })
    const px = renderSketchGray4(model)
    expect(Array.from(px).filter((v) => v === 12).length).toBeGreaterThan(10) // 영문 폴백 라벨이 그려졌다
  })

  it('drawScaleBar — 검정 백킹이 밝기 15 위에도 실제로 덮어 쓴다(D-02)', () => {
    const px = new Uint8Array(288 * 144).fill(15)
    const bar = drawScaleBar(px, 288, 144, 300)
    expect(bar).toEqual({ meters: 50, px: 48 })
    const y = 144 - 8
    expect(px[(y - 1) * 288 + 20]).toBe(0) // 백킹 위 1px
    expect(px[(y + 1) * 288 + 20]).toBe(0) // 백킹 아래 1px
    expect(px[y * 288 + 20]).toBe(12) // 막대
  })
})

// =========================================================================== ④-b 플러그인 계약
function fac(over: Partial<DisplayFacility> & { id: string; lat: number; lon: number }): DisplayFacility {
  return {
    name: '서면 화장실', access: 'public', opening_hours: null, timezone: null,
    fee: null, wheelchair: null, changing_table: null, source_refs: [], source_updated_at: null,
    location_confidence: null, layer: 'odbl', tags: [], displayName: '서면 화장실',
    ...over,
  } as unknown as DisplayFacility
}
function fakeBridge() {
  let locCb: ((l: any) => void) | null = null
  const calls: { images: any[]; text: any[]; rebuild: any[] } = { images: [], text: [], rebuild: [] }
  const bridge = {
    async createStartUpPageContainer() { return 0 },
    async rebuildPageContainer(c: any) { calls.rebuild.push(c); return true },
    async textContainerUpgrade(c: any) { calls.text.push(c); return true },
    async updateImageRawData(d: any) { calls.images.push(d); return { result: 0 } },
    onEvenHubEvent() { return () => {} },
    async shutDownPageContainer() { return true },
    async getAppLocation() { return null },
    async startAppLocationUpdates() { return true },
    async stopAppLocationUpdates() { return true },
    onAppLocationChanged(cb: (l: any) => void) { locCb = cb; return () => { locCb = null } },
  }
  return { bridge, calls, loc: (l: any) => locCb?.(l) }
}
const KR_LINES: RoadLine[] = [
  { classCode: 3, points: [[BASE.lat, BASE.lon - 0.003], [BASE.lat, BASE.lon + 0.003]] },
]
const DETAIL_SOURCE: SketchDetailSource = {
  buildings: [[
    [BASE.lat + 0.0005, BASE.lon - 0.0006], [BASE.lat + 0.0005, BASE.lon + 0.0006],
    [BASE.lat - 0.0005, BASE.lon + 0.0006], [BASE.lat - 0.0005, BASE.lon - 0.0006],
  ]],
  parks: [], water: [],
  minor: [{ kind: 'minor', points: [[BASE.lat + 0.001, BASE.lon - 0.001], [BASE.lat + 0.001, BASE.lon + 0.001]] }],
  label: { text: '서면', lat: BASE.lat, lon: BASE.lon, kind: 'station' },
}
const OK_TILE: DetailTileCoverage = {
  key: '14/14065/6480', z: 14, x: 14065, y: 6480,
  bbox: [BASE.lat - 0.002, BASE.lon - 0.002, BASE.lat + 0.0001, BASE.lon + 0.002], status: 'ok',
}
const FAIL_TILE: DetailTileCoverage = {
  key: '14/14065/6479', z: 14, x: 14065, y: 6479,
  bbox: [BASE.lat + 0.0001, BASE.lon - 0.002, BASE.lat + 0.004, BASE.lon + 0.002], status: 'failed',
}

async function setupPlugin(opts: {
  respond?: (lat: number, lon: number, n: number) => DetailLoadResult
  detailAutoLive?: () => boolean
} = {}) {
  let nowMs = NOW0
  const now = () => new Date(nowMs)
  const fb = fakeBridge()
  let detailCalls = 0
  let roadCalls = 0
  const F1 = fac({ id: 'osm:n1', lat: BASE.lat, lon: BASE.lon + 78 / 111320 / Math.cos((BASE.lat * Math.PI) / 180), name: '서면 화장실' })
  const plugin = new ToiletGlassesPlugin({
    bridge: fb.bridge,
    initialLocation: { latitude: BASE.lat, longitude: BASE.lon, heading: 90, accuracy: 8, timestamp: NOW0 },
    loadFacilities: async () => ({ facilities: [F1], region: 'kr', regions: ['kr'] }),
    loadRoadLines: async () => { roadCalls++; return KR_LINES },
    loadDetail: async (lat: number, lon: number) => {
      detailCalls++
      if (opts.respond) return opts.respond(lat, lon, detailCalls)
      return { status: 'ready', source: DETAIL_SOURCE, tiles: [OK_TILE], missing: [], retryAt: null }
    },
    detailStats: () => ({ memoEntries: 1, memoBytes: 100, cacheBytes: 200, memoMaxBytes: MAP_POLICY.sessionMemMaxBytes, cacheMaxBytes: MAP_POLICY.detailCacheMaxBytes }),
    ...(opts.detailAutoLive ? { detailAutoLive: opts.detailAutoLive } : {}),
    lang: 'ko',
    now,
    unlockDelayMs: 1,
    imageMinIntervalMs: 0,
    flags: { inputReliabilityV3: false },
  })
  await plugin.start()
  await sleep(5)
  return {
    fb, plugin, calls: fb.calls,
    detailCalls: () => detailCalls,
    roadCalls: () => roadCalls,
    nowMs: () => nowMs,
    advance: (ms: number) => { nowMs += ms },
    async toMove() {
      await plugin.handleEvent({ listEvent: { currentSelectItemIndex: 0, eventType: 0 } })
      await sleep(4)
      await plugin.handleEvent({ sysEvent: { eventType: 0 } })
      await sleep(30)
    },
  }
}

const textOf = (spec: PageSpec, name: string): string => spec.texts.find((x) => x.name === name)?.content ?? ''

describe('v0.9.2 ④-b 플러그인 상태 계약 — disabled · 쿨다운 · partial 커버리지 · empty · DX-04 유지', () => {
  it('DZ-33 — autoLive OFF(detailAutoLive=false)면 상세 로더를 한 번도 부르지 않고 상태는 disabled', async () => {
    const s = await setupPlugin({ detailAutoLive: () => false })
    await s.toMove()
    expect(s.detailCalls()).toBe(0)
    expect(s.plugin.snapshot().detailState).toBe('disabled')
    expect(s.plugin.snapshot().detailBuildings).toBe(0)
    // 위치 fix 가 여러 번 와도 호출 0
    for (let i = 0; i < 3; i++) {
      s.fb.loc({ latitude: BASE.lat + i * 0.00001, longitude: BASE.lon, heading: 90, accuracy: 8, timestamp: s.nowMs() })
      await sleep(8)
    }
    expect(s.detailCalls()).toBe(0)
  })

  it('D-03 — 상세 실패 뒤 같은 영역에서 1Hz 재요청 루프 없음(쿨다운) · 쿨다운 뒤 재시도', async () => {
    const s = await setupPlugin({
      respond: () => {
        if (s.detailCalls() === 1) {
          return { status: 'failed', source: null, tiles: [{ ...OK_TILE, status: 'failed' }], missing: [OK_TILE.key], retryAt: NOW0 + 30_000 }
        }
        return { status: 'ready', source: DETAIL_SOURCE, tiles: [OK_TILE], missing: [], retryAt: null }
      },
    })
    await s.toMove()
    expect(s.detailCalls()).toBe(1)
    expect(s.plugin.snapshot().detailState).toBe('failed')
    expect(s.plugin.snapshot().detailMissingTiles).toEqual([OK_TILE.key])
    expect(s.plugin.snapshot().detailRetryAt).toBe(NOW0 + 30_000)
    // 같은 영역에서 fix 여러 번 — 쿨다운 동안 호출 0
    for (let i = 0; i < 4; i++) {
      s.fb.loc({ latitude: BASE.lat + i * 0.00002, longitude: BASE.lon, heading: 90, accuracy: 8, timestamp: s.nowMs() })
      await sleep(8)
    }
    expect(s.detailCalls()).toBe(1)
    // 쿨다운 경과 뒤 fix → 재시도 1회 → 성공
    s.advance(31_000)
    s.fb.loc({ latitude: BASE.lat + 0.0001, longitude: BASE.lon, heading: 90, accuracy: 8, timestamp: s.nowMs() })
    await sleep(20)
    expect(s.detailCalls()).toBe(2)
    expect(s.plugin.snapshot().detailState).toBe('ok')
    expect(s.plugin.snapshot().detailBuildings).toBe(1)
    expect(s.plugin.snapshot().detailMissingTiles).toEqual([])
  })

  it('DZ-34 — partial 은 성공 타일만 커버리지 · 성공 타일 안에서는 재요청 0 · 미커버(실패) 타일로 가면 보완 요청', async () => {
    let mode: 'partial' | 'ready' = 'partial'
    const s = await setupPlugin({
      respond: () => mode === 'partial'
        ? { status: 'partial', source: DETAIL_SOURCE, tiles: [OK_TILE, FAIL_TILE], missing: [FAIL_TILE.key], retryAt: NOW0 + 30_000 }
        : { status: 'ready', source: DETAIL_SOURCE, tiles: [{ ...FAIL_TILE, status: 'ok', key: '14/14065/6479' }], missing: [], retryAt: null },
    })
    await s.toMove()
    expect(s.detailCalls()).toBe(1)
    expect(s.plugin.snapshot().detailState).toBe('partial')
    expect(s.plugin.snapshot().detailMissingTiles).toEqual([FAIL_TILE.key])
    expect(s.plugin.snapshot().detailBuildings).toBe(1)
    // 성공 타일 안에서 이동 — 커버리지 재사용, 재요청 0
    s.fb.loc({ latitude: BASE.lat + 0.00005, longitude: BASE.lon + 0.00005, heading: 90, accuracy: 8, timestamp: s.nowMs() })
    await sleep(15)
    expect(s.detailCalls()).toBe(1)
    // 미커버(실패) 타일로 이동 — 다른 요청 키이므로 보완 요청이 나간다
    mode = 'ready'
    s.advance(1000)
    s.fb.loc({ latitude: BASE.lat + 0.0004, longitude: BASE.lon, heading: 90, accuracy: 8, timestamp: s.nowMs() })
    await sleep(30)
    expect(s.detailCalls()).toBeGreaterThanOrEqual(2)
  })

  it('DX-02 — 정상 빈 영역(empty)은 표시 없음 + 커버된 영역으로 기억(재요청 0)', async () => {
    const s = await setupPlugin({
      respond: () => ({ status: 'empty', source: null, tiles: [{ ...OK_TILE, status: 'empty' }], missing: [], retryAt: null }),
    })
    await s.toMove()
    expect(s.detailCalls()).toBe(1)
    expect(s.plugin.snapshot().detailState).toBe('empty')
    expect(s.plugin.snapshot().detailBuildings).toBe(0)
    for (let i = 0; i < 3; i++) {
      s.fb.loc({ latitude: BASE.lat + i * 0.00002, longitude: BASE.lon, heading: 90, accuracy: 8, timestamp: s.nowMs() })
      await sleep(8)
    }
    expect(s.detailCalls()).toBe(1)
  })

  it('DX-03 — 요청 중 autoLive OFF → 응답이 와도 상세를 적용하지 않고 disabled 로 폐기', async () => {
    let live = true
    let release: (r: DetailLoadResult) => void = () => {}
    const s = await setupPlugin({
      detailAutoLive: () => live,
      respond: () => new Promise<DetailLoadResult>((resolve) => { release = resolve }) as unknown as DetailLoadResult,
    })
    await s.toMove()
    expect(s.detailCalls()).toBe(1) // 요청이 진행 중(대기)
    live = false // 응답 오기 전에 autoLive OFF
    release({ status: 'ready', source: DETAIL_SOURCE, tiles: [OK_TILE], missing: [], retryAt: null })
    await sleep(20)
    expect(s.plugin.snapshot().detailState).toBe('disabled')
    expect(s.plugin.snapshot().detailBuildings).toBe(0)
    const sketch = (s.plugin as any).sketch
    expect(sketch.detail ?? null).toBeNull()
  })

  it('DX-04 — 새 영역 요청이 실패해도 기존 상세가 현재 위치를 덮으면 유지한다', async () => {
    const s = await setupPlugin({
      respond: (_lat, _lon, n) => n === 1
        ? { status: 'ready', source: DETAIL_SOURCE, tiles: [OK_TILE], missing: [], retryAt: null }
        : { status: 'failed', source: null, tiles: [{ ...OK_TILE, status: 'failed' }], missing: [OK_TILE.key], retryAt: NOW0 + 30_000 },
    })
    await s.toMove()
    expect(s.plugin.snapshot().detailBuildings).toBe(1)
    const p: any = s.plugin as any
    // 현재 위치(BASE)는 기존 OK 타일 안 — 다른 중심으로 상세 요청이 실패해도 기존 상세 유지
    p.requestDetail({ lat: BASE.lat + 0.003, lon: BASE.lon }, p.sketchAnchor.spanM)
    await sleep(20)
    expect(s.plugin.snapshot().detailState).toBe('failed')
    expect(p.detailSource).not.toBeNull()
    expect(p.sketch.detail).not.toBeNull()
    expect(s.plugin.snapshot().detailBuildings).toBe(1)
  })

  it('GX-01 — snapshot 에 상세 캐시 지표(detailCache)가 배선된다', async () => {
    const s = await setupPlugin()
    await s.toMove()
    expect(s.plugin.snapshot().detailCache).toEqual({
      memoEntries: 1, memoBytes: 100, cacheBytes: 200,
      memoMaxBytes: MAP_POLICY.sessionMemMaxBytes, cacheMaxBytes: MAP_POLICY.detailCacheMaxBytes,
    })
  })

  it('MX-01 — 이탈 배너 중 힌트에 `길게: 메뉴` 가 붙고, 메뉴를 한 번 열면 사라진다', async () => {
    const s = await setupPlugin()
    await s.toMove()
    const p: any = s.plugin as any
    p.moveMode = 'route'
    p.routeStatus = 'active'
    p.routeResult = { provider: 'ors', coordinates: [], distanceM: 100, durationSec: 80 }
    p.routeTracker = { points: [{ lat: BASE.lat, lon: BASE.lon }, { lat: BASE.lat, lon: BASE.lon + 0.001 }], update: () => p.routeState }
    p.routeState = {
      segIndex: 0, snapped: { lat: BASE.lat, lon: BASE.lon }, remainingM: 100, etaSec: 80, distanceToNextStepM: 50,
      nextStepIndex: 0, nextManeuver: null, arrived: false, offRoute: true, offRouteDistanceM: 45, nearestPoint: { lat: BASE.lat, lon: BASE.lon },
      nextStep: null, offRouteSuspect: false,
    }
    p.dialModel = { mode: 'arrow', arrowDeg: 90, distanceText: '50m' }
    await p.renderPage()
    await sleep(5)
    let spec = s.plugin.buildSpec()
    expect(textOf(spec, 'hintMove')).toBe('탭: 방향 보기 · 더블탭: 뒤로 · 길게: 메뉴')
    // 방향 보기에서도 같은 발견성 문구
    expect(await s.plugin.handleEvent({ textEvent: { eventType: 0 } })).toBe('updated')
    await sleep(10)
    spec = s.plugin.buildSpec()
    expect(textOf(spec, 'hintMove')).toBe('탭: 지도 보기 · 더블탭: 뒤로 · 길게: 메뉴')
    // 메뉴 4번(위치 새로고침)을 한 번 열면 발견성 문구가 사라진다
    expect(await s.plugin.handleEvent({ menuItemClickEvent: { itemID: 4 } })).toBe('updated')
    await sleep(10)
    spec = s.plugin.buildSpec()
    expect(textOf(spec, 'hintMove')).toBe('탭: 지도 보기 · 더블탭: 뒤로')
  })

  it('D-09·D-08 — 경로 보행 메뉴 4항목: 뒤로/경로 재탐색/직선으로 전환/위치 새로고침 · 3번=직선 전환 · 4번=API 0', async () => {
    const s = await setupPlugin()
    await s.toMove()
    const p: any = s.plugin as any
    p.moveMode = 'route'
    p.routeStatus = 'active'
    p.routeResult = { provider: 'ors', coordinates: [], distanceM: 100, durationSec: 80 }
    p.routeTracker = { points: [{ lat: BASE.lat, lon: BASE.lon }, { lat: BASE.lat, lon: BASE.lon + 0.001 }], update: () => p.routeState }
    p.routeState = {
      segIndex: 0, snapped: { lat: BASE.lat, lon: BASE.lon }, remainingM: 100, etaSec: 80, distanceToNextStepM: 50,
      nextStepIndex: 0, nextManeuver: null, arrived: false, offRoute: false, offRouteDistanceM: 0, nearestPoint: null,
      nextStep: null, offRouteSuspect: false,
    }
    p.dialModel = { mode: 'arrow', arrowDeg: 90, distanceText: '50m' }
    await p.renderPage()
    await sleep(5)
    const spec = s.plugin.buildSpec()
    expect(spec.menu!.map((m) => m.name)).toEqual(['뒤로', '경로 재탐색', '직선으로 전환', '위치 새로고침'])
    expect(s.plugin.snapshot().moveInteraction!.menuActions.map((m) => m.labelKey))
      .toEqual(['menuBack', 'menuReroute', 'menuToDirect', 'menuRefreshLocation'])
    // 4번 위치 새로고침 → API 0 · 경로 유지
    expect(await s.plugin.handleEvent({ menuItemClickEvent: { itemID: 4 } })).toBe('updated')
    await sleep(10)
    expect(s.plugin.snapshot().moveMode).toBe('route')
    expect(s.plugin.snapshot().routeActive).toBe(true)
    expect(s.plugin.snapshot().moveInteraction!.menuActions.map((m) => m.labelKey)).toEqual(['menuBack', 'menuReroute', 'menuToDirect', 'menuRefreshLocation'])
    // 3번 직선으로 전환 → 경로 종료 · 직선 안내
    expect(await s.plugin.handleEvent({ menuItemClickEvent: { itemID: 3 } })).toBe('switched')
    expect(s.plugin.snapshot().moveMode).toBe('straight')
    expect(s.plugin.snapshot().routeActive).toBe(false)
  })
})
