/**
 * BYOK 라우팅 설정 저장(v0.4.0) — 키·provider·1회 동의·일일 호출 카운터.
 *
 * - 우선 Even Hub `bridge.setLocalStorage` / `getLocalStorage`(host-backed, Promise<boolean> 반환 확인).
 *   미지원 환경(테스트·브라우저)만 메모리 fallback. setLocalStorage 가 false 를 주면 저장 실패로 보고한다.
 * - **키는 이 기기의 host 저장소에만** 둔다 — 개발자 서버로 보내지 않는다. 화면에는 `ey...****` 로만 표시.
 * - 일일 카운터는 `{date, count}` 만 저장한다 — **좌표·키를 넣지 않는다**. 날짜(로컬 YYYY-MM-DD)가 바뀌면 0부터.
 * - 키 삭제는 즉시 빈 문자열로 덮어쓴다.
 */
import { ROUTE_DAILY_CAP } from '../../config.ts'
import type { ProviderId } from './types.ts'

export interface RoutingStorageLike {
  /** 진단·스냅샷 표시용(메모리 저장소면 'memory') */
  kind?: 'memory' | 'host'
  setLocalStorage?(key: string, value: string): Promise<boolean>
  getLocalStorage?(key: string): Promise<string>
}

export const ROUTING_STORAGE_KEYS = {
  provider: 'tn.routing.v1.provider',
  key: (p: ProviderId) => `tn.routing.v1.key.${p}`,
  consent: 'tn.routing.v1.consent',
  daily: 'tn.routing.v1.daily',
  /** v0.6.3 — 도보 경로 모드: 'basic'(직선 안내 전용 · 외부 호출 0회) | 'key'(본인 키로 실제 경로) */
  mode: 'tn.routing.v1.mode',
  /** v0.8.0 — 자동 재탐색(기본은 v1.0.0 부터 ON — 명시 '0' 이면 OFF) */
  autoReroute: 'tn.routing.v1.autoReroute',
} as const

/** v0.6.3 — 도보 경로 모드. 'basic' 이면 키가 있어도 외부 도보 경로 API 를 부르지 않는다. */
export type RoutingMode = 'basic' | 'key'

export function parseRoutingMode(raw: unknown): RoutingMode | null {
  const v = String(raw ?? '').trim()
  return v === 'key' || v === 'basic' ? v : null
}

export function maskKey(key: string | null | undefined): string {
  const s = (key ?? '').trim()
  if (!s) return ''
  if (s.length <= 4) return '****'
  return `${s.slice(0, 2)}...****`
}

