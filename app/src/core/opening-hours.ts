/**
 * opening_hours 미니 평가기 — Python `toiletnav.opening_hours` 의 지원 범위를 이식.
 *
 * 지원: `24/7`, `Mo-Fr 09:00-18:00`, `Mo,We,Fr 09:00-12:00`, 자정 넘김 `Fr-Sa 20:00-02:00`,
 *       닫힘 `Su off` / `24/7; Su off` / 시간 범위 닫힘 `24/7; Fr 20:00-02:00 off`(자정 넘김 포함),
 *       규칙 여러 개(`;` 뒤 규칙이 덮어씀).
 * 자정 넘김 규칙은 **전날 요일의 자정 초과 구간**을 별도로 평가한다(v0.5.4 BUG-11) —
 * 예: `Fr 20:00-02:00 off` 는 금 20:00~23:59 **와** 토 00:00~01:59 에만 적용된다.
 * 해석할 수 없는 값(PH, sunrise-sunset, 자유서술 등)은 unknown — 추정하지 않는다.
 * 평가는 **시설 timezone** 기준(여행자가 다른 시간대에서 봐도 "지금 열림"이 맞도록).
 */
export type OpenStatus = 'open' | 'closed' | 'unknown'
export type OpenOnly = 'open' | 'closed'

export interface TimeRange {
  start: number
  end: number
  overnight: boolean
}

export interface Rule {
  days: Set<number>
  ranges: TimeRange[]
  closed: boolean
}

export interface Schedule {
  rules: Rule[]
}

export interface NextChange {
  at: Date
  status: OpenOnly
}

export interface OpeningEvaluation {
  status: OpenStatus
  /** 열림/닫힘일 때 다음 전환(최대 8일 탐색) */
  nextChange?: NextChange
}

const DAYS = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su']
const DAY_IX: Record<string, number> = Object.fromEntries(DAYS.map((d, i) => [d, i]))
const DAY_TOKEN = '(?:Mo|Tu|We|Th|Fr|Sa|Su)'
const DAY_SPEC = `${DAY_TOKEN}(?:\\s*[-–]\\s*${DAY_TOKEN})?(?:\\s*,\\s*${DAY_TOKEN}(?:\\s*[-–]\\s*${DAY_TOKEN})?)*`
const TIME = '(\\d{1,2}):(\\d{2})'
const RANGE = `${TIME}\\s*-\\s*${TIME}`
const RE_DAYS = new RegExp(`^(${DAY_SPEC})\\s*(.*)$`)
const RE_RANGE_LIST = new RegExp(`^${RANGE}(?:\\s*,\\s*${RANGE})*$`)
const RE_RANGE_OFF = new RegExp(`^(${RANGE}(?:\\s*,\\s*${RANGE})*)\\s+(off|closed)$`, 'i')

function parseDays(spec: string): Set<number> {
  const out = new Set<number>()
  for (const raw of spec.split(',')) {
    const part = raw.trim()
    if (part.includes('-') || part.includes('–')) {
      const [aRaw, bRaw] = part.split(/[-–]/)
      const a = DAY_IX[aRaw.trim()]
      const b = DAY_IX[bRaw.trim()]
      if (a <= b) {
        for (let i = a; i <= b; i++) out.add(i)
      } else {
        for (let i = a; i < 7; i++) out.add(i)
        for (let i = 0; i <= b; i++) out.add(i)
      }
    } else {
      out.add(DAY_IX[part.trim()])
    }
  }
  return out
}

function parseRanges(text: string): TimeRange[] | null {
  const out: TimeRange[] = []
  const re = new RegExp(`${TIME}\\s*-\\s*${TIME}`, 'g')
  let m: RegExpExecArray | null
  while ((m = re.exec(text))) {
    const sh = Number(m[1])
    const sm = Number(m[2])
    const eh = Number(m[3])
    const em = Number(m[4])
    if (sh > 24 || eh > 24 || sm > 59 || em > 59) return null
    const start = sh * 60 + sm
    let end = eh * 60 + em
    if (start === 1440) return null
    if (end === 0) end = 1440
    out.push({ start, end, overnight: end <= start })
  }
  return out
}

