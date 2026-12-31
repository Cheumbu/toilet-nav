/**
 * 안경 화면 문구·레이아웃 모델(순수 함수) — 목록·상세·이동·메시지·로딩. v0.3.0 B안.
 *
 * 표기 규칙(공개 전 감사 반영 유지):
 *  - 운영 상태는 "운영시간상 열림/닫힘/미확인" — 공개 일정 계산값이며 실시간 개방 확인이 아니다.
 *  - 휠체어 limited 는 yes 와 구분해 "휠체어 제한 이용".
 *  - 요금 null → "요금 미확인", access=customers → "고객 전용", access 미확인 → "이용 조건 미확인".
 *  - 상세 화면에 데이터 출처(© OpenStreetMap contributors (ODbL), 서울이면 KOGL 제1유형)를 표시한다.
 *  - 방향 기준(진행 방향 vs 북쪽 기준)을 이동 화면에 명시한다. 약도 고지(`약도 · 안내 아님`) 유지 — C안(도로선 꺾기 추정) 금지.
 *
 * v0.3.0 B안:
 *  - 실측 폭(한글 18px · 줄높이 27px) 줄바꿈 — 26단위 강제 절단 가드 제거(measured=false 로 롤백 가능).
 *  - 이동 화면: 1줄 상대 8구간 어휘 / 2줄 상태 / 3줄 기준 라벨 + 거리 숫자 + 진행 막대.
 *  - 상세: 카드(이름 + 방향/거리/상태) + 본문 ≤3줄 + 구분선 + 출처 ≤2줄 + 힌트(y=252 tc1) = 텍스트 8줄 이내(스크롤 없음).
 *  - 목록: 헤더 + 구분선 + 5줄 + 힌트(y=252 tc1).
 * v0.5.1 — 힌트 문구는 제스처 계약 v1(탭=핵심 행동 · 더블탭=뒤로 · 탭 후 길게=OS 메뉴) 기준으로 짧게 유지한다.
 *  - 상세 힌트 `탭: 이동 · 더블탭: 뒤로`, 이동 직선·키 있음 `탭: 경로 탐색`, 키 없음 `탭: 키 안내`, 경로 탐색 `탭: 재탐색`.
 */
import type { DisplayFacility } from '../core/dedupe.ts'
import type { NearbyFacility } from '../core/pack.ts'
import {
  arrivalState,
  arrow16Index,
  cardinalKey,
  directionArrow,
  formatDistance,
  normalizeDeg,
  relativeKey,
  type ArrivalState,
  type RelativeKey,
} from '../core/geo.ts'
import { evaluateOpeningHours, formatClockInZone, type OpeningEvaluation } from '../core/opening-hours.ts'
import { glassesLanguage, t, type MessageKey } from '../i18n/index.ts'
import { MOVE_START_PROGRESS_MIN_M, PROGRESS_BAR_CELLS } from '../config.ts'
import { fitLinePx, fitTextPx, LINE_HEIGHT, textWidthPx, wrapTextPx } from './metrics.ts'
import { displayWidthUnits, fitBytes, fitText, utf8ByteLength, wrapText } from './text-guard.ts'
import type { MessageAction } from './location-guide.ts'
import { approachParts, formatTurnDistance, prepareWord, soonWord, hereWord, maneuverWord } from '../core/routing/maneuver.ts'
import type { ManeuverType } from '../core/routing/types.ts'
import type { SpeedProfileId, TtcStage } from '../core/navigation/speed-profile.ts'
import type { ManeuverPhase } from '../core/navigation/engine.ts'

export type DisplayEntry = NearbyFacility<DisplayFacility>

export interface ViewOpts {
  lang: string
  now?: Date
  imperial?: boolean
  /** true 일 때만 headingDeg 를 상대 방위(진행 방향 기준)로 사용한다 — 아니면 절대 방위(북쪽 고정). */
  headingFresh?: boolean
  headingDeg?: number | null
  accuracyM?: number
  /** 이동 화면 진행 막대 기준 — 이동을 시작한 시점의 남은 거리(m) */
  startDistanceM?: number | null
  /** 직전 화살표 16방향 인덱스(히스테리시스 5°) */
  prevArrowIndex?: number | null
  /** 실측 폭 레이아웃(기본 true). false → v0.2.1 26단위 가드 롤백 */
  measured?: boolean
  /** v0.5.0 — 이 위치에 간선 도로 약도 데이터가 없음(해외·roads 실패): `도로 약도 없음 · 직선 안내` 표기 */
  noRoads?: boolean
  /** v0.7.0 — NavigationSnapshot 표시값 공유: 표시 거리(m)·`~` 접두·도착 상태·상태 문구 덮어쓰기 */
  displayedDistanceM?: number | null
  approx?: boolean
  /** v1.0.0(#12) — arrivalV2 단계(entrance·checking 포함)도 받는다 */
  arrivalOverride?: ArrivalState | 'entrance' | 'checking' | null
  stateOverride?: string | null
  /** v0.9.4 — 절충안: 목록·상세가 지금 세션의 마지막 픽스를 기준으로 표시되고 있다(`마지막 위치 기준`) */
  staleLastFix?: boolean
}

// ------------------------------------------------------------------ 공통 상수 (576×288 · 줄높이 27px)