export function localDateKey(d: Date): string {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

export interface RoutingSettingsSnapshot {
  provider: ProviderId
  hasKey: Record<ProviderId, boolean>
  maskedKey: Record<ProviderId, string>
  consent: boolean
  /** v0.6.3 — 저장된 도보 경로 모드 */
  mode: RoutingMode
  /** v0.8.0 → v1.0.0 — 자동 재탐색(미저장 시 기본 ON · 사용자가 명시로 끄면 '0') */
  autoReroute: boolean
  /** v1.0.0 — 사용자가 명시로 저장한 값이 있는지('1' 또는 '0') */
  autoRerouteExplicit: boolean
  dailyDate: string
  dailyCount: number
  dailyCap: number
  storage: 'host' | 'memory' | 'failed'
}

export interface RoutingSettingsOpts {
  now?: () => Date
  /** v1.0.0(#10) — 저장값이 없을 때 자동 재탐색 기본값(기본 true · 롤백 플래그면 false) */
  autoRerouteDefault?: boolean
}

/** 메모리 저장소(테스트·host 미지원 환경) */
export function createMemoryRoutingStorage(): RoutingStorageLike & { dump(): Record<string, string> } {
  const map = new Map<string, string>()
  return {
    kind: 'memory' as const,
    async setLocalStorage(key: string, value: string) {
      map.set(key, value)
      return true
    },
    async getLocalStorage(key: string) {
      return map.get(key) ?? ''
    },
    dump() {
      return Object.fromEntries(map.entries())
    },
  }
}

export class RoutingSettingsStore {
  private storage: RoutingStorageLike | null
  private now: () => Date
  private autoRerouteDefault: boolean
  private mem = new Map<string, string>()
  private state: RoutingSettingsSnapshot = {
    provider: 'ors',
    hasKey: { ors: false, tmap: false },
    maskedKey: { ors: '', tmap: '' },
    consent: false,
    mode: 'basic',
    autoReroute: true,
    autoRerouteExplicit: false,
    dailyDate: '',
    dailyCount: 0,
    dailyCap: ROUTE_DAILY_CAP,
    storage: 'memory',
  }
  private keys: Partial<Record<ProviderId, string>> = {}
  private hostWriteFailed = false
  /** v1.0.0 — 마지막으로 읽은 autoReroute 저장값이 명시('1'/'0')인지 */
  private autoExplicit = false
  /** v0.7.1 F-05 — 설정 변경 세대(키 저장/삭제·provider·모드·동의·load). 진행 중 요청의 늦은 응답 검증 키 */
  private _revision = 0
  /** v0.7.1 F-05 — 동의 세대(동의 저장/철회). 동의 철회 이후 도착한 응답을 즉시 폐기하는 검증 키 */
  private _consentRevision = 0

  constructor(storage?: RoutingStorageLike | null, opts: RoutingSettingsOpts = {}) {
    this.storage = storage ?? null
    this.now = opts.now ?? (() => new Date())
    // v1.0.0(#10) — 미저장 시 기본 ON. 롤백 플래그(autoRerouteDefault=false)면 v0.9.6 처럼 기본 OFF
    this.autoRerouteDefault = opts.autoRerouteDefault !== false
    this.state.autoReroute = this.autoRerouteDefault
  }

  /** 브리지 획득 뒤 host 저장소를 붙인다(main.ts). */
  attachStorage(storage: RoutingStorageLike | null): void {
    this.storage = storage
  }

  private hasHost(): boolean {
    return !!(
      this.storage &&
      typeof this.storage.getLocalStorage === 'function' &&
      typeof this.storage.setLocalStorage === 'function'
    )
  }

  private async read(key: string): Promise<string> {
    if (this.hasHost()) {
      try {
        const v = await this.storage!.getLocalStorage!(key)
        return typeof v === 'string' ? v : ''
      } catch {
        /* host 읽기 실패 → 메모리 값 */
      }
    }
    return this.mem.get(key) ?? ''
  }

  private async write(key: string, value: string): Promise<boolean> {
    if (this.hasHost()) {
      try {
        const ok = await this.storage!.setLocalStorage!(key, value)
        if (ok === false) {
          this.hostWriteFailed = true
          return false
        }
      } catch {
        this.hostWriteFailed = true
        return false
      }
    }
    this.mem.set(key, value)
    return true
  }

  /** v0.7.1 F-05 — 설정 변경 세대(변경할 때마다 증가) */
  get revision(): number {
    return this._revision
  }

  /** v0.7.1 F-05 — 동의 세대(동의 저장/철회 때마다 증가) */
  get consentRevision(): number {
    return this._consentRevision
  }

  /** host 저장소에서 설정을 읽어 메모리 상태로 올린다. */
  async load(): Promise<void> {
    this.hostWriteFailed = false
    const prevConsent = this.state.consent
    const providerRaw = (await this.read(ROUTING_STORAGE_KEYS.provider)).trim()
    const provider: ProviderId = providerRaw === 'tmap' ? 'tmap' : 'ors'
    const orsKey = (await this.read(ROUTING_STORAGE_KEYS.key('ors'))).trim()
    const tmapKey = (await this.read(ROUTING_STORAGE_KEYS.key('tmap'))).trim()
    const consentRaw = (await this.read(ROUTING_STORAGE_KEYS.consent)).trim()
    const modeRaw = parseRoutingMode(await this.read(ROUTING_STORAGE_KEYS.mode))
    const autoRerouteRaw = (await this.read(ROUTING_STORAGE_KEYS.autoReroute)).trim()
    const dailyRaw = await this.read(ROUTING_STORAGE_KEYS.daily)
    let dailyDate = ''
    let dailyCount = 0
    try {
      const parsed = dailyRaw ? JSON.parse(dailyRaw) : null
      if (parsed && typeof parsed.date === 'string' && Number.isFinite(Number(parsed.count))) {
        dailyDate = parsed.date
        dailyCount = Math.max(0, Math.floor(Number(parsed.count)))
      }
    } catch {
      /* 망가진 카운터는 0으로 */
    }
    const today = localDateKey(this.now())
    if (dailyDate !== today) {
      dailyDate = today
      dailyCount = 0
    }
    this.keys = {}
    if (orsKey) this.keys.ors = orsKey
    if (tmapKey) this.keys.tmap = tmapKey
    // v0.6.3 — 저장된 모드가 없으면 기존 동작과 같게: 키가 있으면 'key', 없으면 'basic'
    const mode: RoutingMode = modeRaw ?? (orsKey || tmapKey ? 'key' : 'basic')
    // v1.0.0(#10) — 저장값 해석: '1' → ON · '0' → OFF(사용자가 명시로 끔) · 미저장 → 기본값(기본 ON)
    let autoReroute: boolean
    if (autoRerouteRaw === '1') autoReroute = true
    else if (autoRerouteRaw === '0') autoReroute = false
    else autoReroute = this.autoRerouteDefault
    this.autoExplicit = autoRerouteRaw === '1' || autoRerouteRaw === '0'
    this.state = {
      provider,
      hasKey: { ors: !!orsKey, tmap: !!tmapKey },
      maskedKey: { ors: maskKey(orsKey), tmap: maskKey(tmapKey) },
      consent: consentRaw === '1' || consentRaw.startsWith('2'),
      mode,
      autoReroute,
      autoRerouteExplicit: this.autoExplicit,
      dailyDate,
      dailyCount,
      dailyCap: ROUTE_DAILY_CAP,
      storage: this.hasHost() ? 'host' : 'memory',
    }
    this._revision++
    if (this.state.consent !== prevConsent) this._consentRevision++
  }

  get provider(): ProviderId {
    return this.state.provider
  }

  /** v0.6.3 — 현재 도보 경로 모드 */
  get mode(): RoutingMode {
    return this.state.mode
  }

  /** v0.8.0 → v1.0.0 — 자동 재탐색 설정(기본 ON · 명시 '0' 이면 OFF). 실제 동작은 routingAvailable() 과 함께 판단한다 */
  get autoReroute(): boolean {
    return this.state.autoReroute
  }

  /** v1.0.0 — 저장값이 명시('1'/'0')인지(롤백 플래그 판정용) */
  get autoRerouteExplicit(): boolean {
    return this.autoExplicit
  }

  /**
   * v1.0.0(#10) — 자동 재탐색 토글 저장. 켜면 '1', 끄면 '0'(명시 OFF — 저장값이 없을 때의 기본 ON 을 덮는 표시).
   * 저장에 성공하면 settingsRevision 을 올려 진행 중 요청의 늦은 응답 검증에 반영한다.
   */
  async setAutoReroute(on: boolean): Promise<boolean> {
    const next = on === true
    const ok = await this.write(ROUTING_STORAGE_KEYS.autoReroute, next ? '1' : '0')
    if (ok) {
      this.state.autoReroute = next
      this.state.autoRerouteExplicit = true
      this.autoExplicit = true
      this._revision++
    }
    return ok
  }

  /** v0.6.3 — 도보 경로 모드 저장('basic' 이면 키가 있어도 외부 호출 0회) */
  async setMode(mode: RoutingMode): Promise<boolean> {
    const next: RoutingMode = mode === 'key' ? 'key' : 'basic'
    this.state.mode = next
    this._revision++
    try {
      const ok = await this.write(ROUTING_STORAGE_KEYS.mode, next)
      return ok
    } catch {
      return false
    }
  }

  hasKey(provider: ProviderId): boolean {
    return !!this.keys[provider]
  }

  /** 요청 헤더에 쓸 때만 쓰는 내부 getter — 화면·로그에 넘기지 않는다. */
  getKey(provider: ProviderId): string | null {
    return this.keys[provider] ?? null
  }

  maskedKey(provider: ProviderId): string {
    return maskKey(this.keys[provider])
  }

  hasConsent(): boolean {
    return this.state.consent
  }

  async setProvider(provider: ProviderId): Promise<boolean> {
    const ok = await this.write(ROUTING_STORAGE_KEYS.provider, provider)
    if (ok) {
      this.state.provider = provider
      this._revision++
    }
    return ok
  }

  /** 1회 좌표 전송 동의 기록. */
  async setConsent(): Promise<boolean> {
    const ok = await this.write(ROUTING_STORAGE_KEYS.consent, '1')
    if (ok) {
      this.state.consent = true
      this._revision++
      this._consentRevision++
    }
    return ok
  }

  /**
   * v0.7.1 F-05 — 동의 철회. 키는 지우지 않고 좌표 전송 동의만 거둔다.
   * 이후 신규 경로 요청은 전송하지 않고(no consent), 진행 중 요청은 consentRevision 불일치로 폐기된다.
   */
  async withdrawConsent(): Promise<boolean> {
    const ok = await this.write(ROUTING_STORAGE_KEYS.consent, '')
    if (ok) {
      this.state.consent = false
      this._revision++
      this._consentRevision++
    }
    return ok
  }

  async setKey(provider: ProviderId, rawKey: string): Promise<boolean> {
    const key = String(rawKey ?? '').trim()
    if (!key) return false
    const ok = await this.write(ROUTING_STORAGE_KEYS.key(provider), key)
    if (!ok) return false
    this.keys[provider] = key
    this.state.hasKey[provider] = true
    this.state.maskedKey[provider] = maskKey(key)
    this._revision++
    // v0.6.3 — 키를 저장하면 실제 도보 경로 모드로 전환한다(모드도 저장).
    this.state.mode = 'key'
    await this.write(ROUTING_STORAGE_KEYS.mode, 'key')
    return true
  }

  /** 키 즉시 삭제 — 저장소 값을 빈 문자열로 덮어쓴다. */
  async deleteKey(provider: ProviderId): Promise<boolean> {
    const ok = await this.write(ROUTING_STORAGE_KEYS.key(provider), '')
    if (!ok) return false
    delete this.keys[provider]
    this.state.hasKey[provider] = false
    this.state.maskedKey[provider] = ''
    this._revision++
    // v0.6.3 — 남은 키가 없으면 기본 직선 모드로 되돌린다
    if (!this.keys.ors && !this.keys.tmap) {
      this.state.mode = 'basic'
      await this.write(ROUTING_STORAGE_KEYS.mode, 'basic')
    }
    return true
  }

  /** 오늘 날짜 기준 일일 사용량(날짜가 바뀌면 0). */
  getDailyUsage(): { date: string; count: number; cap: number } {
    const today = localDateKey(this.now())
    if (this.state.dailyDate !== today) {
      this.state.dailyDate = today
      this.state.dailyCount = 0
    }
    return { date: today, count: this.state.dailyCount, cap: this.state.dailyCap }
  }

  /** 호출 1회 기록 — 날짜·숫자만 저장(좌표·키 없음). 새 카운트를 돌려준다. */
  async incrementDaily(): Promise<number> {
    const usage = this.getDailyUsage()
    const next = usage.count + 1
    this.state.dailyCount = next
    this.state.dailyDate = usage.date
    await this.write(ROUTING_STORAGE_KEYS.daily, JSON.stringify({ date: usage.date, count: next }))
    return next
  }

  snapshot(): RoutingSettingsSnapshot {
    const usage = this.getDailyUsage()
    return {
      ...this.state,
      autoRerouteExplicit: this.autoExplicit,
      hasKey: { ...this.state.hasKey },
      maskedKey: { ...this.state.maskedKey },
      dailyDate: usage.date,
      dailyCount: usage.count,
      dailyCap: usage.cap,
      storage: this.storage?.kind === 'memory' ? 'memory' : this.hasHost() ? (this.hostWriteFailed ? 'failed' : 'host') : 'memory',
    }
  }
}
