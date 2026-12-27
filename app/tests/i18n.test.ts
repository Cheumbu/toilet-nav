import { describe, expect, it } from 'vitest'
import {
  COMPLETE_LANGUAGES, MESSAGES, SUPPORTED_LANGUAGES, dictionary, en, glassesLanguage, hasCompleteMessages,
  isGlassesGlyphSupported, ja, ko, resolveLanguage, t,
} from '../src/i18n/index.ts'

describe('i18n 3개 언어 (en·ko·ja)', () => {
  it('supported_languages = en, ko, ja — 선언한 언어가 모두 완성 사전을 가진다', () => {
    expect([...SUPPORTED_LANGUAGES]).toEqual(['en', 'ko', 'ja'])
    expect([...COMPLETE_LANGUAGES]).toEqual(['en', 'ko', 'ja'])
    expect(Object.keys(MESSAGES).sort()).toEqual(['en', 'ja', 'ko'])
  })

  it('en·ko·ja 모든 키가 비어 있지 않다', () => {
    const keys = Object.keys(en) as Array<keyof typeof en>
    expect(keys.length).toBeGreaterThan(60)
    for (const k of keys) {
      expect(typeof en[k]).toBe('string')
      expect(ko[k].trim().length, `ko.${k}`).toBeGreaterThan(0)
      expect(ja[k].trim().length, `ja.${k}`).toBeGreaterThan(0)
    }
    expect(Object.keys(ko).sort()).toEqual([...keys].sort())
    expect(Object.keys(ja).sort()).toEqual([...keys].sort())
  })

  it('지원 밖 언어(de/fr/es/it/zh/ar/th)는 해석 시 en', () => {
    for (const tag of ['de', 'fr', 'es', 'it', 'zh-Hans', 'ar-SA', 'th-TH', 'hi-IN']) {
      expect(resolveLanguage(tag)).toBe('en')
    }
    expect(hasCompleteMessages('en')).toBe(true)
    expect(dictionary('en')).toBe(en)
    expect(t('de', 'statusOpen')).toBe(en.statusOpen)
    expect(t('ar', 'arriveConfirm')).toBe(en.arriveConfirm)
  })

  it('resolveLanguage — BCP-47 태그 정규화, 지원 밖은 en', () => {
    expect(resolveLanguage('ko-KR')).toBe('ko')
    expect(resolveLanguage('ja_JP')).toBe('ja')
    expect(resolveLanguage('en-US')).toBe('en')
    expect(resolveLanguage(null)).toBe('en')
    expect(resolveLanguage('')).toBe('en')
  })

  it('안경 표시 언어 — en·ko·ja', () => {
    expect(glassesLanguage('ko')).toBe('ko')
    expect(glassesLanguage('ja')).toBe('ja')
    expect(glassesLanguage('en')).toBe('en')
    expect(glassesLanguage('de')).toBe('en')
    expect(glassesLanguage('ar')).toBe('en')
    expect(glassesLanguage('ko-KR')).toBe('ko')
    expect(isGlassesGlyphSupported('ko')).toBe(true)
    expect(isGlassesGlyphSupported('ja-JP')).toBe(true)
    expect(isGlassesGlyphSupported('ar')).toBe(false)
    expect(isGlassesGlyphSupported('de')).toBe(false)
  })

  it('자리표시자 치환', () => {
    expect(t('ko', 'closedUntil', { time: '22:00' })).toBe('닫힘 22:00까지')
    expect(t('en', 'opensAt', { time: '06:00' })).toBe('Opens 06:00')
    expect(t('ja', 'closesAt', { time: '21:30' })).toBe('21:30に閉まる')
    expect(t('de', 'opensAt', { time: '06:00' })).toBe('Opens 06:00')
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
