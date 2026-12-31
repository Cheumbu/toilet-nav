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
import { MANEUVER_HERE_M, MANEUVER_IMMINENT_M } from '../../config.ts'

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

export { MANEUVER_HERE_M, MANEUVER_IMMINENT_M }
/** v0.7.1 F-10 — 행동 단계(표시 숫자와 분리): `here`=여기서 ○○ · `imminent`=곧 · `approach` */
export type ApproachPhase = 'approach' | 'imminent' | 'here'

export function maneuverWord(type: ManeuverType, lang: Lang3): string {
  return MANEUVER_WORDS[type]?.[lang] ?? MANEUVER_WORDS.unknown[lang]
}

export function arriveText(lang: Lang3): string {
  return ARRIVE_TEXT[lang]
}

export function arriveWord(lang: Lang3): string {
  return ARRIVE_SHORT[lang]
}

function kmText(km: number): string {
  const v = km < 10 ? km.toFixed(1).replace(/\.0$/, '') : String(Math.round(km))
  return `${v}km`
}

/**
 * 다음 회전까지 거리 표기 — 10m 단위(10m 미만은 10m), 1km 이상은 km.
 * v0.7.1 F-06 — 999m 가 반올림돼 1000m 로 표기되던 경계를 `1km` 로 정리하고(말줄임 제거),
 * en-US(imperial) 는 ft/mi 로 통일한다(경로 모드 단위 통일).
 */
export function formatStepDistance(distanceM: number, imperial = false): string {
  if (!Number.isFinite(distanceM) || distanceM <= 0) return '0m'
  if (imperial) {
    const feet = distanceM * 3.28084
    if (feet < 1000) return `${Math.max(10, Math.round(feet / 10) * 10)} ft`
    const miles = feet / 5280
    return `${miles < 10 ? miles.toFixed(1) : Math.round(miles)} mi`
  }
  if (distanceM >= 1000) return kmText(distanceM / 1000)
  const rounded = Math.round(distanceM / 10) * 10
  if (rounded >= 1000) return '1km'
  return `${Math.max(10, rounded)}m`
}

/** 회전 지침 문장 — ko/en/ja/zh-Hans/zh-Hant (156px 예산: 긴 어휘·km 경계는 축약형) */
export function approachInstruction(type: ManeuverType, distanceM: number, lang: Lang3, imperial = false): string {
  if (type === 'arrive') return arriveText(lang)
  if (type === 'unknown') return MANEUVER_WORDS.unknown[lang]
  const word = maneuverWord(type === 'depart' ? 'straight' : type, lang)
  // 한 줄 지시는 156px 예산이라 imperial 은 공백을 뺀 축약형(`390ft`)으로 쓴다 — 2줄(approachParts)은 공백형 그대로
  const dFull = formatStepDistance(distanceM, imperial)
  const d = imperial ? dFull.replace(' ', '') : dFull
  const isZh = lang === 'zh-Hans' || lang === 'zh-Hant'
  const straightLike = type === 'straight' || type === 'depart' || type === 'roundabout' || type === 'stairs' || type === 'crossing'
  const longWord = word.length >= 5 && !isZh && lang !== 'ko'
  if (straightLike) {
    if (lang === 'ko') return distanceM <= 5 ? word : `${word} ${d}`
    if (lang === 'en') {
      const w = word === 'Go straight' ? 'Straight' : word
      if (distanceM <= 5) return w
      if (w === 'Roundabout') return w // 거리는 다이얼 숫자와 함께 본다
      const dShort = d.endsWith('km') ? kmText(Math.round((distanceM / 1000) * 10) / 10) : d
      return `${w} ${dShort}`
    }
    if (lang === 'ja') {
      if (distanceM <= 5) return word
      // 12자 이상 긴 어휘(ロータリー·横断歩道 등) + km·ft/mi 거리는 156px 를 넘겨 거리를 뺀다(다이얼 숫자와 함께 본다)
      if (longWord && (d.includes('km') || imperial)) return word
      return `${word} ${d}`
    }
    if (isZh && [...word].length >= 5 && (d.includes('km') || imperial)) return word // 行人穿越道 2.5km → 160px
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
    // 안경 방향 열 156px 예산 — "Turn right in 50m" 는 그대로, 3자리 m·km·긴 어휘는 "Turn right 120m" / "Sharp right 1.2km" 로 줄인다.
    if (word === 'Roundabout') return word // 거리는 다이얼 숫자와 함께 본다
    const enWord = type === 'uturn' ? 'U-turn' : word
    // v0.7.1 F-06 — 긴 어휘(Sharp right 등) + km 는 정수 km 로, en-US 긴 어휘의 ft 는 mi 로 줄여 156px 안에 넣는다
    const dShort = d.endsWith('km')
      ? enWord.length > 6 && enWord !== 'Turn right' && enWord !== 'Turn left'
        ? `${Math.max(1, Math.round(distanceM / 1000))}km`
        : kmText(Math.round((distanceM / 1000) * 10) / 10)
      : imperial && enWord.length > 6 && enWord !== 'Turn right' && enWord !== 'Turn left' && distanceM * 3.28084 >= 150
        ? `${(distanceM / 1609.344).toFixed(1)}mi`
        : d
    return (enWord === 'Turn right' || enWord === 'Turn left') && dShort.length <= 3 ? `${enWord} in ${dShort}` : `${enWord} ${dShort}`
  }
  if (isZh) return `${d}${lang === 'zh-Hans' ? '后' : '後'}${word}` // 156px 예산: `50m后右转` / `50m後右轉`
  if (lang === 'ja' && type === 'uturn') return `${word} ${d}` // 156px 예산
  if (lang === 'ja' && longWord && d.includes('km')) return `${word} ${d}` // 10자 이하 어휘는 공백형
  return lang === 'ja' && d.includes('km') ? `${d}先${word}` : `${d}先を${word}`
}

