import { describe, expect, it } from 'vitest'
import {
  evaluateOpeningHours, formatClockInZone, isOpen, parseOpeningHours, stateAt, zonedWeekdayMinute,
} from '../src/core/opening-hours.ts'

const KST = (s: string) => new Date(s) // ISO with +09:00

describe('opening_hours 평가 (Python 파서 이식)', () => {
  it('24/7 은 항상 open', () => {
    for (const t of ['2026-12-26T00:00:00+09:00', '2026-12-26T03:30:00+09:00', '2026-12-27T23:59:00+09:00']) {
      expect(isOpen('24/7', KST(t), 'Asia/Seoul')).toBe('open')
    }
  })

  it('요일 범위 Mo-Fr 09:00-18:00 (시설 timezone 기준)', () => {
    const tz = 'Asia/Seoul'
    const expr = 'Mo-Fr 09:00-18:00'
    expect(isOpen(expr, KST('2026-12-21T08:59:00+09:00'), tz)).toBe('closed') // Mon
    expect(isOpen(expr, KST('2026-12-21T09:00:00+09:00'), tz)).toBe('open')
    expect(isOpen(expr, KST('2026-12-25T17:59:00+09:00'), tz)).toBe('open') // Fri
    expect(isOpen(expr, KST('2026-12-25T18:00:00+09:00'), tz)).toBe('closed')
    expect(isOpen(expr, KST('2026-12-26T10:00:00+09:00'), tz)).toBe('closed') // Sat
    expect(isOpen(expr, KST('2026-12-27T10:00:00+09:00'), tz)).toBe('closed') // Sun
  })

  it('다른 시간대에서 봐도 시설 timezone 기준으로 판정', () => {
    // 2026-12-21 08:00 UTC = 17:00 KST (월) → open, 10:00 UTC = 19:00 KST → closed
    expect(isOpen('Mo-Fr 09:00-18:00', new Date('2026-12-21T08:00:00Z'), 'Asia/Seoul')).toBe('open')
    expect(isOpen('Mo-Fr 09:00-18:00', new Date('2026-12-21T10:00:00Z'), 'Asia/Seoul')).toBe('closed')
    // 같은 순간을 UTC 기준으로 보면 08:00 → closed (09:00 전)
    expect(isOpen('Mo-Fr 09:00-18:00', new Date('2026-12-21T08:00:00Z'), 'UTC')).toBe('closed')
  })

  it('자정 넘김 Fr-Sa 20:00-02:00', () => {
    const tz = 'Asia/Seoul'
    expect(isOpen('Fr-Sa 20:00-02:00', KST('2026-12-26T01:00:00+09:00'), tz)).toBe('open') // Sat 01:00 (Fri 시작분)
    expect(isOpen('Fr-Sa 20:00-02:00', KST('2026-12-26T03:00:00+09:00'), tz)).toBe('closed')
    expect(isOpen('Fr-Sa 20:00-02:00', KST('2026-12-25T21:00:00+09:00'), tz)).toBe('open') // Fri
  })

  it('v0.5.4 BUG-11 — 자정 넘김 닫힘 규칙: Fr 20:00-02:00 off 는 금요일 밤~토요일 새벽에만 닫는다', () => {
    const tz = 'Asia/Seoul'
    const expr = '24/7; Fr 20:00-02:00 off'
    // 2026-12-25 = Friday, 2026-12-26 = Saturday, 2026-12-27 = Sunday
    expect(isOpen(expr, KST('2026-12-25T04:00:00+09:00'), tz)).toBe('open') // Fri 04:00 — 전날(목) 규칙 아님
    expect(isOpen(expr, KST('2026-12-25T19:59:00+09:00'), tz)).toBe('open') // Fri 19:59
    expect(isOpen(expr, KST('2026-12-25T20:00:00+09:00'), tz)).toBe('closed') // Fri 20:00
    expect(isOpen(expr, KST('2026-12-25T23:59:00+09:00'), tz)).toBe('closed') // Fri 23:59
    expect(isOpen(expr, KST('2026-12-26T00:00:00+09:00'), tz)).toBe('closed') // Sat 00:00 (금요일 규칙 연장)
    expect(isOpen(expr, KST('2026-12-26T01:59:00+09:00'), tz)).toBe('closed') // Sat 01:59
    expect(isOpen(expr, KST('2026-12-26T02:00:00+09:00'), tz)).toBe('open') // Sat 02:00
    expect(isOpen(expr, KST('2026-12-26T20:00:00+09:00'), tz)).toBe('open') // Sat night — 토요일은 규칙 없음
    // 열린 규칙과 섞여도 같은 전날 평가를 쓴다
    const mixed = 'Fr-Sa 20:00-02:00; Fr 23:00-02:00 off'
    expect(isOpen(mixed, KST('2026-12-25T22:30:00+09:00'), tz)).toBe('open')
    expect(isOpen(mixed, KST('2026-12-25T23:30:00+09:00'), tz)).toBe('closed')
    expect(isOpen(mixed, KST('2026-12-26T01:30:00+09:00'), tz)).toBe('closed')
    expect(isOpen(mixed, KST('2026-12-26T02:00:00+09:00'), tz)).toBe('closed')
    // 닫힘 규칙의 다음 전환: 토 02:00 에 다시 열린다
    const ev = evaluateOpeningHours(expr, KST('2026-12-26T01:00:00+09:00'), tz)
    expect(ev.status).toBe('closed')
    expect(ev.nextChange?.status).toBe('open')
    expect(formatClockInZone(ev.nextChange!.at, tz)).toBe('02:00')
  })

  it('닫힘 규칙 24/7; Su off', () => {
    const tz = 'Asia/Seoul'
    expect(isOpen('24/7; Su off', KST('2026-12-27T12:00:00+09:00'), tz)).toBe('closed') // Sun
    expect(isOpen('24/7; Su off', KST('2026-12-28T12:00:00+09:00'), tz)).toBe('open') // Mon
  })

  it('해석 불가 값은 unknown (추정 금지)', () => {
    for (const expr of [null, '', 'PH off', 'sunrise-sunset', 'open', '아무말', 'Mo-Fr 9-18']) {
      expect(isOpen(expr, KST('2026-12-21T10:00:00+09:00'), 'Asia/Seoul'), String(expr)).toBe('unknown')
    }
  })

  it('다음 전환 시각 — 닫힘/열림 안내', () => {
    const tz = 'Asia/Seoul'
    const ev1 = evaluateOpeningHours('Mo-Fr 09:00-18:00', KST('2026-12-21T17:00:00+09:00'), tz)
    expect(ev1.status).toBe('open')
    expect(ev1.nextChange?.status).toBe('closed')
    expect(formatClockInZone(ev1.nextChange!.at, tz)).toBe('18:00')
    const ev2 = evaluateOpeningHours('Mo-Fr 09:00-18:00', KST('2026-12-21T08:00:00+09:00'), tz)
    expect(ev2.status).toBe('closed')
    expect(ev2.nextChange?.status).toBe('open')
    expect(formatClockInZone(ev2.nextChange!.at, tz)).toBe('09:00')
    // 금요일 18:00 이후 다음 열림은 월요일 09:00
    const ev3 = evaluateOpeningHours('Mo-Fr 09:00-18:00', KST('2026-12-25T19:00:00+09:00'), tz)
    expect(ev3.nextChange?.status).toBe('open')
    expect(formatClockInZone(ev3.nextChange!.at, tz)).toBe('09:00')
  })

  it('timezone 변환 유틸', () => {
    const wm = zonedWeekdayMinute(new Date('2026-12-21T00:30:00Z'), 'Asia/Seoul') // Mon 09:30 KST
    expect(wm.weekday).toBe(0)
    expect(wm.minute).toBe(9 * 60 + 30)
    expect(formatClockInZone(new Date('2026-12-21T00:30:00Z'), 'Asia/Seoul')).toBe('09:30')
  })

  it('parseSchedule stateAt 물리 계산', () => {
    const sch = parseOpeningHours('Mo-Fr 09:00-18:00')!
    expect(stateAt(sch, 0, 9 * 60)).toBe('open')
    expect(stateAt(sch, 0, 18 * 60)).toBe('closed')
    expect(stateAt(sch, 5, 10 * 60)).toBe('closed')
  })
})
