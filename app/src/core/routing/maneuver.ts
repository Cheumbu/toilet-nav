/**
 * 자체 회전 지침(ko/en/ja/zh-Hans/zh-Hant) — provider 의 자연어 문장 대신 maneuver 코드에서 만든다(회의록 B-4).
 *
 * - `50m 후 우회전` / `Turn right in 50m` / `50m先を右折`
 * - 임박: `곧 우회전` / `Turn right soon` / `まもなく右折`
 * - 직진: `직진 120m` / `Straight 120m` / `直進 120m`
 * - 도착: `도착 · 주변 확인` / `Arrived · look around` / `到着 · 周りを確認`
 * - **알 수 없는 코드는 `unknown` — 절대 `straight` 로 뭉개지 않는다** (`경로 확인` / `Check route` / `経路を確認`).
 */
import type { LocalizedText, ManeuverType } from './types.ts'

export type Lang3 = 'ko' | 'en' | 'ja' | 'zh-Hans' | 'zh-Hant'

/** 회전 어휘(짧은 이름) — 안경 dirWord·폰 안내 공용 */
export const MANEUVER_WORDS: Record<ManeuverType, LocalizedText> = {
  depart: { ko: '출발', en: 'Start', ja: '出発', 'zh-Hans': '出发', 'zh-Hant': '出發' },
  straight: { ko: '직진', en: 'Go straight', ja: '直進', 'zh-Hans': '直行', 'zh-Hant': '直行' },
  left: { ko: '좌회전', en: 'Turn left', ja: '左折', 'zh-Hans': '左转', 'zh-Hant': '左轉' },
  right: { ko: '우회전', en: 'Turn right', ja: '右折', 'zh-Hans': '右转', 'zh-Hant': '右轉' },
  slight_left: { ko: '왼쪽 방향', en: 'Bear left', ja: '左方向', 'zh-Hans': '稍向左', 'zh-Hant': '稍向左' },
  slight_right: { ko: '오른쪽 방향', en: 'Bear right', ja: '右方向', 'zh-Hans': '稍向右', 'zh-Hant': '稍向右' },
  sharp_left: { ko: '크게 좌회전', en: 'Sharp left', ja: '急左折', 'zh-Hans': '左急转', 'zh-Hant': '左急轉' },
  sharp_right: { ko: '크게 우회전', en: 'Sharp right', ja: '急右折', 'zh-Hans': '右急转', 'zh-Hant': '右急轉' },
  uturn: { ko: '방향 돌리기', en: 'Turn around', ja: 'Uターン', 'zh-Hans': '掉头', 'zh-Hant': '迴轉' },
  roundabout: { ko: '회전교차로', en: 'Roundabout', ja: 'ロータリー', 'zh-Hans': '环岛', 'zh-Hant': '圓環' },
  stairs: { ko: '계단', en: 'Stairs', ja: '階段', 'zh-Hans': '楼梯', 'zh-Hant': '樓梯' },
  crossing: { ko: '횡단보도', en: 'Crosswalk', ja: '横断歩道', 'zh-Hans': '人行横道', 'zh-Hant': '行人穿越道' },
  arrive: { ko: '도착', en: 'Arrived', ja: '到着', 'zh-Hans': '到达', 'zh-Hant': '到達' },
  unknown: { ko: '경로 확인', en: 'Check route', ja: '経路を確認', 'zh-Hans': '查看路线', 'zh-Hant': '查看路線' },
}

export const ARRIVE_TEXT: LocalizedText = {
  ko: '도착 · 주변 확인',
  en: 'Arrived · look around',
  ja: '到着 · 周りを確認',
  'zh-Hans': '已到达 · 环顾四周',
  'zh-Hant': '已抵達 · 環顧四周',
}

/** 방향 열 156px 예산용 짧은 도착 어휘(영어만 축약 — 전체 문구는 bodyInfo 에 표시) */
export const ARRIVE_SHORT: LocalizedText = {
  ko: '도착 · 주변 확인',
  en: 'Arrived',
  ja: '到着 · 周りを確認',
  'zh-Hans': '已到达',
  'zh-Hant': '已抵達',
}

export const MANEUVER_IMMINENT_M = 15

export function maneuverWord(type: ManeuverType, lang: Lang3): string {
  return MANEUVER_WORDS[type]?.[lang] ?? MANEUVER_WORDS.unknown[lang]
}