export const SCREEN_WIDTH = 576
export const SCREEN_HEIGHT = 288
/** 목록 5줄 */
export const LIST_MAX_ROWS = 5
/** 목록 한 줄 글자 폭 예산(px) — 리스트 컨테이너 padding 4·테두리 안쪽 */
export const LIST_ROW_TEXT_PX = 560
/** 상세 카드 안쪽 글자 폭(px) — 카드 테두리·padding 6 */
export const DETAIL_CARD_TEXT_PX = 552
/** 상세 본문·출처·힌트 글자 폭(px) */
export const DETAIL_TEXT_PX = 560
/** 상세 본문 최대 줄 수 — 카드 2 + 본문 3 + 출처 2 + 힌트 1 = 텍스트 8줄 */
export const DETAIL_BODY_LINES = 3
/** 상세 텍스트 줄 예산(구분선 제외) */
export const DETAIL_TEXT_LINE_BUDGET = 8
/** 이동 화면 방향 열 폭(px) — x=132..288 */
export const MOVE_DIR_WIDTH_PX = 156
/** 이동 화면 하단·상태 글자 폭(px) */
export const MOVE_TEXT_PX = 572

export function viewLang(opts: ViewOpts) {
  return glassesLanguage(opts.lang)
}

function isMeasured(opts: ViewOpts): boolean {
  return opts.measured !== false
}

export function evaluationOf(f: DisplayFacility, now: Date = new Date()): OpeningEvaluation {
  return evaluateOpeningHours(f.opening_hours, now, f.timezone)
}

/** access=private/no 시설은 공공 검색에서 기본 제외한다. */
export function isExcludedAccess(f: Pick<DisplayFacility, 'access'>): boolean {
  const a = (f.access ?? '').toLowerCase()
  return a === 'private' || a === 'no'
}

export function shortStatus(lang: string, ev: OpeningEvaluation): string {
  const l = glassesLanguage(lang)
  if (ev.status === 'open') return t(l, 'statusOpen')
  if (ev.status === 'closed') return t(l, 'statusClosed')
  return t(l, 'statusUnknown')
}

export function detailStatusText(lang: string, ev: OpeningEvaluation, timezone?: string | null): string {
  const l = glassesLanguage(lang)
  if (ev.status === 'unknown') return t(l, 'statusUnknownDetail')
  const base = ev.status === 'open' ? t(l, 'statusOpenDetail') : t(l, 'statusClosedDetail')
  if (!ev.nextChange) return base
  const time = formatClockInZone(ev.nextChange.at, timezone)
  if (ev.status === 'open' && ev.nextChange.status === 'closed') return `${base} · ${t(l, 'closesAt', { time })}`
  if (ev.status === 'closed' && ev.nextChange.status === 'open') return `${base} · ${t(l, 'opensAt', { time })}`
  return base
}

/** 상세 태그 — 요금(무료/유료/미확인) → 휠체어(가능/제한 이용) → 기저귀 → 이용 구분(공공/고객 전용/미확인) */
export function facilityTags(f: DisplayFacility, lang: string): string[] {
  const l = glassesLanguage(lang)
  const out: string[] = []
  const fee = (f.fee ?? '').toLowerCase()
  if (fee === 'no' || fee === 'free' || fee === '0') out.push(t(l, 'tagFree'))
  else if (fee === 'yes' || fee === 'paid') out.push(t(l, 'tagPaid'))
  else out.push(t(l, 'tagFeeUnknown'))
  const wc = (f.wheelchair ?? '').toLowerCase()
  if (wc === 'yes') out.push(t(l, 'tagWheelchair'))
  else if (wc === 'limited') out.push(t(l, 'tagWheelchairLimited'))
  if ((f.changing_table ?? '').toLowerCase() === 'yes') out.push(t(l, 'tagChangingTable'))
  const access = (f.access ?? '').toLowerCase()
  if (!access) out.push(t(l, 'tagAccessUnknown'))
  else if (['yes', 'public', 'permissive', 'destination'].includes(access)) out.push(t(l, 'tagPublicAccess'))
  else out.push(t(l, 'tagCustomers'))
  return out
}

/** 목록 행 태그 후보 — 무료/유료 → 휠체어 → 기저귀 순. 미확인 태그는 붙이지 않는다. */
export function listTagCandidates(f: DisplayFacility, lang: string): string[] {
  const l = glassesLanguage(lang)
  const out: string[] = []
  const fee = (f.fee ?? '').toLowerCase()
  if (fee === 'no' || fee === 'free' || fee === '0') out.push(t(l, 'tagFree'))
  else if (fee === 'yes' || fee === 'paid') out.push(t(l, 'tagPaid'))
  const wc = (f.wheelchair ?? '').toLowerCase()
  if (wc === 'yes') out.push(t(l, 'tagWheelchair'))
  else if (wc === 'limited') out.push(t(l, 'tagWheelchairLimitedShort'))
  if ((f.changing_table ?? '').toLowerCase() === 'yes') out.push(t(l, 'tagChangingTable'))
  return out
}

export function listTag(f: DisplayFacility, lang: string): string | null {
  return listTagCandidates(f, lang)[0] ?? null
}

function distanceText(entry: NearbyFacility, opts: ViewOpts): string {
  const dist = opts.displayedDistanceM != null && Number.isFinite(opts.displayedDistanceM) ? opts.displayedDistanceM : entry.distanceM
  const acc = opts.approx ? Math.max(opts.accuracyM ?? 0, 50) : (opts.accuracyM ?? 0)
  return formatDistance(dist, { imperial: opts.imperial, accuracyM: acc })
}

