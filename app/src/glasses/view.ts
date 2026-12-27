/**
 * 안경 화면 문구 포맷(순수 함수) — 목록·상세·이동 화면.
 *
 * 표기 규칙(공개 전 감사 반영):
 *  - 운영 상태는 "운영시간상 열림/닫힘/미확인" — 공개 일정 계산값이며 실시간 개방 확인이 아니다.
 *  - 휠체어 limited 는 yes 와 구분해 "휠체어 제한 이용".
 *  - 요금 null → "요금 미확인", access=customers → "고객 전용", access 미확인 → "이용 조건 미확인".
 *  - 상세 화면에 데이터 출처(© OpenStreetMap contributors (ODbL), 서울이면 KOGL 제1유형)를 표시한다.
 *  - 방위 화살표 기준(진행 방향 vs 북쪽 고정)을 이동 화면에 명시한다.
 */
import type { DisplayFacility } from '../core/dedupe.ts'
import type { NearbyFacility } from '../core/pack.ts'
import { arrivalState, cardinalKey, directionArrow, formatDistance } from '../core/geo.ts'
import { evaluateOpeningHours, formatClockInZone, type OpeningEvaluation } from '../core/opening-hours.ts'
import { glassesLanguage, t } from '../i18n/index.ts'
import { displayWidthUnits, fitText } from './text-guard.ts'

export type DisplayEntry = NearbyFacility<DisplayFacility>

export interface ViewOpts {
  lang: string
  now?: Date
  imperial?: boolean
  /** true 일 때만 headingDeg 를 상대 방위(진행 방향 기준)로 사용한다 — 아니면 절대 방위(북쪽 고정). */
  headingFresh?: boolean
  headingDeg?: number | null
  accuracyM?: number
}

export function viewLang(opts: ViewOpts) {
  return glassesLanguage(opts.lang)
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
  else if (access === 'customers') out.push(t(l, 'tagCustomers'))
  else out.push(t(l, 'tagCustomers'))
  return out
}

/** 목록 행 태그 후보 — 유료/무료 → 휠체어 → 기저귀 순. 미확인 태그는 붙이지 않는다. */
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
  return formatDistance(entry.distanceM, { imperial: opts.imperial, accuracyM: opts.accuracyM ?? 0 })
}

/** 목록 한 줄: `120m · 열림 · 무료` — 행 예산(26단위)에 들어가는 첫 태그만 붙이고, 안 들어가면 태그를 생략 */
export function listRow(entry: DisplayEntry, opts: ViewOpts): string {
  const lang = viewLang(opts)
  const now = opts.now ?? new Date()
  const ev = evaluationOf(entry.facility, now)
  const dist = distanceText(entry, opts)
  if (ev.status === 'closed' && ev.nextChange?.status === 'open') {
    const time = formatClockInZone(ev.nextChange.at, entry.facility.timezone)
    return fitText(`${dist} · ${shortStatus(lang, ev)} ${t(lang, 'opensAt', { time })}`, 26)
  }
  const base = `${dist} · ${shortStatus(lang, ev)}`
  for (const tag of listTagCandidates(entry.facility, lang)) {
    const full = `${base} · ${tag}`
    if (displayWidthUnits(full) <= 26) return full
  }
  return displayWidthUnits(base) <= 26 ? base : fitText(base, 26)
}

export function buildListRows(entries: DisplayEntry[], opts: ViewOpts, maxRows = 6): string[] {
  return entries.slice(0, maxRows).map((e) => listRow(e, opts))
}

/** 화살표 기준 짧은 라벨 — '진행 방향 기준' / '북쪽 기준' */
export function basisShort(opts: ViewOpts): string {
  return opts.headingFresh ? t(viewLang(opts), 'basisHeading') : t(viewLang(opts), 'basisNorth')
}

/** 화면 제목용 이름 — 이름 없는 시설은 앱 이름이 아니라 구분되는 표기를 쓴다 */
export function facilityName(f: DisplayFacility, lang: string): string {
  return f.name?.trim() ? f.name : t(glassesLanguage(lang), 'unnamedFacility')
}

/** 상세 화면 줄들(가드가 26단위로 줄바꿈 — fitText 로 잘라 내지 않는다; 999B 이내).
 * 순서: 이름 · 방향/거리/상태 · 운영시간상 상태 · 태그 · 운영시간 원문 · 출처(ODbL + 서울 KOGL) · 조작 안내
 */
export function buildDetailLines(entry: DisplayEntry, opts: ViewOpts): string[] {
  const lang = viewLang(opts)
  const f = entry.facility
  const now = opts.now ?? new Date()
  const ev = evaluationOf(f, now)
  const arrow = directionArrow(entry.bearingDeg, opts.headingFresh ? opts.headingDeg ?? null : null)
  const cardinal = t(lang, `direction${cardinalKey(entry.bearingDeg)}`)
  const lines: string[] = []
  lines.push(fitText(facilityName(f, lang), 26))
  lines.push(fitText(`${arrow} ${distanceText(entry, opts)} · ${cardinal} · ${shortStatus(lang, ev)}`, 26))
  lines.push(detailStatusText(lang, ev, f.timezone))
  lines.push(facilityTags(f, lang).join(' · '))
  lines.push(`${t(lang, 'detailHours')}: ${f.opening_hours ?? t(lang, 'noData')}`)
  lines.push(t(lang, 'attributionOsm'))
  if (f.sourceBadge === 'seoul-detail') lines.push(t(lang, 'creditSeoul'))
  lines.push(t(lang, 'hintDetail'))
  return lines
}

export interface MoveHeader {
  arrow: string
  top: string
  sub: string
  arrival: ReturnType<typeof arrivalState>
  arrived: boolean
  basis: 'heading' | 'north'
}

/** 이동 화면 헤더: `↗ 120m · 진행 방향`(또는 `북쪽 기준`) + `동 · 열림`(또는 도착 안내) */
export function buildMoveHeader(entry: DisplayEntry, opts: ViewOpts): MoveHeader {
  const lang = viewLang(opts)
  const now = opts.now ?? new Date()
  const ev = evaluationOf(entry.facility, now)
  const basis: 'heading' | 'north' = opts.headingFresh ? 'heading' : 'north'
  const arrow = directionArrow(entry.bearingDeg, basis === 'heading' ? opts.headingDeg ?? null : null)
  const st = arrivalState(entry.distanceM, opts.accuracyM ?? 0)
  const top = `${arrow} ${distanceText(entry, opts)} · ${basisShort(opts)}`
  const sub = st === 'approach'
    ? `${t(lang, `direction${cardinalKey(entry.bearingDeg)}`)} · ${shortStatus(lang, ev)}`
    : arrivalLabel(st, lang)
  return { arrow, top, sub, arrival: st, arrived: st !== 'approach', basis }
}

export function arrivalLabel(state: ReturnType<typeof arrivalState>, lang: string): string {
  const l = glassesLanguage(lang)
  if (state === 'arrived') return t(l, 'arriveConfirm')
  if (state === 'near') return t(l, 'nearConfirm')
  return t(l, 'approaching')
}

/** 이동 화면 하단 문구 묶음(안경 약도 아래 텍스트): 이름 · 약도 고지 · 조작 안내 */
export function buildMoveFooter(entry: DisplayEntry, opts: ViewOpts): string[] {
  const lang = viewLang(opts)
  return [
    fitText(facilityName(entry.facility, lang), 26),
    t(lang, 'sketchDisclaimer'),
    t(lang, 'hintMove'),
  ]
}
