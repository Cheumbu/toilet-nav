/**
 * v1.3.1 Beta — 상단 이탈 배너 가림 버그 수정 + 배너 폰트 안 B(굵게).
 *
 *  · renderE: 배너가 있으면 경로 리본·회전 링·축척바·라벨·나침반·self·[WC] 핀이 상단(y < BANNER_H)을
 *    지나가더라도 y=0..BANNER_H-1 영역은 drawBannerBand 단독 출력과 픽셀 단위로 정확히 일치한다
 *    (배너 최상단 고정 — 리본 그리기 뒤 마지막에 drawBannerBand 재호출).
 *  · renderE: 배너 활성 시 self 표식은 BANNER_MARKER_MIN_CY 아래로 내려 그린다(sketch.ts 와 동일 규칙).
 *  · BANNER_FONT: 5개 국어 주요 문구 폭이 280px 이하 · 모든 글자 글리프 존재 · 행 폭 = advance · 굵게 보강.
 *  · scripts/gen_banner_font.py: THRESHOLD = 110 · 가로 1px 보강(fake-bold) · 생성 파일 헤더와 일치.
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { BANNER_FONT, BANNER_FONT_HEIGHT } from '../src/glasses/banner-font.generated.ts'
import { renderE, renderFlowDepthFrame } from '../src/glasses/flow-depth.ts'
import { FD_H, FD_W } from '../src/glasses/flow-depth-tilt.ts'
import {
  BANNER_H,
  BANNER_MARKER_MIN_CY,
  BANNER_PAD_X,
  bannerTextWidthPx,
  drawBannerBand,
} from '../src/glasses/sketch.ts'
import type { SketchModel } from '../src/core/roads.ts'

const root = fileURLToPath(new URL('..', import.meta.url))
const readSrc = (rel: string): string => readFileSync(`${root}/src/${rel}`, 'utf-8')

const W = FD_W
const H = FD_H
if (W !== 288 || H !== 144) throw new Error(`unexpected frame size ${W}×${H}`)

const rect = (x0: number, x1: number, y0: number, y1: number): [number, number][] => [
  [x0, y0],
  [x1, y0],
  [x1, y1],
  [x0, y1],
]

/** 배너 띠(y=0..BANNER_H-1)만 단독으로 그린 기준 버퍼 */
function bandOnly(text: string): Uint8Array {
  const buf = new Uint8Array(W * H)
  drawBannerBand(buf, W, H, text)
  return buf
}

/**
 * 배너 띠를 실제로 가로지르는 요소를 전부 넣은 적대적 모델:
 * 도로(세로 도로가 y=0..23 통과) · 리본(ahead 가 y=-10 까지 올라감) · 회전 표시(nextTurn y=16) ·
 * 목표 [144,2] · self [144,6] · 복귀 점선 returnPoint [144,2] · 건물·골목이 상단 통과 · 라벨 y=8.
 */
function hostileModel(banner: string, over: Partial<SketchModel> = {}): SketchModel {
  const base: SketchModel = {
    mode: 'roads',
    width: W,
    height: H,
    spanM: 150,
    mPerPx: 150 / W,
    lines: [
      { classCode: 5, px: [[0, 100], [288, 100]] },
      { classCode: 4, px: [[60, 0], [60, 132]] },
      { classCode: 5, px: [[232, 20], [232, 120]] },
    ],
    target: [144, 2],
    self: [144, 6],
    headingDeg: 0,
    northDeg: 0,
    banner,
    route: {
      passed: [[144, 120], [144, 100]],
      ahead: [[144, 100], [144, 60], [144, 30], [144, -10]],
      nextTurn: [144, 16],
    },
    returnPoint: [144, 2],
    detail: {
      buildings: [rect(80, 220, 0, 40), rect(180, 200, 56, 82)],
      parks: [],
      water: [],
      minor: [
        { kind: 'minor', px: [[20, 20], [260, 10]] },
        { kind: 'service', px: [[110, 0], [110, 50]] },
      ],
      label: { text: '남성초', x: 144, y: 8, kind: 'road' },
      stats: {
        buildingCount: 2, buildingVertices: 8, parkCount: 0, waterCount: 0, minorLines: 2, minorVertices: 4,
        buildingsClampedByCount: false, buildingsClampedByVertices: false, minorClamped: false,
      },
    },
  }
  return { ...base, ...over }
}

const BANNER_TEXTS_5LANG = [
  '경로 이탈 40m · 복귀 방향으로 ↘',
  'Off route 40m · Head back ↙',
  '経路逸脱 40m · 戻る方向へ →',
  '偏离路线 40m · 返回方向 ←',
  '偏離路線 40m · 返回方向 ↖',
]

