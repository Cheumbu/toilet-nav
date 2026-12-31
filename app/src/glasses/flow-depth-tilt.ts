/**
 * v1.2.0 G2 FlowDepth Adaptive — 완만 원근 투영(k=0.40) 프리미티브 (288×144 4-bit 버퍼 전용).
 *  · 최종 2×2 시안(`final25d.ts` · `strong25d.ts`)의 TiltCanvas·그리기 도우미를 앱 모듈로 옮긴 것.
 *  · 실제 앱 약도(`sketch.ts`)와 같은 화면 좌표계(px 0..287 × 0..143, 픽셀 값 0..15 정수)를 쓴다.
 *  · 화면·모델 크기가 288×144 가 아니면 호출부(`flow-depth.ts`)가 원출력 렌더러로 폴백한다.
 */
import {
  DETAIL_MINOR_WIDTH_M,
  ROAD_CASING_INSET_PX,
  ROAD_INNER_MIN_PX,
  clipSegment,
  roadWidthPx,
  selfMarkerPixels,
} from './sketch.ts'

export const FD_W = 288
export const FD_H = 144

export type Pt = [number, number]

export function clamp(v: number, a: number, b: number): number {
  return v < a ? a : v > b ? b : v
}

export function pointInRing(ring: Pt[], x: number, y: number): boolean {
  let inside = false
  const n = ring.length
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = ring[i][0]
    const yi = ring[i][1]
    const xj = ring[j][0]
    const yj = ring[j][1]
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside
  }
  return inside
}

export function ringBBox(ring: Pt[]): [number, number, number, number] {
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const p of ring) {
    if (p[0] < minX) minX = p[0]
    if (p[0] > maxX) maxX = p[0]
    if (p[1] < minY) minY = p[1]
    if (p[1] > maxY) maxY = p[1]
  }
  return [minX, minY, maxX, maxY]
}

export function ringArea(ring: Pt[]): number {
  let s = 0
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]
    const b = ring[(i + 1) % ring.length]
    s += a[0] * b[1] - b[0] * a[1]
  }
  return Math.abs(s) / 2
}

export function densify(pts: Pt[], step: number): Pt[] {
  if (pts.length < 2) return pts.slice()
  const out: Pt[] = []
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i]
    const b = pts[i + 1]
    const len = Math.hypot(b[0] - a[0], b[1] - a[1])
    const n = Math.max(1, Math.ceil(len / step))
    for (let j = 0; j < n; j++) out.push([a[0] + ((b[0] - a[0]) * j) / n, a[1] + ((b[1] - a[1]) * j) / n])
  }
  out.push(pts[pts.length - 1])
  return out
}

/** 정사각 브러시 두께 선분 (sketch.ts drawLine 과 같은 방식 · guard=0 이면 건너뜀 · overwrite=덮어쓰기) */
export function drawThick(
  px: Uint8Array,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  v: number,
  thick: number,
  overwrite: boolean,
  guard: Uint8Array | null,
): void {
  let ax = Math.round(x0)
  let ay = Math.round(y0)
  const bx = Math.round(x1)
  const by = Math.round(y1)
  const dx = Math.abs(bx - ax)
  const dy = -Math.abs(by - ay)
  const sx = ax < bx ? 1 : -1
  const sy = ay < by ? 1 : -1
  let err = dx + dy
  let guardN = 0
  const a0 = -Math.floor((thick - 1) / 2)
  for (;;) {
    for (let tx = a0; tx < a0 + thick; tx++) {
      for (let ty = a0; ty < a0 + thick; ty++) {
        const xi = ax + tx
        const yi = ay + ty
        if (xi < 0 || yi < 0 || xi >= FD_W || yi >= FD_H) continue
        const k = yi * FD_W + xi
        if (guard && !guard[k]) continue
        if (overwrite) px[k] = v
        else if (v > px[k]) px[k] = v
      }
    }
    if ((ax === bx && ay === by) || guardN++ > 3000) break
    const e2 = 2 * err
    if (e2 >= dy) {
      err += dy
      ax += sx
    }
    if (e2 <= dx) {
      err += dx
      ay += sy
    }
  }
}