/** 목록 한 줄 — v0.5.4: `25m · 시설명 · 열림 · 무료` (거리 → 이름 → 상태/태그).
 *  - 이름은 거리·상태(첫 태그 포함) 자리를 먼저 예약한 뒤 남은 폭에서 축약한다(실측 폭).
 *  - 이름이 없으면 \`이름 없는 화장실\` 표기를 쓰고 남은 폭에서 축약한다. */
export function listRow(entry: DisplayEntry, opts: ViewOpts): string {
  const lang = viewLang(opts)
  const now = opts.now ?? new Date()
  const ev = evaluationOf(entry.facility, now)
  const dist = distanceText(entry, opts)
  const measured = isMeasured(opts)
  const sep = ' · '
  const statusText =
    ev.status === 'closed' && ev.nextChange?.status === 'open'
      ? `${shortStatus(lang, ev)} ${t(lang, 'opensAt', { time: formatClockInZone(ev.nextChange.at, entry.facility.timezone) })}`
      : shortStatus(lang, ev)
  const tags = listTagCandidates(entry.facility, lang)
  if (!measured) {
    // v0.2.1 26단위 가드(롤백)
    const base = `${dist}${sep}${statusText}`
    for (const tag of tags) {
      const full = `${base}${sep}${tag}`
      if (displayWidthUnits(full) <= 26) return full
    }
    return displayWidthUnits(base) <= 26 ? base : fitText(base, 26)
  }
  const budget = LIST_ROW_TEXT_PX
  const sepW = textWidthPx(sep)
  const distW = textWidthPx(dist)
  const minNamePx = 72 // 이름에 최소한 남기는 폭(한글 4자)
  const tails = [...tags.map((tag) => `${statusText}${sep}${tag}`), statusText]
  let tail = statusText
  for (const cand of tails) {
    if (distW + sepW + minNamePx + sepW + textWidthPx(cand) <= budget) {
      tail = cand
      break
    }
  }
  const nameBudget = Math.max(minNamePx, budget - distW - sepW * 2 - textWidthPx(tail))
  // SDK 목록 항목 이름 상한 63 UTF-8바이트 — 남는 바이트 안에서도 이름을 축약한다
  const byteBudget = Math.max(4, 63 - utf8ByteLength(dist) - utf8ByteLength(sep) * 2 - utf8ByteLength(tail))
  let name = fitTextPx(facilityName(entry.facility, lang), nameBudget)
  if (utf8ByteLength(name) > byteBudget) name = fitBytes(name, byteBudget)
  return `${dist}${sep}${name}${sep}${tail}`
}

/** 목록 행(기본 5줄) */
export function buildListRows(entries: DisplayEntry[], opts: ViewOpts, maxRows = LIST_MAX_ROWS): string[] {
  return entries.slice(0, maxRows).map((e) => listRow(e, opts))
}

/** 화살표 기준 짧은 라벨 — '진행 방향' / '북쪽 기준' */
export function basisShort(opts: ViewOpts): string {
  return opts.headingFresh ? t(viewLang(opts), 'basisHeading') : t(viewLang(opts), 'basisNorth')
}

/** 화면 제목용 이름 — 이름 없는 시설은 앱 이름이 아니라 구분되는 표기를 쓴다 */
export function facilityName(f: DisplayFacility, lang: string): string {
  return f.name?.trim() ? f.name : t(glassesLanguage(lang), 'unnamedFacility')
}

// ------------------------------------------------------------------ 목록

export interface ListView {
  header: string
  separator: string
  rows: string[]
  listHeight: number
  hint: string
}

export const LIST_HEADER_H = LINE_HEIGHT // 27
export const LIST_SEP_Y = LINE_HEIGHT // 27
export const LIST_Y = 48
export const LIST_ROW_H = 40
export const LIST_HINT_Y = 260

/** 목록 화면: 헤더(`가까운 화장실`) · 구분선 `─`×28 · 5줄 · 하단 힌트 */
export function buildListView(entries: DisplayEntry[], opts: ViewOpts): ListView {
  const lang = viewLang(opts)
  const rows = buildListRows(entries, opts, LIST_MAX_ROWS)
  return {
    header: fitLinePx(t(lang, 'listTitle'), 560),
    separator: '─'.repeat(28),
    rows,
    listHeight: Math.max(1, rows.length) * LIST_ROW_H,
    hint: fitLinePx(t(lang, 'hintList'), 560),
  }
}

// ------------------------------------------------------------------ 상세

export interface DetailView {
  cardTitle: string
  cardDir: string
  body: string[]
  credit: string[]
  hint: string
  /** 구분선 제외 텍스트 줄 수(≤ 8) */
  textLines: number
}

/**
 * 상세 화면 모델 — 실측 폭(한글 18px·줄높이 27px) 줄바꿈.
 * 카드 2줄(이름 / 방향·거리·상태) + 본문 ≤3줄(v0.5.4 순서: 상태 → 운영시간 → 태그) + 출처 ≤2줄 + 힌트 1줄 = 텍스트 8줄 이내.
 */
