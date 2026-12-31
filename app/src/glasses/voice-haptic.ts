/**
 * v1.0.0(#13 voiceHaptic) — 폰 진동·소리(TTS) 탐지 + 호출부(플래그 **기본 OFF**).
 *
 *  - 실기기 근거가 없다(3인 회의: Even Hub 컴패니언 WebView 에서 SpeechSynthesis·navigator.vibrate 동작 미확인).
 *    그래서 v1.0.0 은 **기능 탐지 + 호출부 + 플래그(기본 OFF)** 까지만 넣고, 실기기 1회 검증을 통과하면 ON 으로 바꾼다.
 *  - 매초 읽지 않는다 — 상태 전이(회전 20~30m 전 · 여기서 · 이탈 · 재탐색 완료 · 근처)에서만 짧게 한 번.
 *  - 문구는 5개 국어(ko/en/ja/zh-Hans/zh-Hant) 짧은 한 문장.
 *  - 브라우저/노드 어디서든 돌 수 있게 전역은 인자(env)로 받는다 — 탐지 실패는 조용히 false.
 */
import { MANEUVER_WORDS } from '../core/routing/maneuver.ts'
import type { ManeuverType } from '../core/routing/types.ts'
import { glassesLanguage } from '../i18n/index.ts'

export type VoiceHapticEvent = 'turnSoon' | 'turnHere' | 'offRoute' | 'rerouted' | 'arriving'

export const VOICE_HAPTIC_EVENTS: ReadonlyArray<VoiceHapticEvent> = ['turnSoon', 'turnHere', 'offRoute', 'rerouted', 'arriving']

export interface VoiceHapticCapabilities {
  speech: boolean
  vibrate: boolean
}

export interface VoiceHapticEnv {
  speechSynthesis?: { speak?: (u: unknown) => void; cancel?: () => void } | null
  SpeechSynthesisUtterance?: (new (text: string) => { text: string; lang?: string }) | null
  navigator?: { vibrate?: ((pattern: number | number[]) => boolean) | null } | null
  vibrate?: ((pattern: number | number[]) => boolean) | null
}

/** 기능 탐지 — 있는지만 본다(권한 요청·호출 없음) */
export function detectVoiceHapticCapabilities(env: VoiceHapticEnv | null | undefined = typeof globalThis !== 'undefined' ? (globalThis as unknown as VoiceHapticEnv) : null): VoiceHapticCapabilities {
  const e = env ?? {}
  const speech =
    !!e.speechSynthesis && typeof e.speechSynthesis.speak === 'function' && typeof e.SpeechSynthesisUtterance === 'function'
  const vibrateFn = (e.navigator && typeof e.navigator.vibrate === 'function' ? e.navigator.vibrate : undefined) ?? (typeof e.vibrate === 'function' ? e.vibrate : undefined)
  return { speech, vibrate: typeof vibrateFn === 'function' }
}

const KO_SHORT: Partial<Record<ManeuverType, string>> = {
  slight_left: '왼쪽',
  slight_right: '오른쪽',
  sharp_left: '급좌회전',
  sharp_right: '급우회전',
  uturn: '유턴',
}

function wordFor(type: ManeuverType, lang: 'ko' | 'en' | 'ja' | 'zh-Hans' | 'zh-Hant'): string {
  const base: ManeuverType = type === 'depart' ? 'straight' : type
  const w = MANEUVER_WORDS[base]?.[lang] ?? MANEUVER_WORDS.straight[lang]
  if (lang === 'en' && base === 'uturn') return 'U-turn'
  if (lang === 'en' && w === 'Go straight') return 'Straight'
  return w
}

/** 상태 전이 1건의 짧은 문구(5개 국어) — 매초 반복용 아님 */
export function voiceHapticCopy(event: VoiceHapticEvent, lang: string, maneuver: ManeuverType = 'straight'): string {
  const l = glassesLanguage(lang)
  switch (event) {
    case 'turnSoon': {
      if (l === 'ko') return `잠시 후 ${KO_SHORT[maneuver] ?? wordFor(maneuver, 'ko')}하세요`
      if (l === 'en') return `${wordFor(maneuver, 'en')} soon`
      if (l === 'ja') return `まもなく${wordFor(maneuver, 'ja')}です`
      if (l === 'zh-Hans') return `即将${wordFor(maneuver, 'zh-Hans')}`
      return `即將${wordFor(maneuver, 'zh-Hant')}`
    }
    case 'turnHere': {
      if (l === 'ko') return `여기서 ${KO_SHORT[maneuver] ?? wordFor(maneuver, 'ko')}하세요`
      if (l === 'en') return `${wordFor(maneuver, 'en')} here`
      if (l === 'ja') return `ここで${wordFor(maneuver, 'ja')}してください`
      if (l === 'zh-Hans') return `请在此${wordFor(maneuver, 'zh-Hans')}`
      return `請在此${wordFor(maneuver, 'zh-Hant')}`
    }
    case 'offRoute':
      if (l === 'ko') return '경로를 다시 확인합니다'
      if (l === 'en') return 'Checking your route'
      if (l === 'ja') return '経路を確認します'
      if (l === 'zh-Hans') return '正在重新确认路线'
      return '正在重新確認路線'
    case 'rerouted':
      if (l === 'ko') return '새로운 경로로 안내합니다'
      if (l === 'en') return 'Guiding on the new route'
      if (l === 'ja') return '新しい経路で案内します'
      if (l === 'zh-Hans') return '已按新路线导航'
      return '已按新路線導航'
    case 'arriving':
    default:
      if (l === 'ko') return '화장실 근처입니다'
      if (l === 'en') return 'Restroom is nearby'
      if (l === 'ja') return 'トイレの近くです'
      if (l === 'zh-Hans') return '快到厕所了'
      return '快到廁所了'
  }
}

