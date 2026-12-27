/**
 * 안경 화면 문구 포맷(순수 함수) — 목록·상세·이동 화면.
 * 표시 규칙: 열림/시간 미상/닫힘 구분, 무료·휠체어·기저귀는 태그가 있을 때만, "Scheduled open" 정직 표기.
 */
import type { DisplayFacility } from '../core/dedupe.ts'
import type { NearbyFacility } from '../core/pack.ts'

export type DisplayEntry = NearbyFacility<DisplayFacility>
import { arrivalState, cardinalKey, directionArrow, formatDistance } from '../core/geo.ts'
import { evaluateOpeningHours, formatClockInZone, type OpeningEvaluation } from '../core/opening-hours.ts'
import { glassesLanguage, t, type CompleteLang } from '../i18n/index.ts'
import { fitText } from './text-guard.ts'

export interface ViewOpts {
  lang: string
  now?: Date
  imperial?: boolean
  headingDeg?: number | null
  accuracyM?: number
}

export function viewLang(opts: ViewOpts): CompleteLang {
  return glassesLanguage(opts.lang)
}

export function evaluationOf(f: DisplayFacility, now: Date = new Date()): OpeningEvaluation {
  return evaluateOpeningHours(f.opening_hours, now, f.timezone)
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

/** 태그가 있을 때만: 요금(무료/유료) → 휠체어 → 기저귀 → 이용 구분 */
export function facilityTags(f: DisplayFacility, lang: string): string[] {
  const l = glassesLanguage(lang)
  const out: string[] = []
  const fee = (f.fee ?? '').toLowerCase()
  if (fee === 'no' || fee === 'free' || fee === '0') out.push(t(l, 'tagFree'))
  else if (fee === 'yes' || fee === 'paid') out.push(t(l, 'tagPaid'))
  if ((f.wheelchair ?? '').toLowerCase() === 'yes' || (f.wheelchair ?? '').toLowerCase() === 'limited') out.push(t(l, 'tagWheelchair'))
  if ((f.changing_table ?? '').toLowerCase() === 'yes') out.push(t(l, 'tagChangingTable'))
  const access = (f.access ?? '').toLowerCase()
  if (access) {
    if (['yes', 'public', 'permissive', 'destination'].includes(access)) out.push(t(l, 'tagPublicAccess'))
    else out.push(t(l, 'tagLimited'))
  }
  return out
}

function distanceText(entry: NearbyFacility, opts: ViewOpts): string {
  return formatDistance(entry.distanceM, { imperial: opts.imperial })
}

/** 목록 한 줄: `120m · 열림 · 무료` — 태그는 있을 때만, 행 예산(전각 13자/라틴 26자) 안으로 줄임 */
export function listRow(entry: DisplayEntry, opts: ViewOpts): string {
  const lang = viewLang(opts)
  const now = opts.now ?? new Date()
  const ev = evaluationOf(entry.facility, now)
  const dist = distanceText(entry, opts)
  // 닫힘 + 다음 열림 시각이 있으면 그 시각을 보여 준다 (예: `600m · 닫힘 22:00에 열림`)
  if (ev.status === 'closed' && ev.nextChange?.status === 'open') {
    const time = formatClockInZone(ev.nextChange.at, entry.facility.timezone)
    return fitText(`${dist} · ${shortStatus(lang, ev)} ${t(lang, 'opensAt', { time })}`, 26)
  }
  const parts = [dist, shortStatus(lang, ev)]
  const tags = facilityTags(entry.facility, lang)
  const feeTag = tags.find((x) => x === t(lang, 'tagFree') || x === t(lang, 'tagPaid'))
  const tag = feeTag ?? tags.find((x) => x === t(lang, 'tagWheelchair')) ?? tags.find((x) => x === t(lang, 'tagChangingTable'))
  if (tag) parts.push(tag)
  return fitText(parts.join(' · '), 26)
}

export function buildListRows(entries: DisplayEntry[], opts: ViewOpts, maxRows = 6): string[] {
  return entries.slice(0, maxRows).map((e) => listRow(e, opts))
}

/** 상세 화면 줄들(최대 6줄, 999B 이내) */
export function buildDetailLines(entry: DisplayEntry, opts: ViewOpts): string[] {
  const lang = viewLang(opts)
  const f = entry.facility
  const now = opts.now ?? new Date()
  const ev = evaluationOf(f, now)
  const heading = opts.headingDeg ?? null
  const arrow = directionArrow(entry.bearingDeg, heading)
  const cardinal = t(lang, `direction${cardinalKey(entry.bearingDeg)}`)
  const lines: string[] = []
  lines.push(fitText(f.name ?? t(lang, 'appTitle'), 26))
  lines.push(fitText(`${arrow} ${distanceText(entry, opts)} · ${cardinal} · ${shortStatus(lang, ev)}`, 26))
  lines.push(fitText(detailStatusText(lang, ev, f.timezone), 26))
  const tags = facilityTags(f, lang)
  if (tags.length) lines.push(fitText(tags.join(' · '), 26))
  lines.push(fitText(`${t(lang, 'detailHours')}: ${f.opening_hours ?? t(lang, 'noData')}`, 26))
  const sourceParts: string[] = []
  if (f.sourceBadge === 'seoul-detail') sourceParts.push(t(lang, 'sourceSeoulBadge'))
  else sourceParts.push(t(lang, 'sourceOsm'))
  if (f.alsoIn?.includes('odbl')) sourceParts.push(t(lang, 'alsoInOsm'))
  lines.push(fitText(sourceParts.join(' · '), 26))
  return lines
}

export interface MoveHeader {
  arrow: string
  top: string
  sub: string
  arrival: ReturnType<typeof arrivalState>
  arrived: boolean
}

/** 이동 화면 헤더: `↗ 120m` + 방향·상태(또는 `도착 · 주변 확인`) */
export function buildMoveHeader(entry: DisplayEntry, opts: ViewOpts): MoveHeader {
  const lang = viewLang(opts)
  const now = opts.now ?? new Date()
  const ev = evaluationOf(entry.facility, now)
  const arrow = directionArrow(entry.bearingDeg, opts.headingDeg ?? null)
  const st = arrivalState(entry.distanceM, opts.accuracyM ?? 0)
  const top = `${arrow} ${distanceText(entry, opts)}`
  const l = viewLang(opts)
  const sub = st === 'approach'
    ? `${t(l, `direction${cardinalKey(entry.bearingDeg)}`)} · ${shortStatus(l, ev)}`
    : arrivalLabel(st, lang)
  return { arrow, top, sub, arrival: st, arrived: st !== 'approach' }
}

export function arrivalLabel(state: ReturnType<typeof arrivalState>, lang: string): string {
  const l = glassesLanguage(lang)
  if (state === 'arrived') return t(l, 'arriveConfirm')
  if (state === 'near') return t(l, 'nearConfirm')
  return t(l, 'approaching')
}

/** 이동 화면 하단 문구 묶음(안경 약도 아래 텍스트) */
export function buildMoveFooter(entry: DisplayEntry, opts: ViewOpts): string[] {
  const lang = viewLang(opts)
  const f = entry.facility
  return [
    fitText(f.name ?? t(lang, 'appTitle'), 26),
    t(lang, 'sketchDisclaimer'),
  ]
}