export function buildDetailView(entry: DisplayEntry, opts: ViewOpts): DetailView {
  const lang = viewLang(opts)
  const f = entry.facility
  const now = opts.now ?? new Date()
  const ev = evaluationOf(f, now)
  const measured = isMeasured(opts)
  const wrap = (s: string, maxPx: number) => (measured ? wrapTextPx(s, maxPx) : wrapText(s, 26))
  const fitL = (s: string, maxPx: number) => (measured ? fitLinePx(s, maxPx) : fitText(s, 26))

  const arrow = directionArrow(entry.bearingDeg, null) // 상세는 절대 방위(북쪽 기준) 화살표 + 절대 8방위
  const cardinal = t(lang, `direction${cardinalKey(entry.bearingDeg)}`)
  const cardTitle = fitL(facilityName(f, lang), DETAIL_CARD_TEXT_PX)
  const cardDir = fitL(`${arrow} ${distanceText(entry, opts)} · ${cardinal} · ${shortStatus(lang, ev)}`, DETAIL_CARD_TEXT_PX)

  const rawBody: string[] = []
  // v0.5.4 UX-11 — 중요 정보 우선순위: 상태 → 운영시간 → 태그
  const hoursLine = `${t(lang, 'detailHours')}: ${f.opening_hours ?? t(lang, 'noData')}`
  for (const part of [detailStatusText(lang, ev, f.timezone), hoursLine, facilityTags(f, lang).join(' · ')]) {
    for (const line of wrap(part, DETAIL_TEXT_PX)) rawBody.push(line)
  }
  let body = rawBody
  if (body.length > DETAIL_BODY_LINES) {
    body = body.slice(0, DETAIL_BODY_LINES)
    const last = body[DETAIL_BODY_LINES - 1] ?? ''
    body[DETAIL_BODY_LINES - 1] = measured ? fitTextPx(`${last}…`, DETAIL_TEXT_PX) : fitText(`${last}…`, 26)
  }

  const credit: string[] = [fitL(t(lang, 'attributionOsm'), DETAIL_TEXT_PX)]
  if (f.sourceBadge === 'seoul-detail') credit.push(fitL(t(lang, 'creditSeoul'), DETAIL_TEXT_PX))
  // v0.9.4 — 마지막 위치 기준이면 상세에서도 그 사실을 숨기지 않는다(힌트 줄 앞에 배지 병기 — 552px 안에 들어간다)
  const hintRaw = opts.staleLastFix
    ? `${t(lang, 'lastLocationBadge')} · ${t(lang, 'hintDetail')}`
    : t(lang, 'hintDetail')
  const hint = fitL(hintRaw, DETAIL_TEXT_PX)

  return {
    cardTitle,
    cardDir,
    body,
    credit: credit.slice(0, 2),
    hint,
    textLines: 2 + body.length + Math.min(2, credit.length) + 1,
  }
}

// ------------------------------------------------------------------ 이동

export interface MoveHeader {
  /** 1줄: 상대 8구간 어휘(진행 방향 기준) 또는 절대 8방위 / 도착 시 `도착` */
  word: string
  /** 2줄: 상태(`이동 중` · `곧 도착 · 주변 확인` · `주변 확인`) */
  state: string
  /** 3줄: 기준 라벨(`진행 방향` / `북쪽 기준`) */
  basis: string
  basisKind: 'heading' | 'north'
  /** 화살표 16방향 인덱스(0=위, 22.5° 간격) — 다이얼 이미지 방향 */
  arrowIndex16: number
  /** 화살표가 가리키는 상대 방향(도) = arrowIndex16 × 22.5 */
  arrowDeg: number
  /** 다이얼 하단 거리 숫자(`25m`, `~45m`, `1.2 km`). 도착이면 빈 문자열 */
  distanceText: string
  /** 방향 어휘 키(`relAhead` … 또는 `directionSW`) */
  wordKey: MessageKey
  /** v1.0.0(#12) — arrivalV2 단계(entrance·checking) 포함 */
  arrival: ArrivalState | 'entrance' | 'checking'
  arrived: boolean
}

/** 상대 8구간 키 → 메시지 키 (ahead → relAhead) */
export function relativeMessageKey(key: RelativeKey): MessageKey {
  const k = `rel${key.charAt(0).toUpperCase()}${key.slice(1)}`
  return k as MessageKey
}

/**
 * 이동 화면 헤더(방향 열) — 화살표·약도·방향 문구는 **같은 heading 스냅샷**(opts.headingDeg, 신선할 때만)을 쓴다.
 * heading 이 없거나 만료되면 절대 8방위 + `북쪽 기준`(north-up).
 */
