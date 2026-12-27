/**
 * v0.5.2 — 해외 실시간 도로 설정(휴대폰 WebView · 안경 앱 공유).
 *
 *  - `자동 도로 정보 받기 (OFM 실시간)` 토글 — 기본 ON.
 *    OFF 이면 해외에서 OpenFreeMap 실시간 z13 요청을 아예 보내지 않고 **저장된 오프라인 팩만** 사용한다
 *    (없으면 점 약도).
 *  - 저장: Even Hub `bridge.setLocalStorage` / `getLocalStorage`(host-backed) 우선, 미지원 환경만 메모리.
 *  - 위치·검색 기록은 저장하지 않는다(설정 불리언 한 값뿐).
 */
import { DEFAULT_AUTO_LIVE_ROADS } from '../config.ts'

export interface RoadSettingsStorageLike {
  setLocalStorage?(key: string, value: string): Promise<boolean>
  getLocalStorage?(key: string): Promise<string>
}

export const ROADS_SETTINGS_KEYS = {
  autoLive: 'tn.roads.v1.autoLive',
} as const

export interface RoadSettingsSnapshot {
  autoLive: boolean
  storage: 'host' | 'memory' | 'failed'
}

export class RoadSettingsStore {
  private storage: RoadSettingsStorageLike | null
  private mem = new Map<string, string>()
  private loaded = false
  private failed = false
  autoLive: boolean = DEFAULT_AUTO_LIVE_ROADS

  constructor(storage?: RoadSettingsStorageLike | null) {
    this.storage = storage ?? null
  }

  /** 브리지 획득 뒤 host 저장소를 붙인다(main.ts). */
  attachStorage(storage: RoadSettingsStorageLike | null): void {
    this.storage = storage
  }

  private hasHost(): boolean {
    return !!(
      this.storage &&
      typeof this.storage.getLocalStorage === 'function' &&
      typeof this.storage.setLocalStorage === 'function'
    )
  }

  private parse(raw: string | null | undefined): boolean {
    if (raw === '0' || raw === 'false') return false
    if (raw === '1' || raw === 'true') return true
    return DEFAULT_AUTO_LIVE_ROADS
  }

  async load(): Promise<void> {
    let raw = ''
    if (this.hasHost()) {
      try {
        const v = await this.storage!.getLocalStorage!(ROADS_SETTINGS_KEYS.autoLive)
        raw = typeof v === 'string' ? v : ''
      } catch {
        this.failed = true
        raw = this.mem.get(ROADS_SETTINGS_KEYS.autoLive) ?? ''
      }
    } else {
      raw = this.mem.get(ROADS_SETTINGS_KEYS.autoLive) ?? ''
    }
    this.autoLive = this.parse(raw)
    this.loaded = true
  }

  async setAutoLive(value: boolean): Promise<boolean> {
    this.autoLive = !!value
    const s = this.autoLive ? '1' : '0'
    if (this.hasHost()) {
      try {
        const ok = await this.storage!.setLocalStorage!(ROADS_SETTINGS_KEYS.autoLive, s)
        if (ok === false) this.failed = true
        this.mem.set(ROADS_SETTINGS_KEYS.autoLive, s)
        return ok !== false
      } catch {
        this.failed = true
        this.mem.set(ROADS_SETTINGS_KEYS.autoLive, s)
        return false
      }
    }
    this.mem.set(ROADS_SETTINGS_KEYS.autoLive, s)
    return true
  }

  isLoaded(): boolean {
    return this.loaded
  }

  snapshot(): RoadSettingsSnapshot {
    return {
      autoLive: this.autoLive,
      storage: this.failed ? 'failed' : this.hasHost() ? 'host' : 'memory',
    }
  }
}
