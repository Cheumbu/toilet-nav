/**
 * v0.6.1 — 폰 화면 언어 선택(사용자 지정)·영구 저장·시스템 로케일 자동 감지.
 *
 *  - 선택값: `auto` | `ko` | `en` | `ja` | `zh-Hans` | `zh-Hant`
 *  - 저장 키: `config.UI_LANG_STORAGE_KEY` (`tn.ui.lang.v1`)
 *  - 우선순위: 저장된 사용자 선택 → 없거나 `auto` 면 시스템/브라우저 로케일 자동 감지
 *      zh-TW / zh-HK / zh-MO / zh-Hant* → zh-Hant, 그 외 zh* → zh-Hans,
 *      ja* → ja, ko* → ko, 그 외 → en  (i18n `resolveLanguage` 와 같은 규칙)
 *  - 저장소: Even Hub host `bridge.setLocalStorage` 우선(앱 재시작에도 유지) → 없거나 실패하면 `localStorage`
 */
import { UI_LANG_STORAGE_KEY } from './config.ts'
import { resolveLanguage, SUPPORTED_LANGUAGES, type Lang } from './i18n/index.ts'

export type LangPref = 'auto' | Lang

export const LANG_PREFS: readonly LangPref[] = ['auto', ...SUPPORTED_LANGUAGES]
export const DEFAULT_LANG_PREF: LangPref = 'auto'

export function isLangPref(v: unknown): v is LangPref {
  return typeof v === 'string' && (LANG_PREFS as readonly string[]).includes(v)
}

/** 저장소에서 읽은 값 정규화 — 모르는 값·빈 값은 `auto` */
export function parseLangPref(raw: unknown): LangPref {
  if (raw == null) return DEFAULT_LANG_PREF
  const v = String(raw).trim()
  if (!v) return DEFAULT_LANG_PREF
  if (isLangPref(v)) return v
  const lower = v.toLowerCase()
  if (lower === 'auto' || lower === 'system') return DEFAULT_LANG_PREF
  // 저장값이 로케일 태그(예: zh-TW)로 들어온 경우도 같은 규칙으로 해석
  const primary = lower.replace(/_/g, '-').split('-')[0]
  if (primary === 'zh' || primary === 'ja' || primary === 'ko') return resolveLanguage(v)
  return DEFAULT_LANG_PREF
}

/** 선택값 + 시스템 태그 → 실제 표시 언어 */
export function effectiveLanguage(pref: LangPref, systemTag?: string | null): Lang {
  return pref === 'auto' ? resolveLanguage(systemTag) : pref
}

export interface LangPrefBridge {
  getLocalStorage?(key: string): Promise<string | null | undefined> | string | null | undefined
  setLocalStorage?(key: string, value: string): Promise<boolean | void> | boolean | void
}

export interface LangPrefLocalStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

export interface LangPrefStoreDeps {
  bridge?: LangPrefBridge | null
  local?: LangPrefLocalStorage | null
  key?: string
}

export interface LangPrefStore {
  readonly key: string
  /** 저장된 선택값 — 없으면 `auto` */
  load(): Promise<LangPref>
  /** 선택값 저장 — host localStorage 우선, 실패하면 localStorage */
  save(pref: LangPref): Promise<void>
}

export function createLangPrefStore(deps: LangPrefStoreDeps = {}): LangPrefStore {
  const key = deps.key ?? UI_LANG_STORAGE_KEY

  async function readRaw(): Promise<string | null> {
    const b = deps.bridge
    if (b && typeof b.getLocalStorage === 'function') {
      try {
        const v = await b.getLocalStorage(key)
        if (typeof v === 'string' && v.trim() !== '') return v
      } catch {
        /* fall through to localStorage */
      }
    }
    try {
      const v = deps.local?.getItem(key)
      if (typeof v === 'string' && v.trim() !== '') return v
    } catch {
      /* ignore */
    }
    return null
  }

  async function writeRaw(value: string): Promise<void> {
    let saved = false
    const b = deps.bridge
    if (b && typeof b.setLocalStorage === 'function') {
      try {
        const ok = await b.setLocalStorage(key, value)
        saved = ok !== false
      } catch {
        saved = false
      }
    }
    if (!saved) {
      try {
        deps.local?.setItem(key, value)
      } catch {
        /* ignore */
      }
    }
  }

  // v0.6.3 LN-04 — 저장 요청을 직렬화하고 '마지막 선택 우선'으로 합친다.
  //  빠른 연속 언어 변경(한국어→일본어→중국어)에서 저장 완료 순서가 뒤엎여 이전 언어로 돌아가는 것을 막는다.
  let writeChain: Promise<void> = Promise.resolve()
  let pendingValue: string | null = null

  return {
    key,
    async load() {
      return parseLangPref(await readRaw())
    },
    async save(pref: LangPref) {
      pendingValue = pref
      const run = writeChain.then(async () => {
        const v = pendingValue
        pendingValue = null
        if (v != null) await writeRaw(v)
      })
      writeChain = run.catch(() => undefined)
      await run
    },
  }
}

/** 브라우저 환경의 localStorage 어댑터(없으면 null) */
export function browserLocalStorage(): LangPrefLocalStorage | null {
  try {
    if (typeof globalThis !== 'undefined' && (globalThis as { localStorage?: LangPrefLocalStorage }).localStorage) {
      return (globalThis as { localStorage?: LangPrefLocalStorage }).localStorage ?? null
    }
  } catch {
    /* access can throw in some WebViews */
  }
  return null
}