export function buildMoveHeader(entry: DisplayEntry, opts: ViewOpts): MoveHeader {
  const lang = viewLang(opts)
  const basisKind: 'heading' | 'north' = opts.headingFresh && opts.headingDeg != null && Number.isFinite(opts.headingDeg) ? 'heading' : 'north'
  const heading = basisKind === 'heading' ? (opts.headingDeg as number) : null
  const rel = heading != null ? normalizeDeg(entry.bearingDeg - heading) : normalizeDeg(entry.bearingDeg)
  const shownDist = opts.displayedDistanceM != null && Number.isFinite(opts.displayedDistanceM) ? opts.displayedDistanceM : entry.distanceM
  const st = opts.arrivalOverride ?? arrivalState(shownDist, opts.accuracyM ?? 0)
  const arrived = st === 'arrived'
  const idx = arrow16Index(rel, opts.prevArrowIndex ?? null)
  const wordKey: MessageKey = arrived
    ? 'arrivedWord'
    : basisKind === 'heading'
      ? relativeMessageKey(relativeKey(entry.bearingDeg, heading))
      : (`direction${cardinalKey(entry.bearingDeg)}` as MessageKey)
  const state = arrived ? t(lang, 'lookAround') : opts.stateOverride ? opts.stateOverride : arrivalLabel(st, lang)
  return {
    word: t(lang, wordKey),
    state,
    basis: basisKind === 'heading' ? t(lang, 'basisHeading') : t(lang, 'basisNorth'),
    basisKind,
    arrowIndex16: idx,
    arrowDeg: idx * 22.5,
    distanceText: arrived ? '' : distanceText(entry, opts),
    wordKey,
    arrival: st,
    arrived,
  }
}

export function arrivalLabel(state: ReturnType<typeof arrivalState> | string, lang: string): string {
  const l = glassesLanguage(lang)
  if (state === 'arrived') return t(l, 'arriveConfirm')
  // v1.0.0(#12 arrivalV2) — 30m 근처 · 15m 입구 확인 · 정확도 불량 확인 중
  if (state === 'entrance') return t(l, 'arriveEntrance')
  if (state === 'checking') return t(l, 'arriveChecking')
  if (state === 'near') return t(l, 'nearConfirm')
  return t(l, 'approaching')
}

/**
 * v0.7.1 #55093 — 약도 1줄 범례(5개 국어). 실제 그려진 기호와 정확히 맞춘다:
 *  ㆍ`arrow=true`(신선한 heading·heading-up) → 채워진 화살촉 `▲` / `false`(north-up) → 이중 링+중심점 `◎`
 *  ㆍ화장실은 항상 `[WC]` 배지 · `route=true`(도보 경로 모드)면 `굵은 선=경로` 를 덧붙인다.
 */
export function mapLegendText(lang: string, opts: { arrow: boolean; route: boolean }): string {
  const l = glassesLanguage(lang)
  const symbol = opts.arrow ? '▲' : '◎'
  const base = `${symbol} ${t(l, 'legendYou')} · [WC] ${t(l, 'legendToilet')}`
  return opts.route ? `${base} · ${t(l, 'legendBoldRoute')}` : base
}

/** 진행 막대 — 이동 시작 거리 대비 남은 비율(█ 채움 / ▁ 빈칸, SDK 미지원 ░▓ 금지). 없으면 null */
export function progressLine(entry: DisplayEntry, opts: ViewOpts): string | null {
  const lang = viewLang(opts)
  const start = opts.startDistanceM
  if (start == null || !Number.isFinite(start) || start < MOVE_START_PROGRESS_MIN_M) return null
  const shownDist = opts.displayedDistanceM != null && Number.isFinite(opts.displayedDistanceM) ? opts.displayedDistanceM : entry.distanceM
  if (arrivalState(shownDist, opts.accuracyM ?? 0) === 'arrived') return null
  if (opts.arrivalOverride === 'arrived') return null
  if (!Number.isFinite(shownDist)) return null
  const frac = Math.max(0, Math.min(1, shownDist / start))
  const cells = PROGRESS_BAR_CELLS
  const filled = Math.max(1, Math.min(cells, Math.round(frac * cells)))
  return `${t(lang, 'progressTo')} ${'█'.repeat(filled)}${'▁'.repeat(cells - filled)}`
}

export interface MoveBody {
  name: string
  status: string
  /** 진행 막대 줄(선택) — 없으면 null */
  progress: string | null
  disclaimer: string
  hint: string
}

/** 이동 화면 하단: 시설 이름 · 운영시간 상태 · 진행 막대 · 약도 고지 · 조작 힌트 */
export function buildMoveBody(entry: DisplayEntry, opts: ViewOpts): MoveBody {
  const lang = viewLang(opts)
  const now = opts.now ?? new Date()
  const ev = evaluationOf(entry.facility, now)
  return {
    name: fitLinePx(facilityName(entry.facility, lang), MOVE_TEXT_PX),
    status: fitLinePx(detailStatusText(lang, ev, entry.facility.timezone), MOVE_TEXT_PX),
    progress: progressLine(entry, opts),
    disclaimer: fitLinePx(t(lang, opts.noRoads ? 'sketchDisclaimerNoRoads' : 'sketchDisclaimer'), MOVE_TEXT_PX),
    hint: fitLinePx(t(lang, 'hintMove'), MOVE_TEXT_PX),
  }
}

/** v0.2.1 호환(플래그 largeArrow=false) — 이동 화면 하단 문구 묶음: 이름 · 약도 고지 · 조작 안내 */
export function buildMoveFooter(entry: DisplayEntry, opts: ViewOpts): string[] {
  const lang = viewLang(opts)
  return [
    fitLinePx(facilityName(entry.facility, lang), MOVE_TEXT_PX),
    fitLinePx(t(lang, opts.noRoads ? 'sketchDisclaimerNoRoads' : 'sketchDisclaimer'), MOVE_TEXT_PX),
    t(lang, 'hintMove'),
  ]
}