export function parseOpeningHours(expr: string | null | undefined): Schedule | null {
  if (expr == null) return null
  const text = String(expr).trim()
  if (!text) return null
  if (/\bPH\b/.test(text) || /sunrise|sunset|dawn|dusk/i.test(text) || /\b(open|closed)\b/i.test(text)) return null
  const parts = text.split(';').map((p) => p.trim()).filter(Boolean)
  if (parts.length === 0) return null
  const rules: Rule[] = []
  for (const part of parts) {
    if (part === '24/7' || part === '24x7') {
      rules.push({ days: new Set([0, 1, 2, 3, 4, 5, 6]), ranges: [{ start: 0, end: 1440, overnight: false }], closed: false })
      continue
    }
    let days = new Set([0, 1, 2, 3, 4, 5, 6])
    let rest = part
    const m = part.match(RE_DAYS)
    if (m && new RegExp(`^${DAY_TOKEN}`).test(part)) {
      try {
        days = parseDays(m[1])
      } catch {
        return null
      }
      rest = m[2].trim()
    }
    if (rest === '24/7') {
      rules.push({ days, ranges: [{ start: 0, end: 1440, overnight: false }], closed: false })
      continue
    }
    if (rest === '') return null
    if (/^(off|closed)$/i.test(rest)) {
      rules.push({ days, ranges: [{ start: 0, end: 1440, overnight: false }], closed: true })
      continue
    }
    // v0.5.4 BUG-11 — 시간 범위 닫힘 규칙: `Fr 20:00-02:00 off` (자정 넘김 포함)
    const offM = rest.match(RE_RANGE_OFF)
    if (offM) {
      const ranges = parseRanges(offM[1])
      if (!ranges || ranges.length === 0) return null
      rules.push({ days, ranges, closed: true })
      continue
    }
    if (!RE_RANGE_LIST.test(rest)) return null
    const ranges = parseRanges(rest)
    if (!ranges || ranges.length === 0) return null
    rules.push({ days, ranges, closed: false })
  }
  return rules.length ? { rules } : null
}

/**
 * 규칙 하나가 (wd, minute) 에 적용되는가 — 열림·닫힘 규칙 공통.
 *  - 낮 구간(비자정 넘김): 그 요일(false)의 [start, end)
 *  - 자정 넘김 구간: **그 요일**의 [start, 24:00) + **전날 요일**의 [00:00, end)
 *    → `Fr 20:00-02:00 off` 는 금요일 20:00~23:59 와 토요일 00:00~01:59 에만 적용(금요일 새벽은 아님).
 */
function ruleMatches(rule: Rule, wd: number, minute: number): boolean {
  for (const tr of rule.ranges) {
    if (!tr.overnight) {
      if (rule.days.has(wd) && tr.start <= minute && minute < tr.end) return true
    } else {
      if (rule.days.has(wd) && minute >= tr.start) return true
      if (rule.days.has((wd + 6) % 7) && minute < tr.end) return true
    }
  }
  return false
}

/** weekday: 0=월 … 6=일 · minute: 0..1439 */
export function stateAt(sch: Schedule, weekday: number, minute: number): OpenOnly {
  let state: OpenOnly = 'closed'
  for (const rule of sch.rules) {
    if (ruleMatches(rule, weekday, minute)) state = rule.closed ? 'closed' : 'open'
  }
  return state
}

export function evaluateAt(sch: Schedule, weekday: number, minute: number): OpenOnly {
  return stateAt(sch, weekday, minute)
}

// --------------------------------------------------------------------------- timezone
const WEEKDAY_SHORT: Record<string, number> = { Mon: 0, Tue: 1, Wed: 2, Thu: 3, Fri: 4, Sat: 5, Sun: 6 }
const fmtCache = new Map<string, Intl.DateTimeFormat>()

function formatter(tz: string): Intl.DateTimeFormat | null {
  const cached = fmtCache.get(tz)
  if (cached) return cached
  try {
    const f = new Intl.DateTimeFormat('en-US', {
      timeZone: tz, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    })
    fmtCache.set(tz, f)
    return f
  } catch {
    return null
  }
}

