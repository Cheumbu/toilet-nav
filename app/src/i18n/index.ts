/**
 * i18n.
 *
 * - Even Hub `supported_languages` (app.json) = `en`, `ko`, `ja`, `zh-Hans`, `zh-Hant` — the five complete dictionaries.
 * - v0.6.1: Simplified + Traditional Chinese. Locale detection:
 *     zh-TW / zh-HK / zh-MO / zh-Hant* → zh-Hant, any other zh* → zh-Hans
 *   (script subtag wins when present; otherwise the region decides).
 * - The phone system language selects the language; anything else resolves to English.
 * - G2 fonts have no Arabic/Thai/Devanagari glyphs — those already resolve to English.
 * - No emoji.
 */
import { en, type MessageKey } from './en.ts'
import { ko } from './ko.ts'
import { ja } from './ja.ts'
import { zhHans } from './zh-Hans.ts'
import { zhHant } from './zh-Hant.ts'

export type { MessageKey }
export { en, ko, ja, zhHans, zhHant }

export const SUPPORTED_LANGUAGES = ['en', 'ko', 'ja', 'zh-Hans', 'zh-Hant'] as const
export type Lang = (typeof SUPPORTED_LANGUAGES)[number]

export const COMPLETE_LANGUAGES = ['en', 'ko', 'ja', 'zh-Hans', 'zh-Hant'] as const
export type CompleteLang = (typeof COMPLETE_LANGUAGES)[number]

export const DEFAULT_LANGUAGE: Lang = 'en'

export const MESSAGES: Record<Lang, Record<MessageKey, string>> = { en, ko, ja, 'zh-Hans': zhHans, 'zh-Hant': zhHant }

/** Native language names shown in the language picker (never translated). */
export const LANGUAGE_LABELS: Record<Lang, string> = {
  ko: '한국어',
  en: 'English',
  ja: '日本語',
  'zh-Hans': '简体中文',
  'zh-Hant': '繁體中文',
}

const LANG_SET = new Set<string>(SUPPORTED_LANGUAGES)

/** Regions that write Traditional Chinese when no script subtag is given. */
const HANT_REGIONS = new Set(['tw', 'hk', 'mo'])

/**
 * BCP-47 태그/시스템 언어 → 지원 5개 언어. 지원 밖이면 en.
 *  - `zh` + script: `zh-Hant*` → zh-Hant, `zh-Hans*` → zh-Hans
 *  - `zh` + region: TW / HK / MO → zh-Hant, 그 외 → zh-Hans
 *  - `zh` 단독 → zh-Hans
 */
export function resolveLanguage(tag?: string | null): Lang {
  return resolveLanguageStrict(tag) ?? DEFAULT_LANGUAGE
}

/** 지원 5개 언어면 그 언어, 지원 밖이면 null (fallback 없음 — 글리프 지원 판정용) */
function resolveLanguageStrict(tag?: string | null): Lang | null {
  if (!tag) return null
  const parts = String(tag).trim().toLowerCase().replace(/_/g, '-').split('-').filter(Boolean)
  const primary = parts[0] ?? ''
  if (primary === 'zh') {
    const rest = parts.slice(1)
    if (rest.some((p) => p === 'hant')) return 'zh-Hant'
    if (rest.some((p) => p === 'hans')) return 'zh-Hans'
    if (rest.some((p) => HANT_REGIONS.has(p))) return 'zh-Hant'
    return 'zh-Hans'
  }
  if (LANG_SET.has(primary)) return primary as Lang
  return null
}

export function hasCompleteMessages(lang: Lang): lang is CompleteLang {
  return (COMPLETE_LANGUAGES as readonly string[]).includes(lang)
}

/** 안경(G2) 표시용 언어 — 5개 언어 완성, 그 밖은 en fallback */
export function glassesLanguage(lang: Lang | string): CompleteLang {
  const l = resolveLanguage(lang)
  return hasCompleteMessages(l) ? l : 'en'
}

/** 요청한 언어가 안경에서 그대로 표시되는가 (zh-Hans / zh-Hant 포함) */
export function isGlassesGlyphSupported(lang: Lang | string): boolean {
  const l = resolveLanguageStrict(lang)
  return l != null && (COMPLETE_LANGUAGES as readonly string[]).includes(l)
}

export function dictionary(lang: Lang): Record<MessageKey, string> {
  return MESSAGES[lang] ?? en
}

/** 키 조회 — 미지원 언어는 en 사전. `{name}` 자리표시자 치환. */
export function t(lang: Lang | string, key: MessageKey, params?: Record<string, string | number>): string {
  const l = resolveLanguage(lang)
  const dict = dictionary(l)
  let msg = dict[key] ?? en[key]
  if (params) {
    for (const [k, v] of Object.entries(params)) msg = msg.split(`{${k}}`).join(String(v))
  }
  return msg
}

/** UI 문자열의 24h 시계 라벨(HH:MM)은 언어와 무관하게 숫자만 쓴다 — en-US 12h 변환은 표시 정책 */
export function formatHourLabel(hhmm: string, lang: Lang, use12h = false): string {
  if (!use12h) return hhmm
  const [h, m] = hhmm.split(':').map(Number)
  const suffix = h < 12 ? 'AM' : 'PM'
  const h12 = h % 12 === 0 ? 12 : h % 12
  return `${h12}:${String(m).padStart(2, '0')} ${suffix}`
}