/** 스캔라인 폴리곤 채움(픽셀 중심 판정 · overwrite 선택) */
export function fillRing(px: Uint8Array, ring: Pt[], v: number, overwrite: boolean, guard: Uint8Array | null): void {
  const n = ring.length
  if (n < 3) return
  const [minX0, minY0, maxX0, maxY0] = ringBBox(ring)
  const y0 = Math.max(0, Math.floor(minY0))
  const y1 = Math.min(FD_H - 1, Math.ceil(maxY0))
  const x0c = Math.max(0, Math.floor(minX0))
  const x1c = Math.min(FD_W - 1, Math.ceil(maxX0))
  for (let y = y0; y <= y1; y++) {
    const yc = y + 0.5
    const xs: number[] = []
    for (let i = 0; i < n; i++) {
      const a = ring[i]
      const b = ring[(i + 1) % n]
      if ((a[1] <= yc && b[1] > yc) || (b[1] <= yc && a[1] > yc)) {
        xs.push(a[0] + ((yc - a[1]) / (b[1] - a[1])) * (b[0] - a[0]))
      }
    }
    xs.sort((p, q) => p - q)
    for (let i = 0; i + 1 < xs.length; i += 2) {
      const xa = Math.max(x0c, Math.ceil(xs[i] - 0.5))
      const xb = Math.min(x1c, Math.floor(xs[i + 1] - 0.5))
      for (let x = xa; x <= xb; x++) {
        const k = y * FD_W + x
        if (guard && !guard[k]) continue
        if (overwrite) px[k] = v
        else if (v > px[k]) px[k] = v
      }
    }
  }
}

/** 로컬 self 마커(1px 검정 헤일로 + 밝기 15) — sketch.ts drawPixelsWithHalo 와 동일 */
export function drawSelfMarker(px: Uint8Array, cx: number, cy: number): void {
  const pixels = selfMarkerPixels(cx, cy, true, 15)
  const set = new Set<number>()
  for (const [x, y] of pixels) {
    const xi = Math.round(x)
    const yi = Math.round(y)
    if (xi >= 0 && yi >= 0 && xi < FD_W && yi < FD_H) set.add(yi * FD_W + xi)
  }
  for (const k of set) {
    const x = k % FD_W
    const y = (k - x) / FD_W
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx
        const ny = y + dy
        if (nx < 0 || ny < 0 || nx >= FD_W || ny >= FD_H) continue
        const nk = ny * FD_W + nx
        if (!set.has(nk)) px[nk] = 0
      }
    }
  }
  for (const [x, y, v] of pixels) {
    const xi = Math.round(x)
    const yi = Math.round(y)
    if (xi >= 0 && yi >= 0 && xi < FD_W && yi < FD_H) px[yi * FD_W + xi] = v
  }
}

/** 다음 회전 지점 링 — 검정 원 + 밝기 15 고리 */
export function drawTurnRing(px: Uint8Array, x: number, y: number): void {
  for (let dy = -5; dy <= 5; dy++) {
    for (let dx = -5; dx <= 5; dx++) {
      if (Math.hypot(dx, dy) > 4.6) continue
      const xi = Math.round(x + dx)
      const yi = Math.round(y + dy)
      if (xi >= 0 && yi >= 0 && xi < FD_W && yi < FD_H) px[yi * FD_W + xi] = 0
    }
  }
  const steps = 32
  for (let i = 0; i < steps; i++) {
    const a = (i / steps) * Math.PI * 2
    const xi = Math.round(x + Math.cos(a) * 3)
    const yi = Math.round(y + Math.sin(a) * 3)
    if (xi >= 0 && yi >= 0 && xi < FD_W && yi < FD_H) px[yi * FD_W + xi] = 15
  }
}

// ============================================================================ 원근 기울임 (F2 k=0.40)
export interface TiltParams {
  /** 지면 최하단으로 매핑할 지도 행(px) — 이 아래(뒤)는 잘라낸다 */
  yBot: number
  /** 지도 상단(먼 곳)이 놓이는 화면 y */
  ty: number
  /** 원근 강도 k — 위로 갈수록 가로 배율 1/(1+k), 세로는 t/(1+k(1−t)) 로 압축 */
  k: number
  /** 화면 맨 아래(y=H)에서의 가로 배율 */
  s0: number
}

/**
 * 사다리꼴 호모그래피: 지도 (x, y) → 화면.
 *   v = y / yBot,  D(v) = 1 + k(1 − v),  f = v / D
 *   sy = ty + (H − ty)·f,   sx = 144 + (x − 144)·s0 / D
 * 소실점은 (144, ty − (H−ty)/k) — 화면 위 외부.
 */
