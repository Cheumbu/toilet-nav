/**
 * v0.7.0 — ④ 단일 렌더 스케줄러 정책(RenderScheduler) 회귀 테스트
 *  - 3-tier: Fast 텍스트 600ms · Medium 다이얼 1,500ms · Slow 약도 5,000ms
 *  - Slow 약도 기준점: 10m · 15° · 축척 단계(300/500/750/1000m + 15% 히스테리시스) · 경로 버전/회전 지점
 *  - O-1: 경로 약도 키에 원시 heading 1°·alongM 5m 토큰이 없다 — 1°/5m 변화로 키가 바뀌지 않는다
 *  - 도로 데이터 roadDataKey(커버리지, heading 제외) — 회전만으로 재요청 0회
 *  - 이미지 우선순위: 다이얼 우선, 약도 15초 기아 시 약도 먼저, 둘 다 준비되면 번갈아(기아 방지)
 */
import { describe, expect, it } from 'vitest'
import { RenderScheduler, type SketchAnchor } from '../src/glasses/render-scheduler.ts'

function anchor(over: Partial<SketchAnchor> = {}): SketchAnchor {
  return {
    lat: 35.1152, lon: 129.0422, headingDeg: 0, spanM: 300, modal: 'route', facilityId: 'osm:n1',
    routeRevision: 1, nextStepIndex: 2, offRoute: false, arrived: false, roadTag: 'R3', ...over,
  }
}

describe('v0.7.0 RenderScheduler — 3-tier 간격', () => {
  it('Fast 600ms · Medium 다이얼 1,500ms · Slow 약도 3,000ms(v1.0.0) 간격', () => {
    const s = new RenderScheduler()
    expect(s.intervals.fastMs).toBe(600)
    expect(s.intervals.dialMs).toBe(1500)
    expect(s.intervals.sketchMs).toBe(3000)
    expect(s.fastDue(0)).toBe(true)
    s.markFastSent(1000)
    expect(s.fastDue(1599)).toBe(false)
    expect(s.fastDue(1600)).toBe(true)
    s.markDialSent(1000)
    expect(s.dialDue(2499)).toBe(false)
    expect(s.dialDue(2500)).toBe(true)
    expect(s.dialWaitMs(2000)).toBe(500)
    s.markSketchSent(1000)
    expect(s.sketchDue(3999)).toBe(false)
    expect(s.sketchDue(4000)).toBe(true)
    // 화면 재구축 후에는 첫 다이얼·약도를 바로 보낸다
    s.resetImageTimers()
    expect(s.dialDue(6000)).toBe(true)
    expect(s.sketchDue(6000)).toBe(true)
  })

  it('약도 기아 방지 — 최대 대기(6초)를 넘기면 다이얼보다 약도 먼저, 둘 다 준비되면 번갈아 보낸다', () => {
    const s = new RenderScheduler()
    s.noteSketchPending(1000)
    expect(s.sketchStarved(6_999)).toBe(false)
    expect(s.sketchStarved(7_000)).toBe(true)
    expect(s.pickImageFirst({ dial: true, sketch: true }, 7_000)).toBe('sketch')
    // 기아가 아니면 다이얼 우선
    s.markSketchSent(7_000)
    expect(s.pickImageFirst({ dial: true, sketch: true }, 7_500)).toBe('dial')
    // 직전에 다이얼을 보냈으면 약도를 번갈아
    s.markDialSent(7_500)
    expect(s.pickImageFirst({ dial: true, sketch: true }, 8_000)).toBe('sketch')
    expect(s.pickImageFirst({ dial: true, sketch: false }, 8_000)).toBe('dial')
    expect(s.pickImageFirst({ dial: false, sketch: true }, 8_000)).toBe('sketch')
    expect(s.pickImageFirst({ dial: false, sketch: false }, 8_000)).toBeNull()
  })
})

