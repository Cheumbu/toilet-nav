import { describe, expect, it } from 'vitest'
import {
  COMPLETE_LANGUAGES, MESSAGES, SUPPORTED_LANGUAGES, dictionary, en, glassesLanguage, hasCompleteMessages,
  isGlassesGlyphSupported, ja, ko, resolveLanguage, t, zhHans, zhHant,
} from '../src/i18n/index.ts'

describe('i18n 5개 언어 (en·ko·ja·zh-Hans·zh-Hant)', () => {
  it('supported_languages = en, ko, ja, zh-Hans, zh-Hant — 선언한 언어가 모두 완성 사전을 가진다', () => {
    expect([...SUPPORTED_LANGUAGES]).toEqual(['en', 'ko', 'ja', 'zh-Hans', 'zh-Hant'])
    expect([...COMPLETE_LANGUAGES]).toEqual(['en', 'ko', 'ja', 'zh-Hans', 'zh-Hant'])
    expect(Object.keys(MESSAGES).sort()).toEqual(['en', 'ja', 'ko', 'zh-Hans', 'zh-Hant'])
  })

  it('5개 언어 모든 키가 비어 있지 않다', () => {
    const keys = Object.keys(en) as Array<keyof typeof en>
    expect(keys.length).toBeGreaterThan(60)
    for (const k of keys) {
      expect(typeof en[k]).toBe('string')
      expect(ko[k].trim().length, `ko.${k}`).toBeGreaterThan(0)
      expect(ja[k].trim().length, `ja.${k}`).toBeGreaterThan(0)
      expect(zhHans[k].trim().length, `zh-Hans.${k}`).toBeGreaterThan(0)
      expect(zhHant[k].trim().length, `zh-Hant.${k}`).toBeGreaterThan(0)
    }
    const sorted = [...keys].sort()
    expect(Object.keys(ko).sort()).toEqual(sorted)
    expect(Object.keys(ja).sort()).toEqual(sorted)
    expect(Object.keys(zhHans).sort()).toEqual(sorted)
    expect(Object.keys(zhHant).sort()).toEqual(sorted)
  })

  it('지원 밖 언어(de/fr/es/it/ar/th)는 해석 시 en', () => {
    for (const tag of ['de', 'fr', 'es', 'it', 'ar-SA', 'th-TH', 'hi-IN']) {
      expect(resolveLanguage(tag)).toBe('en')
    }
    expect(hasCompleteMessages('en')).toBe(true)
    expect(dictionary('en')).toBe(en)
    expect(t('de', 'statusOpen')).toBe(en.statusOpen)
    expect(t('ar', 'arriveConfirm')).toBe(en.arriveConfirm)
  })

  it('resolveLanguage — BCP-47 태그 정규화, 지원 밖은 en, 중국어 간·번체 분기', () => {
    expect(resolveLanguage('ko-KR')).toBe('ko')
    expect(resolveLanguage('ja_JP')).toBe('ja')
    expect(resolveLanguage('en-US')).toBe('en')
    expect(resolveLanguage(null)).toBe('en')
    expect(resolveLanguage('')).toBe('en')
    // v0.6.1 — 간체/번체: 번체 지역·스크립트 → zh-Hant, 그 외 zh* → zh-Hans
    expect(resolveLanguage('zh')).toBe('zh-Hans')
    expect(resolveLanguage('zh-CN')).toBe('zh-Hans')
    expect(resolveLanguage('zh-SG')).toBe('zh-Hans')
    expect(resolveLanguage('zh-Hans')).toBe('zh-Hans')
    expect(resolveLanguage('zh-Hans-CN')).toBe('zh-Hans')
    expect(resolveLanguage('zh_TW')).toBe('zh-Hant')
    expect(resolveLanguage('zh-TW')).toBe('zh-Hant')
    expect(resolveLanguage('zh-HK')).toBe('zh-Hant')
    expect(resolveLanguage('zh-MO')).toBe('zh-Hant')
    expect(resolveLanguage('zh-Hant')).toBe('zh-Hant')
    expect(resolveLanguage('zh-Hant-TW')).toBe('zh-Hant')
    expect(resolveLanguage('zh-hant-hk')).toBe('zh-Hant')
  })

  it('안경 표시 언어 — 5개 언어(zh-Hans·zh-Hant 포함), 그 밖은 en', () => {
    expect(glassesLanguage('ko')).toBe('ko')
    expect(glassesLanguage('ja')).toBe('ja')
    expect(glassesLanguage('en')).toBe('en')
    expect(glassesLanguage('zh-Hans')).toBe('zh-Hans')
    expect(glassesLanguage('zh-Hant')).toBe('zh-Hant')
    expect(glassesLanguage('zh-TW')).toBe('zh-Hant')
    expect(glassesLanguage('zh-CN')).toBe('zh-Hans')
    expect(glassesLanguage('de')).toBe('en')
    expect(glassesLanguage('ar')).toBe('en')
    expect(glassesLanguage('ko-KR')).toBe('ko')
    expect(isGlassesGlyphSupported('ko')).toBe(true)
    expect(isGlassesGlyphSupported('ja-JP')).toBe(true)
    expect(isGlassesGlyphSupported('zh-Hans')).toBe(true)
    expect(isGlassesGlyphSupported('zh-Hant')).toBe(true)
    expect(isGlassesGlyphSupported('zh-TW')).toBe(true)
    expect(isGlassesGlyphSupported('ar')).toBe(false)
    expect(isGlassesGlyphSupported('de')).toBe(false)
  })

  it('자리표시자 치환', () => {
    expect(t('ko', 'closedUntil', { time: '22:00' })).toBe('닫힘 22:00까지')
    expect(t('en', 'opensAt', { time: '06:00' })).toBe('Opens 06:00')
    expect(t('ja', 'closesAt', { time: '21:30' })).toBe('21:30に閉まる')
    expect(t('de', 'opensAt', { time: '06:00' })).toBe('Opens 06:00')
    expect(t('zh-Hans', 'opensAt', { time: '06:00' })).toBe('06:00开放')
    expect(t('zh-Hant', 'opensAt', { time: '06:00' })).toBe('06:00開放')
  })

  it('정직 표기 문구 — 운영시간상 열림/닫힘, 휠체어 제한 이용, 서울 KOGL 출처', () => {
    expect(t('ko', 'statusOpenDetail')).toBe('운영시간상 열림')
    expect(t('ko', 'statusClosedDetail')).toBe('운영시간상 닫힘')
    expect(t('en', 'statusOpenDetail')).toBe('Hours-based open')
    expect(t('ko', 'tagWheelchairLimited')).toBe('휠체어 제한 이용')
    expect(t('ko', 'tagWheelchair')).toBe('휠체어 가능')
    expect(t('ko', 'creditSeoul')).toBe('서울: 공공누리 제1유형')
    expect(t('en', 'attributionOsm')).toBe('© OpenStreetMap contributors (ODbL)')
    expect(t('ko', 'tagCustomers')).toBe('고객 전용')
    expect(t('ko', 'tagFeeUnknown')).toBe('요금 미확인')
  })
})