export class TiltCanvas {
  p: TiltParams
  mx: Float32Array
  my: Float32Array
  valid: Uint8Array

  constructor(p: TiltParams) {
    this.p = p
    this.mx = new Float32Array(FD_W * FD_H)
    this.my = new Float32Array(FD_W * FD_H)
    this.valid = new Uint8Array(FD_W * FD_H)
    const cx = FD_W / 2
    for (let sy = p.ty; sy < FD_H; sy++) {
      const f = (sy - p.ty) / (FD_H - p.ty)
      const v = (f * (1 + p.k)) / (1 + f * p.k)
      if (v > 1.000001) continue
      const D = 1 + p.k * (1 - v)
      const s = p.s0 / D
      const my = v * p.yBot
      for (let sx = 0; sx < FD_W; sx++) {
        const mx = cx + (sx - cx) / s
        if (mx < 0 || mx > FD_W) continue
        const k = sy * FD_W + sx
        this.mx[k] = mx
        this.my[k] = my
        this.valid[k] = 1
      }
    }
  }

  project(x: number, y: number): [number, number] {
    const p = this.p
    const v = y / p.yBot
    const D = 1 + p.k * (1 - v)
    const f = v / D
    return [FD_W / 2 + ((x - FD_W / 2) * p.s0) / D, p.ty + (FD_H - p.ty) * f]
  }

  scaleAtY(y: number): number {
    const p = this.p
    const v = y / p.yBot
    return p.s0 / (1 + p.k * (1 - v))
  }

  /** 지면 위 폴리곤(지도 좌표) 채움 — 화면 픽셀의 역투영 좌표로 판정 */
  fillMapRing(px: Uint8Array, ring: Pt[], v: number): void {
    let minX = Infinity
    let minY = Infinity
    let maxX = -Infinity
    let maxY = -Infinity
    for (const [x, y] of ring) {
      const pr = this.project(x, y)
      if (pr[0] < minX) minX = pr[0]
      if (pr[0] > maxX) maxX = pr[0]
      if (pr[1] < minY) minY = pr[1]
      if (pr[1] > maxY) maxY = pr[1]
    }
    const x0 = Math.max(0, Math.floor(minX))
    const x1 = Math.min(FD_W - 1, Math.ceil(maxX))
    const y0 = Math.max(this.p.ty, Math.floor(minY))
    const y1 = Math.min(FD_H - 1, Math.ceil(maxY))
    if (x1 < x0 || y1 < y0) return
    for (let sy = y0; sy <= y1; sy++) {
      for (let sx = x0; sx <= x1; sx++) {
        const k = sy * FD_W + sx
        if (!this.valid[k]) continue
        if (pointInRing(ring, this.mx[k], this.my[k])) px[k] = v
      }
    }
  }

  strokeMapRing(px: Uint8Array, ring: Pt[], v: number, thick: number): void {
    const pts: Pt[] = ring.map(([x, y]) => this.project(x, y))
    for (let i = 0; i < ring.length; i++) {
      const a = pts[i]
      const b = pts[(i + 1) % pts.length]
      drawThick(px, a[0], a[1], b[0], b[1], v, thick, false, this.valid)
    }
  }
}

interface MinorLike {
  kind: string
  px: Array<[number, number]>
}

/**
 * 지도 좌표 폴리라인을 틸트 캔버스의 유효 지도 사각형(y ≤ yBot)으로 먼저 자른 뒤 촘촘히 나눈다.
 *  · 화면 밖으로 수백 px 떨어진 끝점을 그대로 투영하면 소실점 근처(D→0)나 먼 거리에서 화면 좌표가 수만 px 로 폭주해
 *    브레젠험 루프가 느려진다 — 지도 공간에서 먼저 클램프해 필요한 구간만 그린다.
 */
const MAP_CLIP_X0 = -80
const MAP_CLIP_Y0 = -8
const MAP_CLIP_BOTTOM_MARGIN = 12

function clippedMapSegments(pts: Pt[], step: number, yBot: number): Array<[Pt, Pt]> {
  const out: Array<[Pt, Pt]> = []
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i]
    const b = pts[i + 1]
    if (!Number.isFinite(a[0]) || !Number.isFinite(a[1]) || !Number.isFinite(b[0]) || !Number.isFinite(b[1])) continue
    const c = clipSegment(a[0], a[1], b[0], b[1], MAP_CLIP_X0, MAP_CLIP_Y0, FD_W + 80, yBot + MAP_CLIP_BOTTOM_MARGIN)
    if (!c) continue
    if (![c.x0, c.y0, c.x1, c.y1].every((v) => Number.isFinite(v))) continue
    const sub = densify([[c.x0, c.y0], [c.x1, c.y1]], step)
    for (let j = 0; j < sub.length - 1; j++) out.push([sub[j], sub[j + 1]])
  }
  return out
}

