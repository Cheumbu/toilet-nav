/**
 * 다국어 i18n 골격.
 *
 * - Even Hub `supported_languages` 8개 선언: en, de, fr, es, it, zh, ja, ko
 * - 1차 완성: en · ko · ja — 나머지 5개(de/fr/es/it/zh)는 `en` fallback
 * - G2 안경 글리프: 라틴·키릴·그리스·CJK(한글·가나·중국어)만 렌더. 아랍·히브리(RTL)·태국·데바나가리·벵골·타밀 등
 *   미지원 글리프 언어는 안경 표시에서 `en` fallback (폰 companion 에서만 확장)
 * - 이모지 없음
 */
import { en, type MessageKey } from './en.ts'
import { ko } from './ko.ts'
import { ja } from './ja.ts'

export type { MessageKey }
export { en, ko, ja }

export const SUPPORTED_LANGUAGES = ['en', 'de', 'fr', 'es', 'it', 'zh', 'ja', 'ko'] as const
export type Lang = (typeof SUPPORTED_LANGUAGES)[number]

/** 1차 완성 언어 — 안경(glasses)에서 이 3개만 쓴다 */
export const COMPLETE_LANGUAGES = ['en', 'ko', 'ja'] as const
export type CompleteLang = (typeof COMPLETE_LANGUAGES)[number]

export const DEFAULT_LANGUAGE: Lang = 'en'

/** 완성 사전이 있는 언어(나머지는 en fallback) */
export const MESSAGES: Partial<Record<Lang, Record<MessageKey, string>>> = { en, ko, ja }

const LANG_SET = new Set<string>(SUPPORTED_LANGUAGES)

/** BCP-47 태그/시스템 언어 → 지원 8개 언어. 지원 밖이면 en. */
export function resolveLanguage(tag?: string | null): Lang {
  if (!tag) return DEFAULT_LANGUAGE
  const primary = String(tag).trim().toLowerCase().replace(/_/g, '-').split('-')[0]
  if (primary === 'zh') return 'zh'      // zh-Hans / zh-Hant / zh-CN 모두 매니페스트에는 zh
  if (LANG_SET.has(primary)) return primary as Lang
  return DEFAULT_LANGUAGE
}

export function hasCompleteMessages(lang: Lang): lang is CompleteLang {
  return (COMPLETE_LANGUAGES as readonly string[]).includes(lang)
}

/** 안경(G2) 표시용 언어 — en·ko·ja 완성 + 그 밖(미완성·미지원 글리프)은 en fallback */
export function glassesLanguage(lang: Lang | string): CompleteLang {
  const l = resolveLanguage(lang)
  return hasCompleteMessages(l) ? l : 'en'
}

/** 요청한 언어가 안경에서 그대로(그 글리프로) 표시되는가 — en·ko·ja 만 true, 나머지·미지원 글리프는 en fallback */
export function isGlassesGlyphSupported(lang: Lang | string): boolean {
  const primary = String(lang ?? '').trim().toLowerCase().replace(/_/g, '-').split('-')[0]
  return (COMPLETE_LANGUAGES as readonly string[]).includes(primary)
}

export function dictionary(lang: Lang): Record<MessageKey, string> {
  return MESSAGES[lang] ?? en
}

/** 키 조회 — 미완성 언어는 en 사전으로 fallback. `{name}` 자리표시자 치환. */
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