/** v0.2.1 호환(플래그 largeArrow=false) — 이동 화면 헤더 두 줄 */
export function buildMoveHeaderLegacy(entry: DisplayEntry, opts: ViewOpts): { arrow: string; top: string; sub: string; arrival: ArrivalState; arrived: boolean } {
  const lang = viewLang(opts)
  const now = opts.now ?? new Date()
  const ev = evaluationOf(entry.facility, now)
  const arrow = directionArrow(entry.bearingDeg, opts.headingFresh ? opts.headingDeg ?? null : null)
  const st = arrivalState(entry.distanceM, opts.accuracyM ?? 0)
  const top = `${arrow} ${distanceText(entry, opts)} · ${basisShort(opts)}`
  const sub = st === 'approach' ? `${t(lang, `direction${cardinalKey(entry.bearingDeg)}`)} · ${shortStatus(lang, ev)}` : arrivalLabel(st, lang)
  return { arrow, top, sub, arrival: st, arrived: st !== 'approach' }
}

// ------------------------------------------------------------------ 메시지 · 로딩

export interface MessageView {
  title: string
  sub: string
  /** v0.5.4 — 카드 안 다음 행동 한 줄(`탭하면 5km까지 찾아봐요` · `탭하면 다시 시도해요`), 없으면 '' */
  action: string
}

export const MESSAGE_CARD_TEXT_PX = 500

/** 메시지 카드: 제목(한 줄) + 다음 행동(한 줄, 선택) — 하단 힌트와 별도로 카드 안에 행동을 안내한다 */
export function buildMessageView(
  lang: string,
  main: MessageKey,
  sub: MessageKey | null,
  action: MessageAction | null = null,
): MessageView {
  const l = glassesLanguage(lang)
  const actionKey: MessageKey =
    action === 'expand' ? 'cardActionExpand'
    : action === 'location' ? 'cardActionLocation'
    : action === 'locating' ? 'cardActionLocating'
    : action === 'permission' ? 'cardActionPermission'
    : action === 'phoneFirst' ? 'cardActionPhoneFirst'
    : action === 'compass' ? 'cardActionCompass'
    : 'cardActionRetry'
  return {
    title: fitLinePx(t(l, main), MESSAGE_CARD_TEXT_PX),
    sub: sub ? fitLinePx(t(l, sub), MESSAGE_CARD_TEXT_PX) : '',
    action: action ? fitLinePx(t(l, actionKey), MESSAGE_CARD_TEXT_PX) : '',
  }
}

// ------------------------------------------------------------------ v0.9.4 절충안: `마지막 위치 기준` 목록 배지 · 상태 줄

export interface LastFixBadgeModel {
  /** 배지 문구(잘리지 않아야 함) */
  text: string
  /** 배지 테두리 상자(헤더 오른쪽 정렬) */
  x: number
  w: number
  /** 헤더 제목이 쓸 수 있는 폭(px) = 배지 왼쪽까지 */
  headerPx: number
}

/** 목록 헤더 오른쪽 `마지막 위치 기준` 배지 — 헤더 제목은 그 왼쪽 폭 안에서 줄인다 */
export const LIST_BADGE_H = 27
export const LIST_BADGE_PAD_X = 8
export const LIST_BADGE_GAP_PX = 12
export function buildLastLocationBadge(lang: string): LastFixBadgeModel {
  const l = glassesLanguage(lang)
  const raw = t(l, 'lastLocationBadge')
  const tw = textWidthPx(raw)
  const w = Math.min(320, tw + LIST_BADGE_PAD_X * 2)
  const x = Math.max(0, SCREEN_WIDTH - 6 - w)
  return { text: fitLinePx(raw, w - LIST_BADGE_PAD_X * 2), x, w, headerPx: Math.max(60, x - LIST_BADGE_GAP_PX) }
}

export interface LastFixStatusModel {
  text: string
  /** 가운데 정렬 컨테이너 */
  x: number
  w: number
}

/** 목록 하단 상태 줄 `위치 다시 잡는 중… 탭: 다시 시도` — 4줄 목록(y 48..208) 바로 아래 y=212 · 가운데 정렬 */
export const LIST_STALE_STATUS_Y = 212
export function buildLastLocationStatus(lang: string): LastFixStatusModel {
  const l = glassesLanguage(lang)
  const text = fitLinePx(t(l, 'lastLocationRetrying'), 560)
  const tw = textWidthPx(text)
  const w = Math.min(SCREEN_WIDTH, tw + 8)
  return { text, x: Math.max(0, Math.floor((SCREEN_WIDTH - tw) / 2)), w }
}

// ------------------------------------------------------------------ v0.5.3 로딩 화면 (1안 — 위치 핀 + 화장실 픽토그램 · 가운데 정렬)
//
// v0.5.3 — 로딩 화면을 확정 1안 디자인(`01-pin-wc-centered.png`)으로 교체한다:
//   [핀 아트 이미지] → 앱 이름 → 로딩 점 3개(● ○ ○ → ○ ● ○ → ○ ○ ●) → 권장 안내 2줄 → 하단 B+ 힌트.
//   모든 텍스트는 G2 실측 폭으로 x = floor((576 − textW) / 2) 를 잡아 **가운데 정렬**한다.
//   v0.5.2 확정 문구(안내 2줄 · 힌트)는 한 글자도 바꾸지 않는다.

