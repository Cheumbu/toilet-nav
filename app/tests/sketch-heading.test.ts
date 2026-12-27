import { describe, expect, it } from 'vitest'
import { buildSketchModel, sketchSpanForDistance, type RoadLine } from '../src/core/roads.ts'
import { clampToView, clipSegment, packGray4, renderSketchGray4, SKETCH_LEVELS } from '../src/glasses/sketch.ts'

const W = 288
const H = 144
const CX = W / 2
const CY = H / 2
const CENTER = { lat: 35.1152, lon: 129.0422 }
const px = (img: Uint8Array, x: number, y: number) => img[Math.round(y) * W + Math.round(x)]

function lineEast(center: { lat: number; lon: number }, meters: number): { lat: number; lon: number } {
  const dLon = meters / (Math.cos((center.lat * Math.PI) / 180) * 111320)
  return { lat: center.lat, lon: center.lon + dLon }
}

describe('약도 모델 — heading-up 회전 · 축척 · northDeg', () => {
  it('heading 90°(동쪽을 봄)이면 동쪽 시설(100m)이 화면 위(중심 바로 위)에 온다', () => {
    const target = { lat: 35.1152, lon: 129.0422 + 100 / (Math.cos((35.1152 * Math.PI) / 180) * 111320) }
    const m = buildSketchModel({ center: CENTER, self: CENTER, target, lines: null, spanM: 300, headingDeg: 90 })
    expect(m.headingDeg).toBe(90)
    expect(m.northDeg).toBe(270) // 북쪽은 화면 왼쪽
    const [tx, ty] = m.target!
    expect(tx).toBeCloseTo(CX, 0)
    expect(ty).toBeLessThan(CY - 80) // 100m / (300/288 m/px) = 96px 위
    expect(ty).toBeCloseTo(CY - 96, 0)
    expect(m.self).toEqual([CX, CY])
  })

  it('heading 이 없으면 north-up — 북쪽이 위, northDeg 0', () => {
    const north = { lat: 35.1152 + 0.0009, lon: 129.0422 } // 약 100m 북
    const m = buildSketchModel({ center: CENTER, self: CENTER, target: north, lines: null, spanM: 300, headingDeg: null })
    expect(m.headingDeg).toBeNull()
    expect(m.northDeg).toBe(0)
    expect(m.target![0]).toBeCloseTo(CX, 0)
    expect(m.target![1]).toBeLessThan(CY)
  })

  it('회전은 각 점을 중심 기준으로 heading 만큼 시계 반대(화면)로 돌린다', () => {
    // 북쪽 100m 시설, heading 90 → 화면 왼쪽
    const north = { lat: 35.1152 + 100 / 110540, lon: 129.0422 }
    const m = buildSketchModel({ center: CENTER, self: CENTER, target: north, lines: null, spanM: 300, headingDeg: 90 })
    expect(m.target![0]).toBeCloseTo(CX - 96, 0)
    expect(m.target![1]).toBeCloseTo(CY, 0)
  })

  it('sketchSpanForDistance — 거리 × 4, 300~1000m, 50m 단위', () => {
    expect(sketchSpanForDistance(25)).toBe(300)
    expect(sketchSpanForDistance(75)).toBe(300)
    expect(sketchSpanForDistance(100)).toBe(400)
    expect(sketchSpanForDistance(200)).toBe(800)
    expect(sketchSpanForDistance(250)).toBe(1000)
    expect(sketchSpanForDistance(1000)).toBe(1000)
    expect(sketchSpanForDistance(0)).toBe(300)
    expect(sketchSpanForDistance(NaN)).toBe(300)
    expect(sketchSpanForDistance(130)).toBe(500)
  })

  it('렌더 결과는 288×144 4-bit, 20,736B 패킹 유지', () => {
    const m = buildSketchModel({ center: CENTER, self: CENTER, target: lineEast(CENTER, 80), lines: [{ classCode: 3, points: [[35.115, 129.042], [35.116, 129.043]] }], spanM: 300, headingDeg: 45 })
    const img = renderSketchGray4(m)
    expect(img).toHaveLength(W * H)
    expect(packGray4(img)).toHaveLength(20736)
  })
})