const KEY_PHRASES_5LANG = [
  '경로 이탈 40m · 복귀 방향으로 ↘',
  '경로 이탈 40m · 메뉴에서 재탐색',
  '자동 재탐색 3회 완료 · 메뉴에서 재탐색',
  'Off route 40m · Head back ↙',
  'Off route 40m · Reroute in menu',
  'Auto reroute 3/3 · Reroute in menu',
  '経路逸脱 40m · 戻る方向へ →',
  '経路逸脱 40m · メニューで再検索',
  '自動再検索 3回 · メニューで再検索',
  '偏离路线 40m · 返回方向 ←',
  '偏离路线 40m · 在菜单中重新规划',
  '自动重新规划 3次 · 在菜单中重新规划',
  '偏離路線 40m · 返回方向 ↖',
  '偏離路線 40m · 在選單中重新規劃',
  '自動重新規劃 3次 · 在選單中重新規劃',
]

describe('v1.3.1 renderE — 배너 최상단 고정 (y=0..BANNER_H-1 순수 배너 출력과 픽셀 일치)', () => {
  it('5개 국어 배너 × 적대적 모델: 상단 띠가 drawBannerBand 단독 출력과 픽셀 단위로 똑같다', () => {
    expect(BANNER_H).toBe(24)
    for (const text of BANNER_TEXTS_5LANG) {
      const px = renderE(hostileModel(text))
      const ref = bandOnly(text)
      let diffs = 0
      for (let y = 0; y < BANNER_H; y++) {
        for (let x = 0; x < W; x++) {
          const k = y * W + x
          if (px[k] !== ref[k]) diffs++
        }
      }
      expect(diffs, `${text}: banner band differs from drawBannerBand`).toBe(0)
      // 띠 안에는 밝은 배경 15 / 검정 글자 0 만 있다
      for (let y = 0; y < BANNER_H; y++) {
        for (let x = 0; x < W; x++) {
          const v = px[y * W + x]
          expect(v === 15 || v === 0, `${text} (${x},${y})=${v}`).toBe(true)
        }
      }
    }
  })

  it('리본·회전 표시·[WC] 핀·self 가 상단을 지나도 띠는 온전하고, 띠 바로 아래(y≥24)에는 지도가 그대로 그려진다', () => {
    const text = '경로 이탈 40m · 메뉴에서 재탐색'
    const model = hostileModel(text)
    const px = renderE(model)
    const ref = bandOnly(text)
    for (let k = 0; k < BANNER_H * W; k++) expect(px[k]).toBe(ref[k])
    // 배너 아래 구간에는 세로 리본이 계속 이어진다(밝기 15 중심선 또는 10 외곽)
    const below = px[40 * W + 144]
    expect(below === 15 || below === 10).toBe(true)
    // 배너 띠 안의 실제 글자 픽셀이 그려졌다(전부 15 가 아니다)
    let dark = 0
    for (let k = 0; k < BANNER_H * W; k++) if (px[k] === 0) dark++
    expect(dark).toBeGreaterThan(200)
  })

  it('renderFlowDepthFrame(WALK) — 배너가 있으면 평면 E 로 렌더되고, 팩된 프레임도 상단 띠가 정확히 일치한다', () => {
    const text = '경로 이탈 40m · 복귀 방향으로 ↘'
    const f = renderFlowDepthFrame(hostileModel(text), 'WALK', {})
    expect(f.kind).toBe('E')
    expect(f.fallback).toBe(false)
    expect(f.packed.length).toBe(20736)
    const ref = bandOnly(text)
    for (let k = 0; k < BANNER_H * W; k++) expect(f.px[k]).toBe(ref[k])
  })

  it('배너가 없으면 drawBannerBand 를 다시 그리지 않아 상단이 원래 렌더 그대로다(회귀 없음)', () => {
    const noBanner = hostileModel('', { banner: null, returnPoint: null })
    const px = renderE(noBanner)
    // 배너 띠가 없으므로 상단 y=0 행에 세로 도로(밝기 15/9 등)나 건물선이 보인다 — 전부 15 로 덮이지 않는다
    let not15 = 0
    for (let x = 0; x < W; x++) if (px[x] !== 15) not15++
    expect(not15).toBeGreaterThan(0)
  })
})