/** 로딩 안내 한 줄의 글자 폭 예산(px) — 자동 줄바꿈으로 어절이 잘리지 않아야 한다 */
export const LOADING_NOTICE_MAX_PX = 560
/** 한 줄 텍스트 컨테이너에 주는 좌우 여유(px) — 실측 폭보다 넉넉하게 주어 자동 줄바꿈을 막는다 */
export const LOADING_NOTICE_PAD_PX = 8

/** v0.5.3 — 로딩 점 3개 순환 프레임(왼쪽 → 가운데 → 오른쪽). 세 프레임 모두 실측 폭이 같아 가운데 정렬이 흔들리지 않는다 */
export const LOADING_DOTS_FRAMES = ['● ○ ○', '○ ● ○', '○ ○ ●'] as const

/** v0.5.3 로딩 화면 세로 배치(px · 줄높이 27) — 목업 순서 그대로(핀 아트 → 앱 이름 → 점 → 안내 2줄 → 힌트) */
export const LOADING_TITLE_Y = 122
export const LOADING_DOTS_Y = 154
export const LOADING_NOTICE1_Y = 186
export const LOADING_NOTICE2_Y = 213
export const LOADING_HINT_Y = 252
export const LOADING_LINE_H = LINE_HEIGHT

export interface LoadingNoticeLine {
  /** 한 줄 텍스트(확정 문구, 앞뒤 공백 없음) */
  text: string
  /** 실측 글자 폭(px, G2 폰트 실측표) */
  textW: number
  /** 가운데 정렬용 컨테이너 x — floor((576 - textW) / 2) */
  x: number
  /** 컨테이너 폭(px) — textW + 여유 */
  w: number
}

/** 한 줄 문구를 실측 폭으로 잰 뒤 가운데 정렬용 컨테이너 x·w 를 잡는다 */
function loadingLine(raw: string): LoadingNoticeLine {
  const text = String(raw ?? '').replace(/\s+/g, ' ').trim()
  const textW = textWidthPx(text)
  const w = Math.min(SCREEN_WIDTH, textW + LOADING_NOTICE_PAD_PX)
  const x = Math.max(0, Math.floor((SCREEN_WIDTH - textW) / 2))
  return { text, textW, x, w }
}

/**
 * v0.5.2 확정 로딩 안내 — 2줄 문구를 **어절(단어) 단위 줄바꿈**으로 미리 나눈 그대로 쓰고,
 * 줄마다 실측 글자 폭으로 컨테이너 x 를 잡아 **가운데 정렬**한다(줄별 텍스트 컨테이너 2개).
 * 반환값의 `fits` 는 두 줄 모두 글자 폭 예산(560px) 안에 들어가고, 한 줄 자동 줄바꿈이 일어나지 않으며,
 * 어절 중간에서 끊기지 않았음을 뜻한다.
 */
export function buildLoadingNotice(lang: string): { lines: LoadingNoticeLine[]; fits: boolean } {
  const l = glassesLanguage(lang)
  const raw = [t(l, 'loadingNotice1'), t(l, 'loadingNotice2')]
  let fits = true
  const lines = raw.map((s) => {
    const line = loadingLine(String(s))
    if (line.textW > LOADING_NOTICE_MAX_PX || wrapTextPx(line.text, LOADING_NOTICE_MAX_PX).length !== 1) fits = false
    // 어절 중간에서 끊기지 않았는지 — 줄 끝·줄 시작에 공백이 없고, 공백 언어(en)는 두 줄을 이으면 한 문장이 된다
    if (line.text !== String(s ?? '').trim()) fits = false
    if (line.w > SCREEN_WIDTH || line.x < 0) fits = false
    return line
  })
  return { lines, fits }
}

export interface LoadingView {
  /** 앱 이름(가운데 정렬 · tc4) */
  title: LoadingNoticeLine
  /** 로딩 점 3개 — 이번 프레임(가운데 정렬 · tc3) */
  dots: LoadingNoticeLine
  /** v0.5.2 확정 2줄 권장 안내(가운데 정렬 · tc3) */
  notice: LoadingNoticeLine[]
  /** 하단 B+ 힌트(가운데 정렬 · y=252 · tc1) */
  hint: LoadingNoticeLine
  /** 모든 줄이 폭 예산 안에 들어가고 문구가 잘리지 않았는가 */
  fits: boolean
}

/**
 * v0.5.3 로딩 화면 모델(1안) — 앱 이름 · 로딩 점(프레임) · 안내 2줄 · 힌트를 모두 가운데 정렬로 잰다.
 * `dotFrame` 은 `LOADING_DOTS_FRAMES` 인덱스(범위 밖이면 나머지 연산으로 감싼다).
 * v0.7.1 F-16 — `showNotice=false` 면 오프라인 도로 팩 안내 2줄을 아낀다(첫 실행·팩 미설치·해외일 때만 표시).
 */
