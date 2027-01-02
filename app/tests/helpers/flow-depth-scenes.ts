/**
 * v1.4.0 검증용 고정 장면 — 2027-01-02 4인 회의 비교 하네스의 도보(250m) · 야간 복잡 골목(150m) 씬을
 * 그대로 옮긴 테스트 헬퍼(실제 buildRouteSketchModel 로 투영). 좌표는 부산 동구 스타일의 미터 좌표계.
 */
import {
  buildRouteSketchModel,
  type RoadLine,
  type SketchDetailSource,
  type SketchModel,
} from '../../src/core/roads.ts'

export interface Scene {
  name: string
  model: SketchModel
  info: Record<string, unknown>
}

const BASE_LAT = 35.115
const BASE_LON = 129.041
const W = 288
const H = 144

type FR = [number, number]

function makeFrame(headingDeg: number): (f: number, r: number) => [number, number] {
  const rad = (headingDeg * Math.PI) / 180
  const KY = 110540
  const KX = Math.cos((BASE_LAT * Math.PI) / 180) * 111320
  return (f: number, r: number): [number, number] => {
    const northM = f * Math.cos(rad) - r * Math.sin(rad)
    const eastM = f * Math.sin(rad) + r * Math.cos(rad)
    return [BASE_LAT + northM / KY, BASE_LON + eastM / KX]
  }
}

function rectFR(f0: number, f1: number, r0: number, r1: number, cut?: [number, number]): FR[] {
  // cut = [cornerIndex 0..3, size] — 모서리 하나를 잘라낸 오각형(비정형 건물)
  const c: FR[] = [
    [f0, r0],
    [f0, r1],
    [f1, r1],
    [f1, r0],
  ]
  if (!cut) return c
  const [ci, s] = cut
  const p = c[ci]
  const prev = c[(ci + 3) % 4]
  const next = c[(ci + 1) % 4]
  const along = (a: FR, b: FR, d: number): FR => [a[0] + (b[0] - a[0]) * d, a[1] + (b[1] - a[1]) * d]
  const la = Math.hypot(prev[0] - p[0], prev[1] - p[1])
  const ln = Math.hypot(next[0] - p[0], next[1] - p[1])
  const pa = along(p, prev, Math.min(0.45, s / la))
  const pn = along(p, next, Math.min(0.45, s / ln))
  const out: FR[] = []
  for (let i = 0; i < 4; i++) {
    if (i === ci) {
      out.push(pa, pn)
    } else out.push(c[i])
  }
  return out
}

function mapRing(ring: FR[], toLL: (f: number, r: number) => [number, number]): Array<[number, number]> {
  return ring.map(([f, r]) => toLL(f, r))
}