export function drawMinorTilt(px: Uint8Array, ch: TiltCanvas, model: { spanM: number; detail?: { minor: MinorLike[] } | null }): void {
  const d = model.detail
  if (!d) return
  const mPerPx = model.spanM / FD_W
  for (const ln of d.minor) {
    const meters = DETAIL_MINOR_WIDTH_M[ln.kind] ?? 3
    const v = ln.kind === 'minor' || ln.kind === 'service' || ln.kind === 'pedestrian' ? 5 : 6
    const segs = clippedMapSegments(ln.px as Pt[], 5, ch.p.yBot)
    for (const [a, b] of segs) {
      const pa = ch.project(a[0], a[1])
      const pb = ch.project(b[0], b[1])
      const s = ch.scaleAtY((a[1] + b[1]) / 2)
      const thick = Math.max(2, Math.min(6, Math.round((meters / mPerPx) * s)))
      drawThick(px, pa[0], pa[1], pb[0], pb[1], v, thick, false, ch.valid)
    }
  }
}

export function drawRoadsTilt(
  px: Uint8Array,
  ch: TiltCanvas,
  model: { spanM: number; lines: Array<{ classCode: number; px: Array<[number, number]> }> },
): void {
  const mPerPx = model.spanM / FD_W
  const items = model.lines
    .map((ln) => ({
      ln,
      pxW: roadWidthPx(ln.classCode, mPerPx),
      major: ln.classCode <= 3,
      general: ln.classCode === 4 || ln.classCode === 5,
    }))
    .sort((a, b) => a.pxW - b.pxW)
  // Pass 1 — 연석(바깥 경계)
  for (const it of items) {
    const casingV = it.major ? 8 : it.general ? 6 : 5
    for (const [a, b] of clippedMapSegments(it.ln.px as Pt[], 5, ch.p.yBot)) {
      const pa = ch.project(a[0], a[1])
      const pb = ch.project(b[0], b[1])
      const s = ch.scaleAtY((a[1] + b[1]) / 2)
      const thick = Math.max(1, Math.round(it.pxW * s))
      drawThick(px, pa[0], pa[1], pb[0], pb[1], casingV, thick, false, ch.valid)
    }
  }
  // Pass 2 — 안쪽 노면 파내기(덮어쓰기)
  for (const it of items) {
    const innerW = it.pxW - ROAD_CASING_INSET_PX
    if (innerW < ROAD_INNER_MIN_PX) continue
    const surfaceV = it.major ? 2 : 1
    for (const [a, b] of clippedMapSegments(it.ln.px as Pt[], 5, ch.p.yBot)) {
      const pa = ch.project(a[0], a[1])
      const pb = ch.project(b[0], b[1])
      const s = ch.scaleAtY((a[1] + b[1]) / 2)
      const thick = Math.max(1, Math.round(innerW * s))
      drawThick(px, pa[0], pa[1], pb[0], pb[1], surfaceV, thick, true, ch.valid)
    }
  }
  // 중앙 점선(실제 폭이 넓은 큰길만) — 4px 선 / 8px 공백(화면 px)
  for (const it of items) {
    if (!(it.major && it.pxW >= 10)) continue
    const sub = densify(it.ln.px as Pt[], 4)
    let phase = 0
    for (let i = 0; i < sub.length - 1; i++) {
      const c = clipSegment(sub[i][0], sub[i][1], sub[i + 1][0], sub[i + 1][1], MAP_CLIP_X0, MAP_CLIP_Y0, FD_W + 80, ch.p.yBot + MAP_CLIP_BOTTOM_MARGIN)
      if (!c) continue
      const pa = ch.project(c.x0, c.y0)
      const pb = ch.project(c.x1, c.y1)
      const len = Math.hypot(pb[0] - pa[0], pb[1] - pa[1])
      if (!Number.isFinite(len) || len < 1e-6 || len > 4000) continue
      let d = 0
      // 부동소수 경계에서 step 이 ULP 보다 작아 d 가 진행하지 않는 무한 루프 방지(최소 증분·반복 상한)
      for (let guard = 0; d < len - 1e-9 && guard < 10000; guard++) {
        const ph = (phase + d) % 12
        if (ph < 4) {
          const step = Math.min(4 - ph, len - d)
          const ax = pa[0] + ((pb[0] - pa[0]) * d) / len
          const ay = pa[1] + ((pb[1] - pa[1]) * d) / len
          const bx = pa[0] + ((pb[0] - pa[0]) * (d + step)) / len
          const by = pa[1] + ((pb[1] - pa[1]) * (d + step)) / len
          drawThick(px, ax, ay, bx, by, 5, 1, false, ch.valid)
          d += Math.max(step, 1e-6)
        } else {
          d += Math.max(Math.min(12 - ph, len - d), 1e-6)
        }
      }
      phase = (phase + len) % 12
    }
  }
}