describe('v0.7.0 RenderScheduler — Slow 약도 기준점 정책', () => {
  it('위치 재기준 — v1.3.2 기본 5m(3m 롤백은 명시 시) · 5m 이상이면 다시 잡는다', () => {
    const s = new RenderScheduler()
    const prev = anchor()
    expect(s.needsReanchor(prev, anchor())).toBe(false)
    // 약 2m 이동 — 그대로
    expect(s.needsReanchor(prev, anchor({ lon: prev.lon + 2 / 91064 }))).toBe(false)
    // 약 4m 이동 — 5m 미만이라 그대로(v1.0.0 3m 에서 상향)
    expect(s.needsReanchor(prev, anchor({ lon: prev.lon + 4 / 91064 }))).toBe(false)
    // 약 5.5m 이동 — 다시 기준
    expect(s.needsReanchor(prev, anchor({ lon: prev.lon + 5.5 / 91064 }))).toBe(true)
    // 롤백 경로 — 3m 로 되돌리면 4m 에서 다시 잡는다
    const legacy = new RenderScheduler({ sketchMoveM: 3 })
    expect(legacy.needsReanchor(prev, anchor({ lon: prev.lon + 4 / 91064 }))).toBe(true)
  })

  it('회전 15° 이상 · 방향 기준(north↔heading) 전환 · 경로 버전/다음 회전 변경에서만 다시 잡는다', () => {
    const s = new RenderScheduler()
    const prev = anchor({ headingDeg: 0 })
    expect(s.needsReanchor(prev, anchor({ headingDeg: 5 }))).toBe(false)
    expect(s.needsReanchor(prev, anchor({ headingDeg: 15 }))).toBe(true)
    expect(s.needsReanchor(prev, anchor({ headingDeg: null }))).toBe(true)
    expect(s.needsReanchor(prev, anchor({ routeRevision: 2 }))).toBe(true)
    expect(s.needsReanchor(prev, anchor({ nextStepIndex: 3 }))).toBe(true)
    expect(s.needsReanchor(prev, anchor({ arrived: true }))).toBe(true)
    expect(s.needsReanchor(prev, anchor({ roadTag: 'R4' }))).toBe(true)
    expect(s.needsReanchor(prev, anchor({ spanM: 500 }))).toBe(true)
    expect(s.needsReanchor(prev, anchor({ facilityId: 'osm:n2' }))).toBe(true)
  })

  it('O-1 — 경로 약도 키는 원시 heading 1°·alongM 5m 를 넣지 않는다: 1° 회전·4m 전진으로 키가 바뀌지 않는다', () => {
    const s = new RenderScheduler()
    const base = anchor({ headingDeg: 90 })
    const key0 = s.buildSketchKey(base)
    // 1°·2° 회전 — 같은 15° 구간이라 키 같음
    expect(s.buildSketchKey(anchor({ headingDeg: 91 }))).toBe(key0)
    expect(s.buildSketchKey(anchor({ headingDeg: 93 }))).toBe(key0)
    // 20° 회전 — 키가 달라진다(약도 회전)
    expect(s.buildSketchKey(anchor({ headingDeg: 110 }))).not.toBe(key0)
    // 키 구성 토큰에 alongM(5m) 이 없다
    expect(key0).not.toMatch(/along/)
    expect(key0.split('|')).toHaveLength(10)
    // 같은 기준점에서 alongM 이 1~5m 움직여도 키가 변하지 않는다(같은 anchor 입력 → 같은 키)
    const keyWithAlong = ['route', `${Math.round(base.lat * 1e4)}_${Math.round(base.lon * 1e4)}`, base.facilityId, base.spanM, '6', base.routeRevision, base.nextStepIndex, 0, 0, base.roadTag].join('|')
    expect(key0).toBe(keyWithAlong)
    // 2~5m 마다 달라지던 옛 토큰(round(heading), round(alongM/5))이 키에 없다
    expect(key0).not.toContain('91')
  })

  it('직선 약도 고정 축척 단계 300/500/750/1000m + 경계 15% 히스테리시스', () => {
    const s = new RenderScheduler()
    expect(s.stableSpanForDistance(50, null)).toBe(300)
    expect(s.stableSpanForDistance(100, null)).toBe(300)
    expect(s.stableSpanForDistance(130, null)).toBe(500)
    expect(s.stableSpanForDistance(160, null)).toBe(750)
    expect(s.stableSpanForDistance(220, null)).toBe(1000)
    expect(s.stableSpanForDistance(80, 300)).toBe(300) // raw 320 — 300±15%(255~345) 안 → 유지
    expect(s.stableSpanForDistance(85, 300)).toBe(300) // raw 340 — 경계 안
    expect(s.stableSpanForDistance(104, 300)).toBe(500) // raw 416 → 500 단계
    expect(s.stableSpanForDistance(180, 750)).toBe(750) // raw 720 — 750±15%(637.5~862.5) 안 → 유지
    // 경로 약도 표시 폭 15% 히스테리시스
    expect(s.spanWithHysteresis(660, 750)).toBe(750)
    expect(s.spanWithHysteresis(900, 750)).toBe(900)
  })
})

describe('v0.7.0 RenderScheduler — 도로 데이터 roadDataKey(커버리지)', () => {
  it('roadDataKey 에는 heading 이 없고, 커버리지 안 이동은 재사용·밖은 새 요청', () => {
    const s = new RenderScheduler()
    const k = s.roadDataKey(35.1152, 129.0422, 300, 'data-2026.12.27.4')
    expect(k.startsWith('data-2026.12.27.4:')).toBe(true)
    const cov = { lat: 35.1152, lon: 129.0422, spanM: 300, fetchSpanM: s.roadFetchSpan(300), key: k, linesTag: 'R3' }
    // fetchSpan 450 → 재사용 반경 (450−300)/2 = 75m
    expect(cov.fetchSpanM).toBe(450)
    expect(s.roadCovers(cov, 35.1152, 129.0422 + 30 / 91064, 300, 'data-2026.12.27.4')).toBe(true)
    expect(s.roadCovers(cov, 35.1152, 129.0422 + 76 / 91064, 300, 'data-2026.12.27.4')).toBe(false)
    // 축척이 다르면 다시 요청
    expect(s.roadCovers(cov, 35.1152, 129.0422, 500, 'data-2026.12.27.4')).toBe(false)
    // 다른 데이터 태그는 재사용하지 않는다
    expect(s.roadCovers(cov, 35.1152, 129.0422, 300, 'data-2026.12.27.5')).toBe(false)
    expect(s.roadCovers(null, 35.1152, 129.0422, 300, 'data-2026.12.27.4')).toBe(false)
  })
})
