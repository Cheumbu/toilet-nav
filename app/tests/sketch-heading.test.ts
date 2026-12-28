import { describe, expect, it } from 'vitest'
import { buildSketchModel, sketchSpanForDistance, type RoadLine } from '../src/core/roads.ts'
import { clampToView, clipSegment, COMPASS_CX, COMPASS_CY, packGray4, renderSketchGray4, SKETCH_TARGET_MARGIN, WC_BADGE_H, WC_BADGE_W } from '../src/glasses/sketch.ts'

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
    // north-up: y ≈ 72 - 58 = 14 에 도로가 가로지른다 — v0.7.1 #55347 2안: 큰길은 케이싱 8 · 노면 2 · 중앙 점선 5
    let northRoadPixels = 0
    for (let x = 0; x < W; x++) {
      let hit = false
      for (let y = 6; y <= 22; y++) if (px(imgNorth, x, y) === 8) hit = true // 경계 케이싱(밝기 8)
      if (hit) northRoadPixels++
    }
    expect(northRoadPixels).toBeGreaterThan(W / 2)
    // heading 30° 로 비스듬히 돌면 같은 도로가 화면 왼쪽 위를 대각선으로 가로지른다 (끝점은 여전히 화면 밖)
    const rotated = buildSketchModel({ center: CENTER, self: CENTER, target: lineEast(CENTER, 50), lines: [road], spanM: 300, headingDeg: 30 })
    expect(rotated.mode).toBe('roads')
    const imgRot = renderSketchGray4(rotated)
    let roadPixels = 0
    for (const v of imgRot) if (v === 8) roadPixels++ // 케이싱(8) 픽셀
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

  it('v0.7.1 #55093 — 내 위치(north-up) ◎ 이중 링 + 중심점(밝기 15) + 1px 검정 헤일로', () => {
    expect(px(img, CX, CY)).toBe(15) // 중심점
    expect(px(img, CX - 3, CY)).toBe(15) // 안쪽 링
    expect(px(img, CX - 2, CY)).toBe(0) // 두 링 사이
    expect(px(img, CX - 6, CY)).toBe(15) // 바깥 링
    expect(px(img, CX - 7, CY)).toBe(0) // 링 밖(헤일로)
    expect(px(img, CX - 8, CY)).toBe(0)
    expect(px(img, CX, CY - 6)).toBe(15)
    expect(px(img, CX, CY - 8)).toBe(0)
  })

  it('v0.7.1 #55093 — 화장실 [WC] 뱃지 19×13px: 검정 배경 + 밝은 1px 테두리 + 5×7 픽셀 글자 W·C', () => {
    const [tx, ty] = model.target!
    const x0 = Math.round(tx) - Math.floor(WC_BADGE_W / 2)
    const y0 = Math.round(ty) - Math.floor(WC_BADGE_H / 2)
    expect([WC_BADGE_W, WC_BADGE_H]).toEqual([19, 13])
    // 밝은 1px 테두리 네 모서리
    expect(px(img, x0, y0)).toBe(15)
    expect(px(img, x0 + 18, y0)).toBe(15)
    expect(px(img, x0, y0 + 12)).toBe(15)
    expect(px(img, x0 + 18, y0 + 12)).toBe(15)
    // 1px 검정 헤일로 + 검정 배경
    expect(px(img, x0 - 1, y0)).toBe(0)
    expect(px(img, x0 + 2, y0 + 2)).toBe(0)
    // 글자 W 첫 행 `10001` → x0+4·x0+8 에 밝음, 가운데 빈칸
    expect(px(img, x0 + 4, y0 + 3)).toBe(15)
    expect(px(img, x0 + 8, y0 + 3)).toBe(15)
    expect(px(img, x0 + 6, y0 + 3)).toBe(0)
    // 글자 사이 1px 간격
    expect(px(img, x0 + 9, y0 + 3)).toBe(0)
    // 글자 C 첫 행 `01110` → x0+11..+13 밝음
    expect(px(img, x0 + 11, y0 + 3)).toBe(15)
    expect(px(img, x0 + 10, y0 + 3)).toBe(0)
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

  it('v0.7.1 #55221·#55226 — 우상단 원형 `N` 나침반 뱃지가 northDeg 에 따라 회전한다(북=위/아래/왼쪽)', () => {
    const up = renderSketchGray4(buildSketchModel({ center: CENTER, self: CENTER, target, lines: null, spanM: 300, headingDeg: null }))
    // northDeg 0 — 북쪽 침(15)이 위, 남쪽 꼬리(6)가 아래, 테두리 링 9, 북쪽 테두리 위 5×5 픽셀 N(15)
    expect(px(up, COMPASS_CX, COMPASS_CY - 6)).toBe(15)
    expect(px(up, COMPASS_CX, COMPASS_CY + 6)).toBe(6)
    expect(px(up, COMPASS_CX - 12, COMPASS_CY)).toBe(9)
    expect(px(up, COMPASS_CX - 3, COMPASS_CY - 12)).toBe(0) // N 백킹(검정 7×7)이 북쪽 고리를 덮는다
    expect(px(up, COMPASS_CX - 2, COMPASS_CY - 14)).toBe(15) // N 글자 왼쪽 위 픽셀 (264,8)
    // heading 180° → northDeg 180: 북쪽 침이 아래
    const down = renderSketchGray4(buildSketchModel({ center: CENTER, self: CENTER, target, lines: null, spanM: 300, headingDeg: 180 }))
    expect(px(down, COMPASS_CX, COMPASS_CY + 6)).toBe(15)
    expect(px(down, COMPASS_CX, COMPASS_CY - 6)).toBe(6)
    expect(px(down, COMPASS_CX, COMPASS_CY - 12)).toBe(9) // 북쪽 고리는 이제 보인다(N 는 아래로)
    // heading 90°(동쪽을 봄) → northDeg 270: 북쪽 침이 왼쪽
    const left = renderSketchGray4(buildSketchModel({ center: CENTER, self: CENTER, target, lines: null, spanM: 300, headingDeg: 90 }))
    expect(px(left, COMPASS_CX - 6, COMPASS_CY)).toBe(15)
    expect(px(left, COMPASS_CX + 6, COMPASS_CY)).toBe(6)
  })

  it('화면 밖 시설은 경계 방향으로 당겨 [WC] 뱃지를 붙인다(여백 12px)', () => {
    const farTarget = lineEast(CENTER, 250) // span 300 → 240px 오른쪽 → 화면 밖
    const m = buildSketchModel({ center: CENTER, self: CENTER, target: farTarget, lines: null, spanM: 300 })
    expect(m.target![0]).toBeGreaterThan(W)
    const rendered = renderSketchGray4(m)
    const [cx2, cy2] = clampToView(m.target![0], m.target![1], W, H, CX, CY, SKETCH_TARGET_MARGIN)
    expect(cx2).toBe(W - 1 - SKETCH_TARGET_MARGIN)
    expect(cy2).toBe(CY)
    const x0 = cx2 - Math.floor(WC_BADGE_W / 2)
    const y0 = cy2 - Math.floor(WC_BADGE_H / 2)
    expect(px(rendered, x0, y0)).toBe(15) // 뱃지 테두리
    expect(px(rendered, x0 + 18, y0)).toBe(15)
    expect(px(rendered, x0 - 1, cy2)).toBe(0) // 헤일로
    expect(px(rendered, cx2 + 10, cy2)).toBe(0) // 뱃지 밖 — 화면 밖으로 넘어가지 않는다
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