// =========================================================================== 씬 1 — 도보 (동구 골목 → 큰길 좌회전)
export function buildWalkScene(): Scene {
  const headingDeg = 55
  const toLL = makeFrame(headingDeg)
  const spanM = 250

  const roadDefs: Array<[number, FR[]]> = [
    // [classCode, [[f,r], ...]]
    [5, [[-60, 0], [42, 0]]], // 걸어온 골목(3급)
    [4, [[42, -125], [42, 125]]], // 만나는 큰길(2급) — 여기서 좌회전
    [5, [[-60, -55], [42, -55]]], // 왼쪽 평행 골목
    [5, [[-60, 40], [42, 40]]], // 오른쪽 평행 골목
    [4, [[-80, 85], [120, 85]]], // 오른쪽 큰길
    [5, [[42, 0], [120, 0]]], // 골목 직진 연장
    [5, [[-120, -95], [42, -95]]], // 왼쪽 먼 골목
    [5, [[80, -125], [80, 125]]], // 위쪽 가로
  ]
  const lines: RoadLine[] = roadDefs.map(([classCode, pts]) => ({
    classCode,
    points: pts.map(([f, r]) => toLL(f, r)),
  }))

  const minorDefs: Array<[SketchDetailSource['minor'][number]['kind'], FR[]]> = [
    ['service', [[12, -52], [12, 78]]], // 골목 사이 골목
    ['service', [[-20, -52], [-20, 78]]],
    ['service', [[-56, -28], [38, -28]]],
    ['service', [[-56, 22], [38, 22]]],
    ['footway', [[64, -52], [64, -4]]],
    ['footway', [[64, 4], [64, 78]]],
  ]
  const minor = minorDefs.map(([kind, pts]) => ({ kind, points: pts.map(([f, r]) => toLL(f, r)) }))

  // 건물(동구 골목 블록) — 도로·골목 통로를 피해 배치한 축정렬 블록 + 일부 모서리 절삭
  const bDefs: Array<[number, number, number, number, [number, number]?]> = [
    // 왼쪽 블록 A
    [-56, -24, -50, -32],
    [15, 34.5, -50, -32, [2, 3]],
    [-56, -24, -25, -6],
    [-17, 9, -25, -6],
    [15, 34.5, -25, -6, [3, 3.5]], // ← 회전 코너 앞 왼쪽 건물 (A6)
    // 오른쪽 블록 B
    [-56, -24, 5, 19],
    [-56, -24, 25, 34.5],
    [-17, 9, 5, 19],
    [-17, 9, 25, 34.5],
    [15, 34.5, 5, 19, [0, 3]], // ← 회전 코너 앞 오른쪽 건물 (B5)
    [15, 34.5, 25, 34.5],
    // 큰길 건너 블록 C
    [48.5, 61, -50, -32],
    [48.5, 61, -25, -6, [1, 3]],
    [67, 74, -50, -32],
    [67, 74, -25, -6],
    // 큰길 건너 블록 D
    [48.5, 61, 6, 19, [3, 2.5]],
    [48.5, 61, 25, 34.5],
    [67, 74, 6, 19],
    [67, 74, 25, 34.5],
    // 오른쪽 블록 E
    [-56, -24, 45.5, 61],
    [-56, -24, 63, 78],
    [-17, 9, 45.5, 61],
    [-17, 9, 63, 78],
    [15, 34.5, 45.5, 61],
    [15, 34.5, 63, 78],
    // 큰길 건너 오른쪽 F
    [48.5, 61, 45.5, 61],
    [48.5, 61, 63, 78],
    [67, 74, 45.5, 61],
    [67, 74, 63, 78],
    // 왼쪽 먼 블록 G
    [15, 34.5, -88, -70],
    [15, 34.5, -68, -60.5],
    [-17, 9, -88, -70],
    [-17, 9, -68, -60.5],
    [48.5, 61, -88, -70],
    [48.5, 61, -68, -60.5],
    // 최좌측 블록 H
    [15, 34.5, -124, -101.5],
    [-17, 9, -124, -101.5],
    [48.5, 61, -124, -101.5],
    [67, 74, -124, -101.5],
    // 최우측 블록 I
    [-56, -24, 92, 110],
    [-17, 9, 92, 110],
    [15, 34.5, 92, 110],
    [48.5, 61, 92, 110],
    [67, 74, 92, 110],
  ]
  const buildings = bDefs.map(([f0, f1, r0, r1, cut]) => mapRing(rectFR(f0, f1, r0, r1, cut), toLL))

  // 공원(골목 사이 근린공원) — 한 모서리 절삭한 오각형
  const parks = [
    mapRing(
      [
        [-17, -50],
        [9, -50],
        [9, -36],
        [2, -32],
        [-17, -32],
      ],
      toLL,
    ),
  ]

  const [labLat, labLon] = toLL(-8, -28)
  const detail: SketchDetailSource = {
    buildings,
    parks,
    water: [],
    minor,
    label: { text: '중앙로', lat: labLat, lon: labLon, kind: 'road' },
  }

  // 도보 경로 — 45m 뒤에서 출발, 현재(0,0), 42m 앞 코너에서 좌회전 후 64m 진행, 화장실은 2m 더
  const routeFR: FR[] = [
    [-45, 0],
    [-25, 0],
    [0, 0],
    [20, 0],
    [42, 0],
    [42, -22],
    [42, -44],
    [42, -64],
  ]
  const pts = routeFR.map(([f, r]) => {
    const [lat, lon] = toLL(f, r)
    return { lat, lon }
  })
  const snapped = pts[2]
  const [nLat, nLon] = toLL(42, 0)
  const nextStep = {
    distance: 42,
    duration: 32,
    maneuverType: 'left',
    instruction: { ko: '', en: '', ja: '', 'zh-Hans': '', 'zh-Hant': '' },
    geometryIndex: 2,
    location: [nLon, nLat],
  }
  const [tLat, tLon] = toLL(42, -66)
  const state = {
    hasFix: true,
    alongM: 45,
    remainingM: 108,
    totalM: 153,
    crossTrackM: 0,
    offRoute: false,
    offRouteForMs: 0,
    arrived: false,
    near: false,
    segIndex: 2,
    t: 0,
    snapped,
    nextStepIndex: 3,
    nextStep,
    nextManeuver: 'left',
    distanceToNextStepM: 42,
    etaSec: 83,
  }
  const model = buildRouteSketchModel({
    center: snapped,
    target: { lat: tLat, lon: tLon },
    lines,
    width: W,
    height: H,
    spanM,
    headingDeg,
    tracker: { points: pts } as never,
    state: state as never,
    anchorYRatio: 0.7,
    detail,
  })
  return {
    name: 'walk',
    model,
    info: {
      title: '도보 · 골목 → 큰길 좌회전',
      headingDeg,
      spanM,
      mPerPx: spanM / W,
      distanceToNextStepM: 42,
      routeM: 42 + 64 + 2,
      buildings: buildings.length,
      label: '중앙로',
    },
  }
}