export function arriveText(lang: Lang3): string {
  return ARRIVE_TEXT[lang]
}

export function arriveWord(lang: Lang3): string {
  return ARRIVE_SHORT[lang]
}

/** 다음 회전까지 거리 표기 — 10m 단위(10m 미만은 10m), 1km 이상은 소수 첫째 자리 km */
export function formatStepDistance(distanceM: number): string {
  if (!Number.isFinite(distanceM) || distanceM <= 0) return '0m'
  if (distanceM >= 1000) {
    const km = distanceM / 1000
    return `${km < 10 ? km.toFixed(1) : Math.round(km)}km`
  }
  const rounded = Math.round(distanceM / 10) * 10
  return `${Math.max(10, rounded)}m`
}

/** 회전 지침 문장 — ko/en/ja/zh-Hans/zh-Hant */
export function approachInstruction(type: ManeuverType, distanceM: number, lang: Lang3): string {
  if (type === 'arrive') return arriveText(lang)
  if (type === 'unknown') return MANEUVER_WORDS.unknown[lang]
  const word = maneuverWord(type === 'depart' ? 'straight' : type, lang)
  const d = formatStepDistance(distanceM)
  const isZh = lang === 'zh-Hans' || lang === 'zh-Hant'
  const straightLike = type === 'straight' || type === 'depart' || type === 'roundabout' || type === 'stairs' || type === 'crossing'
  if (straightLike) {
    if (lang === 'ko') return distanceM <= 5 ? word : `${word} ${d}`
    if (lang === 'en') {
      const w = word === 'Go straight' ? 'Straight' : word
      if (distanceM <= 5) return w
      if (w === 'Roundabout') return w // 거리는 다이얼 숫자와 함께 본다(156px 예산)
      const dShort = d.endsWith('km') ? `${Math.max(1, Math.round(distanceM / 1000))}km` : d
      return `${w} ${dShort}`
    }
    return distanceM <= 5 ? word : `${word} ${d}`
  }
  if (distanceM <= MANEUVER_IMMINENT_M) {
    if (lang === 'ko') return `곧 ${word}`
    if (lang === 'en') return `${type === 'uturn' ? 'U-turn' : word} soon`
    if (isZh) return `${lang === 'zh-Hans' ? '即将' : '即將'}${word}`
    return `まもなく${word}`
  }
  if (lang === 'ko') {
    // 방향 열 156px 예산 — 긴 어휘는 거리 문장에서 줄인다(`오른쪽 방향`→`오른쪽`, `크게 좌회전`→`급좌회전`).
    const short =
      type === 'slight_left' ? '왼쪽' : type === 'slight_right' ? '오른쪽' : type === 'sharp_left' ? '급좌회전' : type === 'sharp_right' ? '급우회전' : type === 'uturn' ? '유턴' : word
    return `${d} 후 ${short}`
  }
  if (lang === 'en') {
    // 안경 방향 열 156px 예산 — "Turn right in 50m" 는 그대로, 3자리 m·km·긴 어휘는 "Turn right 120m" / "Sharp right 2km" 로 줄인다.
    if (word === 'Roundabout') return word // 거리는 다이얼 숫자와 함께 본다
    const dShort = d.endsWith('km') ? `${Math.max(1, Math.round(distanceM / 1000))}km` : d
    const enWord = type === 'uturn' ? 'U-turn' : word
    return (enWord === 'Turn right' || enWord === 'Turn left') && dShort.length <= 3 ? `${enWord} in ${dShort}` : `${enWord} ${dShort}`
  }
  if (isZh) return `${d}${lang === 'zh-Hans' ? '后' : '後'}${word}` // 156px 예산: `50m后右转` / `50m後右轉`
  if (lang === 'ja' && type === 'uturn') return `${word} ${d}` // 156px 예산
  return `${d}先を${word}`
}

export function instructionFor(type: ManeuverType, distanceM: number): LocalizedText {
  return {
    ko: approachInstruction(type, distanceM, 'ko'),
    en: approachInstruction(type, distanceM, 'en'),
    ja: approachInstruction(type, distanceM, 'ja'),
    'zh-Hans': approachInstruction(type, distanceM, 'zh-Hans'),
    'zh-Hant': approachInstruction(type, distanceM, 'zh-Hant'),
  }
}