/** 진동 패턴(ms) — 짧게 한 번. 회전 임박은 짧게, 이탈은 길게 */
export function voiceHapticVibrationPattern(event: VoiceHapticEvent): number | number[] {
  switch (event) {
    case 'turnSoon':
      return 80
    case 'turnHere':
      return [120, 60, 120]
    case 'offRoute':
      return 300
    case 'rerouted':
      return [60, 40, 60]
    case 'arriving':
    default:
      return 200
  }
}

export interface VoiceHapticControllerOpts {
  /** v1.0.0 기본 OFF — 플래그 `voiceHaptic` 가 true 일 때만 켠다 */
  enabled: boolean
  env?: VoiceHapticEnv | null
  /** 현재 표시 언어 */
  getLang?: () => string
  now?: () => number
  /** 같은 이벤트를 이 간격(ms) 안에 다시 내지 않는다(매초 반복 방지) */
  minGapMs?: number
}

export interface VoiceHapticResult {
  spoken: boolean
  vibrated: boolean
  skipped: 'disabled' | 'unsupported' | 'dedupe' | null
}

export class VoiceHapticController {
  private readonly enabled: boolean
  private readonly env: VoiceHapticEnv
  private readonly getLang: () => string
  private readonly now: () => number
  private readonly minGapMs: number
  private readonly caps: VoiceHapticCapabilities
  private lastAt: Partial<Record<VoiceHapticEvent, number>> = {}
  /** 테스트·진단용 — 마지막으로 낸 이벤트 */
  lastEvent: VoiceHapticEvent | null = null

  constructor(opts: VoiceHapticControllerOpts) {
    this.enabled = opts.enabled === true
    this.env = opts.env ?? (typeof globalThis !== 'undefined' ? (globalThis as unknown as VoiceHapticEnv) : {})
    this.getLang = opts.getLang ?? (() => 'en')
    this.now = opts.now ?? (() => Date.now())
    this.minGapMs = Math.max(0, opts.minGapMs ?? 1500)
    this.caps = detectVoiceHapticCapabilities(this.env)
  }

  get active(): boolean {
    return this.enabled && (this.caps.speech || this.caps.vibrate)
  }

  capabilities(): VoiceHapticCapabilities {
    return { ...this.caps }
  }

  /** 상태 전이 1건을 소리·진동으로 낸다. 플래그 OFF·미지원·중복이면 아무것도 하지 않는다 */
  emit(event: VoiceHapticEvent, maneuver: ManeuverType = 'straight'): VoiceHapticResult {
    const none = (skipped: VoiceHapticResult['skipped']): VoiceHapticResult => ({ spoken: false, vibrated: false, skipped })
    if (!this.enabled) return none('disabled')
    if (!this.caps.speech && !this.caps.vibrate) return none('unsupported')
    const t = this.now()
    const prev = this.lastAt[event]
    if (prev != null && t - prev < this.minGapMs) return none('dedupe')
    this.lastAt[event] = t
    this.lastEvent = event
    let spoken = false
    let vibrated = false
    if (this.caps.vibrate) {
      try {
        const fn = (this.env.navigator && typeof this.env.navigator.vibrate === 'function' ? this.env.navigator.vibrate : this.env.vibrate) as (p: number | number[]) => boolean
        fn.call(this.env.navigator ?? this.env, voiceHapticVibrationPattern(event))
        vibrated = true
      } catch {
        vibrated = false
      }
    }
    if (this.caps.speech) {
      try {
        const Utter = this.env.SpeechSynthesisUtterance!
        const u = new Utter(voiceHapticCopy(event, this.getLang(), maneuver))
        try {
          u.lang = glassesLanguage(this.getLang())
        } catch {
          /* ignore */
        }
        this.env.speechSynthesis!.speak!(u)
        spoken = true
      } catch {
        spoken = false
      }
    }
    return { spoken, vibrated, skipped: null }
  }

  /** 이동 세션 시작 시 중복 방지 기준 시각을 비운다 */
  reset(): void {
    this.lastAt = {}
    this.lastEvent = null
  }
}