describe('v1.3.1 renderE — 배너 활성 시 self 표식 하향(BANNER_MARKER_MIN_CY)', () => {
  it('self 가 배너 안(y=6)에 있어도 BANNER_MARKER_MIN_CY 위치로 내려 그린 결과와 전체 픽셀이 같다', () => {
    const text = 'Off route 40m · Reroute in menu'
    // nextTurn·라벨·복귀 점선은 self 원좌표를 기준으로 계산되므로 이 비교에서는 제외한다
    const mk = (selfY: number): SketchModel =>
      hostileModel(text, {
        self: [144, selfY],
        returnPoint: null,
        route: { passed: [], ahead: [[144, 100], [144, 60], [144, 30]], nextTurn: null },
        detail: null,
      })
    const low = renderE(mk(6))
    const clamped = renderE(mk(BANNER_MARKER_MIN_CY))
    let diffs = 0
    for (let k = 0; k < W * H; k++) if (low[k] !== clamped[k]) diffs++
    expect(diffs).toBe(0)
    // 배너 띠는 여전히 순수 배너 출력과 같다
    const ref = bandOnly(text)
    for (let k = 0; k < BANNER_H * W; k++) expect(low[k]).toBe(ref[k])
  })

  it('배너가 없을 때는 self 를 내리지 않는다 — self [144,6] 마커가 상단에 실제로 그려진다', () => {
    const mk = (selfY: number): SketchModel => ({
      mode: 'roads', width: W, height: H, spanM: 150, mPerPx: 150 / W,
      lines: [], target: null, self: [144, selfY], headingDeg: 0, northDeg: 0,
      banner: null, detail: null,
    })
    const at6 = renderE(mk(6))
    const atMin = renderE(mk(BANNER_MARKER_MIN_CY))
    let diffs = 0
    for (let k = 0; k < W * H; k++) if (at6[k] !== atMin[k]) diffs++
    expect(diffs).toBeGreaterThan(0)
    // self [144,6] 화살촉이 상단 띠 자리(밝기 15)에 보인다
    let brightTop = 0
    for (let y = 0; y < BANNER_H; y++) for (let x = 130; x < 158; x++) if (at6[y * W + x] === 15) brightTop++
    expect(brightTop).toBeGreaterThan(20)
  })
})

describe('v1.3.1 배너 폰트 — 굵게 재생성 · 주요 5개 국어 문구 폭 ≤ 280px', () => {
  it('주요 5개 국어 문구가 모두 글리프를 갖고 폭 ≤ 280px (좌우 여백 4px 포함 288px 안)', () => {
    expect(BANNER_H * 1).toBe(24)
    expect(288 - BANNER_PAD_X * 2).toBe(282)
    for (const s of KEY_PHRASES_5LANG) {
      for (const ch of s) expect(BANNER_FONT[ch], `${ch} in ${s}`).toBeTruthy()
      const w = bannerTextWidthPx(s)
      expect(w, `${w}px ${s}`).toBeLessThanOrEqual(280)
    }
  })

  it('모든 글리프: 행 수 = BANNER_FONT_HEIGHT(20) · 행 폭 = advance w · 공백이 아닌 글자는 픽셀이 있다', () => {
    expect(BANNER_FONT_HEIGHT).toBe(20)
    const keys = Object.keys(BANNER_FONT)
    expect(keys.length).toBeGreaterThanOrEqual(165)
    for (const ch of keys) {
      const g = BANNER_FONT[ch]
      expect(g.rows.length, ch).toBe(BANNER_FONT_HEIGHT)
      for (const row of g.rows) expect(row.length, ch).toBe(g.w)
      if (ch !== ' ') expect(g.rows.some((r) => r.includes('1')), ch).toBe(true)
    }
  })

  it('굵게 보강됨 — 임계값 110 · 가로 1px 보강(fake-bold)이 스크립트와 생성 파일에 반영, 픽셀 밀도 증가', () => {
    const py = readFileSync(`${root}/../scripts/gen_banner_font.py`, 'utf-8')
    expect(py).toMatch(/^THRESHOLD = 110$/m)
    expect(py).toContain('r2[x + 1] = "1"')
    expect(py).toMatch(/^FONT_SIZE = 16$/m)
    const gen = readSrc('glasses/banner-font.generated.ts')
    expect(gen).toContain('threshold 110')
    expect(gen).toContain('fake-bold')
    expect(gen).not.toContain('threshold 130')
    // v1.3.0(threshold 130 · 보강 없음) 픽셀 수 6,934 → v1.3.1 10,690 (약 +54%)
    let ones = 0
    for (const ch of Object.keys(BANNER_FONT)) {
      for (const row of BANNER_FONT[ch].rows) for (const c of row) if (c === '1') ones++
    }
    expect(ones).toBeGreaterThan(9000)
    expect(ones).toBeLessThan(13000)
  })
})