export function zonedWeekdayMinute(date: Date, timeZone?: string | null): { weekday: number; minute: number; hour: number } {
  const tz = timeZone || 'UTC'
  const f = formatter(tz) ?? formatter('UTC')!
  const parts = f.formatToParts(date)
  let weekday = 0
  let hour = 0
  let minute = 0
  for (const p of parts) {
    if (p.type === 'weekday') weekday = WEEKDAY_SHORT[p.value] ?? 0
    else if (p.type === 'hour') hour = Number(p.value) % 24
    else if (p.type === 'minute') minute = Number(p.value)
  }
  return { weekday, minute: hour * 60 + minute, hour }
}

/** 시설 timezone 기준 "HH:MM" (24h) */
export function formatClockInZone(date: Date, timeZone?: string | null): string {
  const { hour, minute } = zonedWeekdayMinute(date, timeZone)
  return `${String(hour).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`
}

/**
 * v0.6.0(BUG-12) — 규칙 경계 시각 목록(주간 0..10079 분, 정렬·중복 제거).
 * 상태는 규칙의 시작·종료 경계에서만 바뀌므로(`24/7` 는 {0} 하나), 1분 단위 11,520회 루프 없이
 * 이 경계들만 평가하면 다음 전환을 찾는다.
 */
export function scheduleBoundaries(sch: Schedule): number[] {
  const set = new Set<number>()
  const add = (wd: number, minute: number): void => {
    const m = (((wd % 7) + 7) % 7) * 1440 + minute
    set.add(((m % 10080) + 10080) % 10080)
  }
  for (const rule of sch.rules) {
    for (const wd of rule.days) {
      if (!Number.isFinite(wd)) continue
      for (const tr of rule.ranges) {
        if (!tr.overnight) {
          add(wd, tr.start)
          add(wd, tr.end) // end === 1440 → 다음 날 00:00
        } else {
          add(wd, tr.start)
          add(wd + 1, tr.end)
        }
      }
    }
  }
  return [...set].sort((a, b) => a - b)
}

/**
 * 다음 전환까지 남은 분과 그 때의 상태 — 경계 시각만 오름차순으로 검사한다.
 * 전환이 없으면 null(예: 24/7, 또는 매일 같은 상태).
 */
export function nextChangeAt(
  sch: Schedule, weekday: number, minute: number,
): { deltaMin: number; status: OpenOnly } | null {
  const cur = stateAt(sch, weekday, minute)
  const curAbs = weekday * 1440 + minute
  const cands = scheduleBoundaries(sch)
    .map((b) => {
      let delta = (((b - curAbs) % 10080) + 10080) % 10080
      if (delta === 0) delta = 10080
      return { b, delta }
    })
    .sort((a, b) => a.delta - b.delta)
  for (const c of cands) {
    const total = curAbs + c.delta
    const wd = Math.floor(total / 1440) % 7
    const mm = ((total % 1440) + 1440) % 1440
    const st = stateAt(sch, wd, mm)
    if (st !== cur) return { deltaMin: c.delta, status: st }
  }
  return null
}

/**
 * opening_hours 평가. now(절대 시각)와 시설 timezone 으로 'open' | 'closed' | 'unknown' 과 다음 전환을 돌려준다.
 * nextChange 는 규칙 경계 시각만 계산한다(v0.6.0 — 1분 단위 11,520회 루프 제거).
 * 시작 시각의 로컬 벽시계에 분을 더해 계산한다(주간 안 DST 전환은 시간 오차 가능).
 */
export function evaluateOpeningHours(expr: string | null | undefined, now: Date = new Date(), timeZone?: string | null): OpeningEvaluation {
  const sch = parseOpeningHours(expr)
  if (!sch) return { status: 'unknown' }
  const { weekday, minute } = zonedWeekdayMinute(now, timeZone)
  const cur = stateAt(sch, weekday, minute)
  const nxt = nextChangeAt(sch, weekday, minute)
  const nextChange: NextChange | undefined = nxt
    ? { at: new Date(now.getTime() + nxt.deltaMin * 60000), status: nxt.status }
    : undefined
  return { status: cur, nextChange }
}

export function isOpen(expr: string | null | undefined, now: Date = new Date(), timeZone?: string | null): OpenStatus {
  return evaluateOpeningHours(expr, now, timeZone).status
}
