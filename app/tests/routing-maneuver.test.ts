import { describe, expect, it } from 'vitest'
import {
  ARRIVE_TEXT,
  MANEUVER_IMMINENT_M,
  MANEUVER_WORDS,
  approachInstruction,
  arriveText,
  formatStepDistance,
  formatTurnDistance,
  instructionFor,
  maneuverArrowDeg,
  maneuverWord,
} from '../src/core/routing/maneuver.ts'
import type { ManeuverType } from '../src/core/routing/types.ts'
import { isGlyphSupported } from '../src/glasses/metrics.ts'
import { stripEmoji } from '../src/glasses/text-guard.ts'

const TYPES: ManeuverType[] = [
  'depart', 'straight', 'left', 'right', 'slight_left', 'slight_right',
  'sharp_left', 'sharp_right', 'uturn', 'roundabout', 'stairs', 'crossing', 'arrive', 'unknown',
]
const LANGS = ['ko', 'en', 'ja', 'zh-Hans', 'zh-Hant'] as const
const FORBIDDEN = /[⏱⌖░▓—]/

describe('maneuver — 자체 ko/en/ja 지침 (v0.4.0)', () => {
  it('모든 maneuver 어휘가 3개 언어로 있고 비어 있지 않다', () => {
    for (const t of TYPES) {
      for (const l of LANGS) {
        expect(MANEUVER_WORDS[t][l].trim().length, `${t}.${l}`).toBeGreaterThan(0)
      }
    }
  })

  it('brief 예시 문구 — 50m 후 우회전 / Turn right in 50m / 50m先を右折', () => {
    expect(approachInstruction('right', 50, 'ko')).toBe('50m 후 우회전')
    expect(approachInstruction('right', 50, 'en')).toBe('Turn right in 50m')
    expect(approachInstruction('right', 50, 'ja')).toBe('50m先を右折')
    // v1.0.0(#8) — 30m 이하는 `곧 ○○`(임박 30m) · 35m 는 거리 문구
    expect(approachInstruction('left', 30, 'ko')).toBe('곧 좌회전')
    expect(approachInstruction('left', 30, 'en')).toBe('Turn left soon')
    expect(approachInstruction('left', 30, 'ja')).toBe('まもなく左折')
    expect(approachInstruction('left', 35, 'ko')).toBe('40m 후 좌회전')
    // v1.0.0(#8) — 안경 거리 줄(dirDist)은 단계형 formatTurnDistance(30~100m 5m · 10~30m 2m · <10m 1m)
    expect(formatTurnDistance(35)).toBe('35m')
    expect(formatTurnDistance(14)).toBe('14m')
    expect(formatTurnDistance(7)).toBe('7m')
    expect(formatTurnDistance(126)).toBe('130m')
  })

  it('v1.0.0(#8) 임박(≤30m)은 곧 우회전 / Turn right soon / まもなく右折', () => {
    expect(MANEUVER_IMMINENT_M).toBe(30)
    expect(approachInstruction('right', 15, 'ko')).toBe('곧 우회전')
    expect(approachInstruction('right', 15, 'en')).toBe('Turn right soon')
    expect(approachInstruction('right', 15, 'ja')).toBe('まもなく右折')
    expect(approachInstruction('right', 30, 'ko')).toBe('곧 우회전')
    expect(approachInstruction('right', 31, 'ko')).toBe('30m 후 우회전')
  })

  it('직진은 거리 포함 — 직진 120m / Straight 120m / 直進 120m', () => {
    expect(approachInstruction('straight', 120, 'ko')).toBe('직진 120m')
    expect(approachInstruction('straight', 120, 'en')).toBe('Straight 120m')
    expect(approachInstruction('straight', 120, 'ja')).toBe('直進 120m')
    expect(approachInstruction('straight', 5, 'ko')).toBe('직진')
    expect(approachInstruction('depart', 80, 'ko')).toBe('직진 80m')
    // v0.6.1 중국어 간·번체
    expect(approachInstruction('straight', 120, 'zh-Hans')).toBe('直行 120m')
    expect(approachInstruction('straight', 120, 'zh-Hant')).toBe('直行 120m')
    expect(approachInstruction('right', 50, 'zh-Hans')).toBe('50m后右转')
    expect(approachInstruction('right', 50, 'zh-Hant')).toBe('50m後右轉')
    expect(approachInstruction('right', 15, 'zh-Hans')).toBe('即将右转')
    expect(approachInstruction('right', 15, 'zh-Hant')).toBe('即將右轉')
    // v1.0.0(#8) — 16m 도 임박(≤30m) · 31m 는 거리 문구(30m 반올림)
    expect(approachInstruction('right', 16, 'zh-Hans')).toBe('即将右转')
    expect(approachInstruction('right', 31, 'zh-Hans')).toBe('30m后右转')
    expect(approachInstruction('unknown', 50, 'zh-Hans')).toBe('查看路线')
    expect(approachInstruction('arrive', 0, 'zh-Hans')).toBe('已到达 · 环顾四周')
    expect(approachInstruction('arrive', 0, 'zh-Hant')).toBe('已抵達 · 環顧四周')
  })

  it('도착 문구는 입구 도착을 단정하지 않는다 — 도착 · 주변 확인', () => {
    expect(arriveText('ko')).toBe('도착 · 주변 확인')
    expect(arriveText('en')).toBe('Arrived · look around')
    expect(arriveText('ja')).toBe('到着 · 周りを確認')
    expect(ARRIVE_TEXT.ko).toBe('도착 · 주변 확인')
    for (const l of LANGS) for (const d of [0, 10, 50, 300]) expect(approachInstruction('arrive', d, l)).toBe(arriveText(l))
  })

  it('알 수 없는 코드는 절대 straight 로 뭉개지 않는다 — 경로 확인 / Check route / 経路を確認', () => {
    expect(maneuverWord('unknown', 'ko')).toBe('경로 확인')
    expect(maneuverWord('unknown', 'en')).toBe('Check route')
    expect(maneuverWord('unknown', 'ja')).toBe('経路を確認')
    for (const l of LANGS) {
      for (const d of [0, 10, 50, 200]) {
        const s = approachInstruction('unknown', d, l)
        expect(s).toBe(maneuverWord('unknown', l))
        expect(s).not.toBe(maneuverWord('straight', l))
      }
      expect(maneuverWord('unknown', l)).not.toBe(maneuverWord('straight', l))
    }
  })

  it('instructionFor 은 ko/en/ja 묶음을 만들고 임박 여부를 거리로 판단한다', () => {
    expect(instructionFor('left', 40)).toEqual({
      ko: '40m 후 좌회전', en: 'Turn left in 40m', ja: '40m先を左折',
      'zh-Hans': '40m后左转', 'zh-Hant': '40m後左轉',
    })
    expect(instructionFor('left', 10).ko).toBe('곧 좌회전')
    expect(instructionFor('arrive', 0).en).toBe('Arrived · look around')
  })

  it('거리 표기 — 10m 단위, 10m 미만은 10m, 1km 이상은 km', () => {
    expect(formatStepDistance(0)).toBe('0m')
    expect(formatStepDistance(4)).toBe('10m')
    expect(formatStepDistance(50)).toBe('50m')
    expect(formatStepDistance(126)).toBe('130m')
    expect(formatStepDistance(1240)).toBe('1.2km')
    expect(formatStepDistance(12340)).toBe('12km')
  })

  it('다이얼 화살표 각도 — 우회전 90°, 좌회전 270°, 유턴 180°, 직진/도착 0°', () => {
    expect(maneuverArrowDeg('straight')).toBe(0)
    expect(maneuverArrowDeg('slight_right')).toBe(45)
    expect(maneuverArrowDeg('right')).toBe(90)
    expect(maneuverArrowDeg('sharp_right')).toBe(135)
    expect(maneuverArrowDeg('uturn')).toBe(180)
    expect(maneuverArrowDeg('sharp_left')).toBe(225)
    expect(maneuverArrowDeg('left')).toBe(270)
    expect(maneuverArrowDeg('slight_left')).toBe(315)
    expect(maneuverArrowDeg('arrive')).toBe(0)
    expect(maneuverArrowDeg('unknown')).toBe(0)
  })

  it('3개 언어 모든 지침 문구에 금지 문자·미지원 글리프·이모지가 없다', () => {
    for (const t of TYPES) {
      for (const l of LANGS) {
        for (const d of [0, 5, 15, 50, 120, 1500]) {
          const s = approachInstruction(t, d, l)
          expect(s, `${t}/${d}/${l}`).not.toMatch(FORBIDDEN)
          expect(stripEmoji(s)).toBe(s)
          for (const ch of s) {
            const cp = ch.codePointAt(0)!
            if (cp === 32) continue
            expect(isGlyphSupported(cp), `${l} '${ch}' in ${s}`).toBe(true)
          }
        }
      }
    }
  })
})