export function buildLoadingView(lang: string, dotFrame = 0, showNotice = true): LoadingView {
  const l = glassesLanguage(lang)
  const notice = showNotice ? buildLoadingNotice(lang) : { lines: [] as LoadingNoticeLine[], fits: true }
  const titleRaw = t(l, 'companionTitle')
  const hintRaw = t(l, 'hintLoading')
  const title = loadingLine(fitLinePx(titleRaw, LOADING_NOTICE_MAX_PX))
  const hint = loadingLine(fitLinePx(hintRaw, LOADING_NOTICE_MAX_PX))
  const n = LOADING_DOTS_FRAMES.length
  const frame = LOADING_DOTS_FRAMES[((Math.trunc(dotFrame) % n) + n) % n]
  const dots = loadingLine(frame)
  const fits =
    notice.fits &&
    title.text === titleRaw &&
    hint.text === hintRaw &&
    title.textW <= LOADING_NOTICE_MAX_PX &&
    hint.textW <= LOADING_NOTICE_MAX_PX &&
    dots.textW <= LOADING_NOTICE_MAX_PX
  return { title, dots, notice: notice.lines, hint, fits }
}

/** 상세 텍스트 줄 수(테스트·검증용) */
export function detailLineCount(view: DetailView): number {
  return 2 + view.body.length + view.credit.length + 1
}

// ------------------------------------------------------------------ v1.1.0(runUiV1) 속도 적응형 이동 화면
/** WALK: 기존 약도+안내 · FAST: 화살표 중심(방향 어휘 + 곧/준비 + 남은 초) · RUN: 큰 화살표 + 남은 초 + 거리 + 상태 줄 */
export type AdaptiveUiMode = 'walk' | 'fast' | 'run'

export interface AdaptiveMoveUi {
  mode: AdaptiveUiMode
  /** 방향 어휘(곧 우회전·우회전 준비·여기서 우회전 등) — 156px 예산으로 줄인 값 */
  dirWord: string
  /** 거리·단계 문구(곧/In 50m) — RUN 에서는 남은 초 문구 */
  dirDist: string
  /** RUN: `남은 8초`(5개 국어) — 그 외 null */
  secText: string | null
  /** RUN: 남은 초(올림, 최소 1) — 없으면 null */
  remainingSec: number | null
  /** FAST: bodyInfo 첫 줄 뒤에 덧붙일 ` · 남은 8초` 조각 — 없으면 null */
  statusAppend: string | null
  /** v1.1.0 — `여기서 ○○` 글자(거리·신뢰도 게이트 통과 시에만) */
  hereText: string | null
  /** v1.1.0 — `○○ 준비` 문구 */
  prepareText: string | null
}

/**
 * 속도 프로필별 이동 화면 문구 모델 — 순수 함수.
 *  · WALK(또는 runUiV1 OFF): v1.0.0 그대로(approachParts 거리/단계 문구).
 *  · FAST: 방향 어휘를 문장 앞세우고(`곧 우회전`/`우회전 준비`) 남은 초를 상태 줄에 덧붙인다(화살표 중심).
 *  · RUN: 156px 방향 열의 첫 줄을 `남은 초`로, 둘째 줄을 거리로 둔다 — 다이얼 큰 화살표와 함께 본다.
 *    실제 `여기서 ○○` 글자는 phase==='here'(경로 거리 ≤5m · 정확도 · 2 fix 일관성)일 때만 나온다.
 */
export function buildAdaptiveMoveUi(args: {
  lang: string
  profile: SpeedProfileId | null
  maneuverType: ManeuverType
  distanceM: number
  phase: ManeuverPhase
  ttcStage: TtcStage | null
  ttcSec: number | null
  imperial?: boolean
  enabled: boolean
}): AdaptiveMoveUi {
  const l = glassesLanguage(args.lang)
  const mode: AdaptiveUiMode = !args.enabled || !args.profile ? 'walk' : args.profile === 'RUN' ? 'run' : args.profile === 'FAST' ? 'fast' : 'walk'
  const stage = args.ttcStage && args.ttcStage !== 'uncertain' ? args.ttcStage : null
  const parts = approachParts(args.maneuverType, args.distanceM, l, args.phase, args.imperial === true, stage)
  const dirWord = fitLinePx(parts.dir, MOVE_DIR_WIDTH_PX)
  const dirDistBase = fitLinePx(parts.dist, MOVE_DIR_WIDTH_PX)
  const sec = typeof args.ttcSec === 'number' && Number.isFinite(args.ttcSec) ? Math.max(1, Math.ceil(args.ttcSec)) : null
  const secTextRaw = sec != null && mode !== 'walk' ? t(l, 'runSecLeft', { sec }) : null
  const secText = secTextRaw ? fitLinePx(secTextRaw, MOVE_DIR_WIDTH_PX) : null
  const base: AdaptiveMoveUi = {
    mode,
    dirWord,
    dirDist: dirDistBase,
    secText: null,
    remainingSec: sec,
    statusAppend: null,
    hereText: hereWord(args.maneuverType, l),
    prepareText: prepareWord(args.maneuverType, l),
  }
  if (mode === 'run') {
    // RUN — `남은 초`(둘째 줄) + 거리(다이얼 큰 숫자와 함께) · 방향 어휘는 첫 줄
    //  직진형·정지(ttc 없음)에는 남은 초가 없으므로 거리 문구를 그대로 보여 준다.
    return {
      ...base,
      dirDist: secText ?? dirDistBase,
      secText,
    }
  }
  if (mode === 'fast') {
    // FAST — 화살표 중심: 방향 어휘 + (곧/준비) · 상태 줄 끝에 남은 초
    return {
      ...base,
      dirWord: fitLinePx(parts.dir || maneuverWord(args.maneuverType, l), MOVE_DIR_WIDTH_PX),
      dirDist: dirDistBase,
      statusAppend: secText,
    }
  }
  return base
}