describe('선분 클리핑 — 회전 후 화면을 가로지르는 도로', () => {
  it('clipSegment (Liang–Barsky): 화면을 지나는 선분은 경계로 잘리고, 화면 밖 선분은 null', () => {
    const seg = clipSegment(-100, 50, 400, 50, 0, 0, 287, 143)
    expect(seg).not.toBeNull()
    expect(seg!.x0).toBe(0)
    expect(seg!.x1).toBe(287)
    expect(seg!.y0).toBe(50)
    expect(clipSegment(-50, -50, -10, -10, 0, 0, 287, 143)).toBeNull()
    // 대각선: (144,72) 중심을 지나는 먼 선분
    const diag = clipSegment(144 - 500, 72 - 500, 144 + 500, 72 + 500, 0, 0, 287, 143)
    expect(diag).not.toBeNull()
    expect(diag!.x0).toBeGreaterThanOrEqual(0)
    expect(diag!.x1).toBeLessThanOrEqual(287)
  })

  it('heading-up 회전 뒤 끝점이 화면 밖으로 나간 도로선도 화면 안쪽이 그려진다 (bbox 에서 잘리지 않는다)', () => {
    // 중심에서 북쪽 60m 를 지나는 동서 도로 — 양 끝은 동서로 ±1100m 라 끝점은 화면 밖이다
    const latN = CENTER.lat + 60 / 110540
    const road: RoadLine = { classCode: 3, points: [[latN, CENTER.lon - 0.012], [latN, CENTER.lon + 0.012]] }
    const northUp = buildSketchModel({ center: CENTER, self: CENTER, target: lineEast(CENTER, 50), lines: [road], spanM: 300 })
    expect(northUp.mode).toBe('roads')
    expect(northUp.lines).toHaveLength(1)
    expect(Math.abs(northUp.lines[0].px[0][0])).toBeGreaterThan(W) // 끝점은 화면 밖
    const imgNorth = renderSketchGray4(northUp)
    // north-up: y ≈ 72 - 58 = 14 에 도로가 가로지른다
    let northRoadPixels = 0
    for (let x = 0; x < W; x++) if (px(imgNorth, x, 14) === SKETCH_LEVELS[3] || px(imgNorth, x, 15) === SKETCH_LEVELS[3]) northRoadPixels++
    expect(northRoadPixels).toBeGreaterThan(W / 2)
    // heading 30° 로 비스듬히 돌면 같은 도로가 화면 왼쪽 위를 대각선으로 가로지른다 (끝점은 여전히 화면 밖)
    const rotated = buildSketchModel({ center: CENTER, self: CENTER, target: lineEast(CENTER, 50), lines: [road], spanM: 300, headingDeg: 30 })
    expect(rotated.mode).toBe('roads')
    const imgRot = renderSketchGray4(rotated)
    const roadLevel = SKETCH_LEVELS[3]
    let roadPixels = 0
    for (const v of imgRot) if (v === roadLevel) roadPixels++
    expect(roadPixels).toBeGreaterThan(40)
  })

  it('회전 후에도 화면 어디에도 닿지 않는 도로선은 버린다', () => {
    const far: RoadLine = { classCode: 3, points: [[37.5, 127.0], [37.5001, 127.0]] }
    const m = buildSketchModel({ center: CENTER, self: CENTER, target: lineEast(CENTER, 50), lines: [far], spanM: 300, headingDeg: 45 })
    expect(m.lines).toHaveLength(0)
    expect(m.mode).toBe('dots')
    expect(m.reason).toBe('no-lines-in-view')
  })
})