// =========================================================================== 씬 2 — 야간·복잡한 골목·직후 회전(코너 가까움)
export function buildNightScene(): Scene {
  const headingDeg = 18
  const toLL = makeFrame(headingDeg)
  const spanM = 150

  // 도로(3급) — 골목 미로를 감싸는 가느다란 차도
  const roadDefs: Array<[number, FR[]]> = [
    [5, [[-20, -52], [48, -52]]],
    [5, [[-20, 48], [48, 48]]],
    [5, [[46, -70], [46, 76]]],
    [5, [[-16, -70], [-16, 76]]],
  ]
  const lines: RoadLine[] = roadDefs.map(([classCode, pts]) => ({
    classCode,
    points: pts.map(([f, r]) => toLL(f, r)),
  }))

  // 골목(service/footway) — 최소 2px 보장, 실제 렌더러가 5~6px 로 그린다
  const minorDefs: Array<[SketchDetailSource['minor'][number]['kind'], FR[]]> = [
    ['service', [[0, 0], [9, 0], [9, 22], [34, 22]]], // 실제 도보 경로가 지나는 골목(ㄱ자 두 번)
    ['service', [[-18, 0], [9, 0]]],
    ['service', [[-14, -14], [44, -14]]],
    ['service', [[0, -30], [46, -30]]],
    ['service', [[0, 13], [46, 13]]],
    ['service', [[0, 36], [46, 36]]],
    ['service', [[26, -52], [26, -14]]],
    ['service', [[26, 22], [26, 48]]],
    ['footway', [[9, -16], [9, 0]]],
    ['footway', [[38, -14], [38, 0]]],
    ['footway', [[38, 22], [38, 48]]],
  ]
  const minor = minorDefs.map(([kind, pts]) => ({ kind, points: pts.map(([f, r]) => toLL(f, r)) }))

  // 건물 — 골목 통로를 피한 슬롯 격자(결정적), 일부 모서리 절삭
  const fSlots: Array<[number, number]> = [
    [-11.5, 3.2],
    [13.5, 23.0],
    [28.8, 36.0],
  ]
  const rSlots: Array<[number, number]> = [
    [-70, -56.5],
    [-47.5, -32.5],
    [-27.5, -16.5],
    [-11.5, -2.6],
    [2.6, 10.5],
    [15.6, 19.5],
    [24.6, 33.4],
    [38.5, 43.5],
    [53.0, 64.0],
    [66.0, 76.0],
  ]
  const buildings: Array<Array<[number, number]>> = []
  let k = 0
  for (let fi = 0; fi < fSlots.length; fi++) {
    for (let ri = 0; ri < rSlots.length; ri++) {
      k++
      // 결정적 솎아내기(골목 안 작은 빈터·마당 표현) — 7개 중 1개 제외
      if ((fi * 11 + ri * 7) % 9 === 4) continue
      const [f0, f1] = fSlots[fi]
      const [r0, r1] = rSlots[ri]
      const cut: [number, number] | undefined = (fi * 3 + ri * 5) % 4 === 0 ? [((fi + ri) % 4) as number, 2.2] : undefined
      buildings.push(mapRing(rectFR(f0, f1, r0, r1, cut), toLL))
    }
  }

  const routeFR: FR[] = [
    [-30, 0],
    [-12, 0],
    [0, 0],
    [9, 0],
    [9, 22],
    [34, 22],
  ]
  const pts = routeFR.map(([f, r]) => {
    const [lat, lon] = toLL(f, r)
    return { lat, lon }
  })
  const snapped = pts[2]
  const [nLat, nLon] = toLL(9, 0)
  const nextStep = {
    distance: 9,
    duration: 7,
    maneuverType: 'right',
    instruction: { ko: '', en: '', ja: '', 'zh-Hans': '', 'zh-Hant': '' },
    geometryIndex: 3,
    location: [nLon, nLat],
  }
  const [tLat, tLon] = toLL(35, 22)
  const state = {
    hasFix: true,
    alongM: 30,
    remainingM: 56,
    totalM: 86,
    crossTrackM: 0,
    offRoute: false,
    offRouteForMs: 0,
    arrived: false,
    near: false,
    segIndex: 2,
    t: 0,
    snapped,
    nextStepIndex: 4,
    nextStep,
    nextManeuver: 'right',
    distanceToNextStepM: 9,
    etaSec: 7,
  }
  const model = buildRouteSketchModel({
    center: snapped,
    target: { lat: tLat, lon: tLon },
    lines,
    width: W,
    height: H,
    spanM,
    headingDeg,
    tracker: { points: pts } as never,
    state: state as never,
    anchorYRatio: 0.7,
    detail: { buildings, parks: [], water: [], minor, label: null },
  })
  return {
    name: 'night-turn',
    model,
    info: {
      title: '야간 · 복잡한 골목 · 직후 회전(코너 9m 앞)',
      headingDeg,
      spanM,
      mPerPx: spanM / W,
      distanceToNextStepM: 9,
      routeM: 9 + 22 + 25 + 1,
      buildings: buildings.length,
    },
  }
}
