import { describe, expect, it } from 'vitest'
import {
  COMPLETE_LANGUAGES, MESSAGES, SUPPORTED_LANGUAGES, dictionary, en, glassesLanguage, hasCompleteMessages,
  isGlassesGlyphSupported, ja, ko, resolveLanguage, t,
} from '../src/i18n/index.ts'

describe('i18n 8개 언어 골격', () => {
  it('supported_languages 8개 선언', () => {
    expect([...SUPPORTED_LANGUAGES]).toEqual(['en', 'de', 'fr', 'es', 'it', 'zh', 'ja', 'ko'])
    expect([...COMPLETE_LANGUAGES]).toEqual(['en', 'ko', 'ja'])
  })

  it('en·ko·ja 1차 완성 — 모든 키가 비어 있지 않다', () => {
    const keys = Object.keys(en) as Array<keyof typeof en>
    expect(keys.length).toBeGreaterThan(40)
    for (const k of keys) {
      expect(typeof en[k]).toBe('string')
      expect(ko[k].trim().length, `ko.${k}`).toBeGreaterThan(0)
      expect(ja[k].trim().length, `ja.${k}`).toBeGreaterThan(0)
    }
    expect(Object.keys(ko).sort()).toEqual([...keys].sort())
    expect(Object.keys(ja).sort()).toEqual([...keys].sort())
  })

  it('나머지 5개(de/fr/es/it/zh)는 en fallback', () => {
    for (const lang of ['de', 'fr', 'es', 'it', 'zh'] as const) {
      expect(hasCompleteMessages(lang)).toBe(false)
      expect(MESSAGES[lang]).toBeUndefined()
      expect(dictionary(lang)).toBe(en)
      expect(t(lang, 'statusOpen')).toBe(en.statusOpen)
      expect(t(lang, 'arriveConfirm')).toBe(en.arriveConfirm)
    }
  })

  it('resolveLanguage — BCP-47 태그 정규화, 지원 밖은 en', () => {
    expect(resolveLanguage('ko-KR')).toBe('ko')
    expect(resolveLanguage('ja_JP')).toBe('ja')
    expect(resolveLanguage('zh-Hans')).toBe('zh')
    expect(resolveLanguage('zh-Hant-TW')).toBe('zh')
    expect(resolveLanguage('de-AT')).toBe('de')
    expect(resolveLanguage('fr')).toBe('fr')
    expect(resolveLanguage('en-US')).toBe('en')
    expect(resolveLanguage('ar-SA')).toBe('en') // 미지원 → en
    expect(resolveLanguage('th-TH')).toBe('en')
    expect(resolveLanguage('hi-IN')).toBe('en')
    expect(resolveLanguage(null)).toBe('en')
    expect(resolveLanguage('')).toBe('en')
  })

  it('안경 표시 언어 — en·ko·ja 외에는 en fallback (미지원 글리프 포함)', () => {
    expect(glassesLanguage('ko')).toBe('ko')
    expect(glassesLanguage('ja')).toBe('ja')
    expect(glassesLanguage('en')).toBe('en')
    expect(glassesLanguage('de')).toBe('en')
    expect(glassesLanguage('zh')).toBe('en') // 글리프는 있지만 1차 완성 아님 → en
    expect(glassesLanguage('ar')).toBe('en')
    expect(glassesLanguage('th')).toBe('en')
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
    expect(t('de', 'opensAt', { time: '06:00' })).toBe('Opens 06:00') // fallback en
  })

  it('언어별 표기 예', () => {
    expect(t('ko', 'statusOpen')).toBe('열림')
    expect(t('en', 'statusOpen')).toBe('Open')
    expect(t('ja', 'statusOpen')).toBe('営業中')
    expect(t('ko', 'arriveConfirm')).toBe('도착 · 주변 확인')
    expect(t('ko', 'sourceSeoulBadge')).toBe('서울시 상세')
    expect(t('ko', 'sketchDisclaimer')).toBe('약도 · 안내 아님')
  })
})