export function instructionFor(type: ManeuverType, distanceM: number, imperial = false): LocalizedText {
  return {
    ko: approachInstruction(type, distanceM, 'ko', imperial),
    en: approachInstruction(type, distanceM, 'en', imperial),
    ja: approachInstruction(type, distanceM, 'ja', imperial),
    'zh-Hans': approachInstruction(type, distanceM, 'zh-Hans', imperial),
    'zh-Hant': approachInstruction(type, distanceM, 'zh-Hant', imperial),
  }
}

/** v0.5.4 UX-15·16 — 안경 방향 열 156px 를 넘지 않는 2줄 지침(방향 어휘 / 거리 구문) */
export interface ApproachParts {
  /** 1줄: 방향 어휘(`우회전` · `Sharp right` · `右折`) — 156px 이내 */
  dir: string
  /** 2줄: 거리 구문(`50m 후` · `In 50m` · `50m先` · `곧` · `Soon` · `まもなく`) — 없으면 빈 문자열 */
  dist: string
}

/** v1.0.0(#8) — `곧 ○○` 5개 국어 어휘(회전 임박 30m 이내) — 음성·시험·문구 공용 */
export function soonWord(type: ManeuverType, lang: Lang3): string {
  const base: ManeuverType = type === 'depart' ? 'straight' : type
  const word = MANEUVER_WORDS[base]?.[lang] ?? MANEUVER_WORDS.unknown[lang]
  const isZh = lang === 'zh-Hans' || lang === 'zh-Hant'
  if (lang === 'ko') {
    const short =
      base === 'slight_left' ? '왼쪽' : base === 'slight_right' ? '오른쪽' : base === 'sharp_left' ? '급좌회전' : base === 'sharp_right' ? '급우회전' : base === 'uturn' ? '유턴' : word
    return `곧 ${short}`
  }
  if (lang === 'en') return `${base === 'uturn' ? 'U-turn' : word} soon`
  if (isZh) return `${lang === 'zh-Hans' ? '即将' : '即將'}${word}`
  return `まもなく${word}`
}

/**
 * v1.1.0 — `○○ 준비` 5개 국어 어휘(TTC prepare 단계 — 곧과 여기서 사이) — 시험·문구 공용.
 *  156px 예산 안으로 짧게: ko `우회전 준비` · en `Prepare right` · ja `右折準備` · zh `准备右转`.
 */
export function prepareWord(type: ManeuverType, lang: Lang3): string {
  const base: ManeuverType = type === 'depart' ? 'straight' : type
  const word = MANEUVER_WORDS[base]?.[lang] ?? MANEUVER_WORDS.unknown[lang]
  const isZh = lang === 'zh-Hans' || lang === 'zh-Hant'
  if (lang === 'ko') {
    const short =
      base === 'slight_left' ? '왼쪽' : base === 'slight_right' ? '오른쪽' : base === 'sharp_left' ? '급좌회전' : base === 'sharp_right' ? '급우회전' : base === 'uturn' ? '유턴' : word
    return `${short} 준비`
  }
  if (lang === 'en') {
    if (base === 'right') return 'Prepare right'
    if (base === 'left') return 'Prepare left'
    if (base === 'uturn') return 'Prepare U-turn'
    return word
  }
  if (isZh) return `${lang === 'zh-Hans' ? '准备' : '準備'}${word}`
  return `${word}準備`
}