/** v0.5.4 UX-15·16 — 안경 방향 열 156px 를 넘지 않는 2줄 지침(방향 어휘 / 거리 구문) */
export interface ApproachParts {
  /** 1줄: 방향 어휘(`우회전` · `Sharp right` · `右折`) — 156px 이내 */
  dir: string
  /** 2줄: 거리 구문(`50m 후` · `In 50m` · `50m先` · `곧` · `Soon` · `まもなく`) — 없으면 빈 문자열 */
  dist: string
}

/**
 * 2줄 회전 지침 — 방향과 거리를 분리해 핵심 지시가 156px 에서 잘리지 않게 한다.
 *  - 도착: dir=arriveWord, dist=''
 *  - 알 수 없는 코드: dir=`경로 확인`, dist=''
 *  - 직진형(직진·회전교차로·계단·횡단보도): dir=어휘, dist=거리 구문(≤5m 이면 없음)
 *  - 회전류: ≤15m 이면 dist=`곧`/`Soon`/`まもなく`, 그 외 거리 구문
 */
export function approachParts(type: ManeuverType, distanceM: number, lang: Lang3): ApproachParts {
  if (type === 'arrive') return { dir: arriveWord(lang), dist: '' }
  if (type === 'unknown') return { dir: MANEUVER_WORDS.unknown[lang], dist: '' }
  const word = maneuverWord(type === 'depart' ? 'straight' : type, lang)
  const isZh = lang === 'zh-Hans' || lang === 'zh-Hant'
  const straightLike = type === 'straight' || type === 'depart' || type === 'roundabout' || type === 'stairs' || type === 'crossing'
  const distPhrase = (d: string): string =>
    lang === 'ko' ? `${d} 후` : lang === 'en' ? `In ${d}` : isZh ? `${d}${lang === 'zh-Hans' ? '后' : '後'}` : `${d}先`
  if (straightLike) {
    const dir = lang === 'en' && word === 'Go straight' ? 'Straight' : word
    if (!Number.isFinite(distanceM) || distanceM <= 5) return { dir, dist: '' }
    return { dir, dist: distPhrase(formatStepDistance(distanceM)) }
  }
  // v0.7.0 — 직전 회전: `곧 우회전`(≤15m) · `여기서 우회전`(≤5m) — 10m 단위 숫자 + 표현
  if (Number.isFinite(distanceM) && distanceM <= 5) {
    return { dir: hereWord(type, lang), dist: '' }
  }
  if (distanceM <= MANEUVER_IMMINENT_M) {
    const soon = lang === 'ko' ? '곧' : lang === 'en' ? 'Soon' : isZh ? (lang === 'zh-Hans' ? '即将' : '即將') : 'まもなく'
    return { dir: word, dist: soon }
  }
  return { dir: word, dist: distPhrase(formatStepDistance(distanceM)) }
}

/** v0.7.0 — 바로 앞 회전 어휘(`여기서 우회전` · `Turn right here` · `ここで右折` · `在此右转`). 156px 안으로 줄인다 */
export function hereWord(type: ManeuverType, lang: Lang3): string {
  const base: ManeuverType = type === 'depart' ? 'straight' : type
  const word = MANEUVER_WORDS[base]?.[lang] ?? MANEUVER_WORDS.unknown[lang]
  if (lang === 'ko') {
    const short =
      base === 'slight_left' ? '왼쪽' : base === 'slight_right' ? '오른쪽' : base === 'sharp_left' ? '급좌회전' : base === 'sharp_right' ? '급우회전' : base === 'uturn' ? '유턴' : word
    return `여기서 ${short}`
  }
  if (lang === 'en') {
    const en = base === 'uturn' ? 'U-turn' : word
    return en === 'Turn right' ? 'Right here' : en === 'Turn left' ? 'Left here' : `${en} here`
  }
  if (lang === 'zh-Hans') return `在此${word}`
  if (lang === 'zh-Hant') return `在此${word}`
  return `ここで${word}`
}

/** 다이얼 화살표 회전(도, 0=위·시계 방향) — 다음 회전 방향 */
export function maneuverArrowDeg(type: ManeuverType): number {
  switch (type) {
    case 'slight_right':
      return 45
    case 'right':
      return 90
    case 'sharp_right':
      return 135
    case 'uturn':
      return 180
    case 'sharp_left':
      return 225
    case 'left':
      return 270
    case 'slight_left':
      return 315
    default:
      return 0
  }
}