/** 지나온 경로(밝기 7 · 2px) */
export function drawPassedTilt(px: Uint8Array, ch: TiltCanvas, passed: Pt[]): void {
  if (passed.length < 2) return
  for (const [a, b] of clippedMapSegments(passed, 1.2, ch.p.yBot)) {
    const pa = ch.project(a[0], a[1])
    const pb = ch.project(b[0], b[1])
    drawThick(px, pa[0], pa[1], pb[0], pb[1], 7, 2, false, ch.valid)
  }
}

// ============================================================================ 선택 솔리드 블록 후보
export interface BlockPick {
  index: number
  h: number
  score: number
  distTurn: number
  distTarget: number
  areaPx2: number
  centroidPx: [number, number]
}

/** 코너·목적지 주변 주요 건물 점수(면적 보조) — 최대 maxN 후보. 높이는 이 함수가 정하지 않는다 */
export function pickCornerBlocks(model: { detail?: { buildings: Array<Array<[number, number]>> } | null; route?: { nextTurn: [number, number] | null } | null; target: [number, number] | null; self: [number, number] | null }, maxN: number): BlockPick[] {
  const d = model.detail
  if (!d || maxN <= 0) return []
  const turn = model.route?.nextTurn ?? null
  const tgt = model.target
  const self = model.self
  const R1 = 54
  const R2 = 46
  const cand: BlockPick[] = []
  for (let i = 0; i < d.buildings.length; i++) {
    const ring = d.buildings[i] as Pt[]
    const area = ringArea(ring)
    if (area < 70) continue
    const [minX, minY, maxX, maxY] = ringBBox(ring)
    if (maxX < 2 || minX > FD_W - 2 || maxY < 16 || minY > 132) continue
    if (self && minY > self[1] - 2) continue // self 보다 뒤(아래)는 제외
    const cx = (minX + maxX) / 2
    const cy = (minY + maxY) / 2
    const dT = turn ? Math.hypot(cx - turn[0], cy - turn[1]) : Infinity
    const dG = tgt ? Math.hypot(cx - tgt[0], cy - tgt[1]) : Infinity
    const T1 = dT <= R1 ? 1 - dT / R1 : 0
    const T2 = dG <= R2 ? 1 - dG / R2 : 0
    const T = Math.max(T1, T2)
    if (T <= 0.12) continue
    cand.push({
      index: i,
      h: 0,
      score: T,
      distTurn: Math.round(dT * 10) / 10,
      distTarget: Math.round(dG * 10) / 10,
      areaPx2: Math.round(area),
      centroidPx: [Math.round(cx * 10) / 10, Math.round(cy * 10) / 10],
    })
  }
  const maxA = cand.reduce((m, b) => Math.max(m, b.areaPx2), 1)
  for (const b of cand) b.score = 0.72 * b.score + 0.28 * (b.areaPx2 / maxA)
  cand.sort((a, b) => b.score - a.score)
  return cand.slice(0, maxN)
}

/** 지붕 외곽선 — 윗변(topV)·옆/아래변(sideV) 구분 */
export function strokeRoofEdge(px: Uint8Array, roof: Pt[], sideV: number, topV: number): void {
  let minY = Infinity
  for (const p of roof) if (p[1] < minY) minY = p[1]
  for (let i = 0; i < roof.length; i++) {
    const a = roof[i]
    const b = roof[(i + 1) % roof.length]
    const midY = (a[1] + b[1]) / 2
    const v = midY <= minY + 2.0 ? topV : sideV
    drawThick(px, a[0], a[1], b[0], b[1], v, 1, true, null)
  }
}