/**
 * v1.0.0(#8) — 단계형 회전 거리 표기: ≥100m 10m · 30~100m 5m · 10~30m 2m · <10m 1m.
 *  10m 미만은 1m 단위 정수(행동 문구는 approachParts 가 here/imminent 로 처리).
 */
export function formatTurnDistance(distanceM: number, imperial = false): string {
  if (!Number.isFinite(distanceM) || distanceM <= 0) return '0m'
  if (imperial) {
    const feet = distanceM * 3.28084
    if (feet < 1000) {
      const step = distanceM >= 30 ? 10 : distanceM >= 10 ? 5 : 5
      return `${Math.max(step, Math.round(feet / step) * step)} ft`
    }
    const miles = feet / 5280
    return `${miles < 10 ? miles.toFixed(1) : Math.round(miles)} mi`
  }
  if (distanceM >= 1000) return kmText(distanceM / 1000)
  if (distanceM >= 100) {
    const rounded = Math.round(distanceM / 10) * 10
    if (rounded >= 1000) return '1km'
    return `${rounded}m`
  }
  if (distanceM >= 30) return `${Math.round(distanceM / 5) * 5}m`
  if (distanceM >= 10) return `${Math.round(distanceM / 2) * 2}m`
  return `${Math.max(1, Math.round(distanceM))}m`
}

/**
 * 2줄 회전 지침 — 방향과 거리를 분리해 핵심 지시가 156px 에서 잘리지 않게 한다.
 *  - 도착: dir=arriveWord, dist=''
 *  - 알 수 없는 코드: dir=`경로 확인`, dist=''
 *  - 직진형(직진·회전교차로·계단·횡단보도): dir=어휘, dist=거리 구문(≤5m 이면 없음)
 *  - 회전류: v0.7.1 F-10 — phase==='here' 이면 `여기서 ○○`(거리 구문 없음). 그 외 ≤30m `곧`, 그 밖 거리 구문.
 *  v1.0.0(#8) — 거리 구문은 단계형(formatTurnDistance: 100/30/10m 경계 · <10m 1m).
 */
export function approachParts(
  type: ManeuverType,
  distanceM: number,
  lang: Lang3,
  phase: ApproachPhase = 'approach',
  imperial = false,
  /** v1.1.0 TTC 회전 단계 — null/undefined 면 v1.0.0 거리 기반 그대로 */
  ttcStage: 'straight' | 'soon' | 'prepare' | 'now' | null = null,
): ApproachParts {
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
    return { dir, dist: distPhrase(formatTurnDistance(distanceM, imperial)) }
  }
  // v0.7.1 F-10 — 행동 단계(표시 숫자와 분리): 신뢰도 양호·신선할 때만 here
  if (phase === 'here' && Number.isFinite(distanceM)) {
    return { dir: hereWord(type, lang), dist: '' }
  }
  // v1.1.0 — TTC 단계(시간 기준): prepare=`○○ 준비` · soon/now=`곧`(now 의 `여기서` 는 위 here 게이트가 맡는다)
  if (ttcStage === 'prepare' && Number.isFinite(distanceM)) {
    return { dir: prepareWord(type, lang), dist: '' }
  }
  if (ttcStage === 'soon' || ttcStage === 'now') {
    const soon = lang === 'ko' ? '곧' : lang === 'en' ? 'Soon' : isZh ? (lang === 'zh-Hans' ? '即将' : '即將') : 'まもなく'
    return { dir: word, dist: soon }
  }
  // v0.7.0 — 직전 회전: `곧 우회전`(≤30m, v1.0.0) — 단계형 숫자 + 표현
  if (ttcStage == null && distanceM <= MANEUVER_IMMINENT_M) {
    const soon = lang === 'ko' ? '곧' : lang === 'en' ? 'Soon' : isZh ? (lang === 'zh-Hans' ? '即将' : '即將') : 'まもなく'
    return { dir: word, dist: soon }
  }
  return { dir: word, dist: distPhrase(formatTurnDistance(distanceM, imperial)) }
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