describe('표식 분리 · 점선 · 북쪽 표식', () => {
  const target = lineEast(CENTER, 96) // 1px = 1m (span 288 → 300m → 1.04m/px) ≈ 92px 오른쪽
  const model = buildSketchModel({ center: CENTER, self: CENTER, target, lines: null, spanM: 300 })
  const img = renderSketchGray4(model)

  it('내 위치 ◎ 13×13px — 고리(밝기 12)+중심점(14), 반지름 6px 밖은 비어 있다', () => {
    expect(px(img, CX - 6, CY)).toBe(12) // 고리
    expect(px(img, CX, CY)).toBe(14) // 중심점
    expect(px(img, CX - 7, CY)).toBe(0) // 13px 밖
    expect(px(img, CX + 7, CY)).not.toBe(12) // 시설 쪽(+x)은 점선이 시작될 수 있다 — 고리(12)는 아니다
    expect(px(img, CX, CY - 7)).toBe(0)
  })

  it('시설 ◆ 13×13px — 밝기 15 마름모, 대각 모서리는 비어 있다', () => {
    const [tx, ty] = model.target!
    expect(px(img, tx, ty)).toBe(15)
    expect(px(img, tx + 5, ty)).toBe(15) // |dx|=5 ≤ 6
    expect(px(img, tx + 4, ty + 2)).toBe(15) // 6 ≤ 6
    expect(px(img, tx + 4, ty + 3)).toBe(0) // 7 > 6 — 마름모 밖
    expect(px(img, tx + 3, ty - 4)).toBe(0)
  })

  it('연결선은 실선이 아니라 2px 점선(6px 간격)이다', () => {
    // 내 위치 → 시설: 같은 y, 6px 마다 2×2 점
    expect(px(img, CX + 12, CY)).toBe(8)
    expect(px(img, CX + 12, CY + 1)).toBe(8)
    expect(px(img, CX + 13, CY + 1)).toBe(8)
    expect(px(img, CX + 10, CY)).toBe(0) // 점 사이 빈칸 → 실선 아님
    expect(px(img, CX + 15, CY)).toBe(0)
    expect(px(img, CX + 18, CY)).toBe(8)
  })

  it('북쪽 표식은 heading 에 따라 함께 회전한다 — north-up 은 위, heading 180° 는 아래', () => {
    const up = renderSketchGray4(buildSketchModel({ center: CENTER, self: CENTER, target, lines: null, spanM: 300, headingDeg: null }))
    let upHit = 0
    for (let y = CY - 63; y <= CY - 50; y++) if (px(up, CX, y) === 12) upHit++
    expect(upHit).toBeGreaterThan(0)
    const down = renderSketchGray4(buildSketchModel({ center: CENTER, self: CENTER, target, lines: null, spanM: 300, headingDeg: 180 }))
    let downHit = 0
    for (let y = CY + 50; y <= CY + 63; y++) if (px(down, CX, y) === 12) downHit++
    expect(downHit).toBeGreaterThan(0)
    // heading 90°(동쪽을 봄) → 북쪽은 왼쪽
    const left = renderSketchGray4(buildSketchModel({ center: CENTER, self: CENTER, target, lines: null, spanM: 300, headingDeg: 90 }))
    let leftHit = 0
    for (let x = CX - 63; x <= CX - 50; x++) if (px(left, x, CY) === 12) leftHit++
    expect(leftHit).toBeGreaterThan(0)
  })

  it('화면 밖 시설은 경계 방향으로 당겨 ◆ 표식을 붙인다', () => {
    const farTarget = lineEast(CENTER, 250) // span 300 → 240px 오른쪽 → 화면 밖
    const m = buildSketchModel({ center: CENTER, self: CENTER, target: farTarget, lines: null, spanM: 300 })
    expect(m.target![0]).toBeGreaterThan(W)
    const rendered = renderSketchGray4(m)
    const [cx2, cy2] = clampToView(m.target![0], m.target![1], W, H, CX, CY)
    expect(cx2).toBe(W - 1 - 8)
    expect(cy2).toBe(CY)
    expect(px(rendered, cx2, cy2)).toBe(15) // 경계 ◆
    expect(px(rendered, W - 2, CY)).toBe(0) // 화면 밖으로 넘어가지 않는다
  })

  it('점 약도 fallback (도로선 없음) — 반경 링(4) + 표식 유지', () => {
    expect(model.mode).toBe('dots')
    expect(model.reason).toBe('roads-unavailable')
    // 반경 링: 중심에서 (W/2-6)=66px 위 → (144, 72-66) 근처
    let ringHit = 0
    for (let a = 0; a < 360; a += 2) {
      const x = Math.round(CX + Math.cos((a * Math.PI) / 180) * 66)
      const y = Math.round(CY + Math.sin((a * Math.PI) / 180) * 66)
      if (x >= 0 && x < W && y >= 0 && y < H && px(img, x, y) > 0) ringHit++
    }
    expect(ringHit).toBeGreaterThan(40)
  })
})
