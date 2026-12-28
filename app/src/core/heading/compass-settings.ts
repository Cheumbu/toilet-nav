/**
 * v0.9.0 — 폰 나침반 opt-in 설정 저장소(기본 OFF).
 *
 *  - 저장하는 것은 **사용 선택 여부 하나뿐**이다 (`tn.heading.v1.compassEnabled` = '1' 일 때만 ON).
 *    센서값·heading·자세·정렬 오프셋은 저장하지 않는다(전부 메모리에서만 계산).
 *  - 우선 Even Hub host localStorage(`bridge.getLocalStorage/setLocalStorage`) — 없거나 실패하면
 *    메모리 fallback. `RoutingSettingsStore` 와 같은 패턴.
 *  - 기본값은 언제나 OFF — 앱 시작·복귀만으로는 켜지지 않는다(사용자가 토글을 켜는 제스처에서만).
 */
import { COMPASS_ENABLED_STORAGE_KEY } from '../../config.ts'

export interface CompassStorageLike {
  kind?: 'memory' | 'host'
  setLocalStorage?(key: string, value: string): Promise<boolean>
  getLocalStorage?(key: string): Promise<string>
}

export const COMPASS_STORAGE_KEY = COMPASS_ENABLED_STORAGE_KEY

/** 메모리 저장소(테스트·host 미지원 환경) */
export function createMemoryCompassStorage(): CompassStorageLike & { dump(): Record<string, string> } {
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

export class CompassSettingsStore {
  private storage: CompassStorageLike | null
  private mem = new Map<string, string>()
  private _enabled = false
  private _loaded = false
  private _revision = 0
  private hostWriteFailed = false

  constructor(storage?: CompassStorageLike | null) {
    this.storage = storage ?? null
  }

  /** 브리지 획득 뒤 host 저장소를 붙인다(main.ts). */
  attachStorage(storage: CompassStorageLike | null): void {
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

  /** v0.9.0 — 설정 변경 세대 */
  get revision(): number {
    return this._revision
  }

  /** 사용자 opt-in 여부(기본 false = OFF) */
  get enabled(): boolean {
    return this._enabled
  }

  get loaded(): boolean {
    return this._loaded
  }

  get storageKind(): 'host' | 'memory' | 'failed' {
    if (this.hostWriteFailed) return 'failed'
    return this.hasHost() ? 'host' : 'memory'
  }

  /** 저장된 선택을 읽어 온다 — 저장값이 정확히 '1' 일 때만 ON */
  async load(): Promise<void> {
    this.hostWriteFailed = false
    const raw = (await this.read(COMPASS_STORAGE_KEY)).trim()
    this._enabled = raw === '1'
    this._loaded = true
    this._revision++
  }

  /** 토글 저장 — 상태를 즉시 반영하고 저장 실패(host false) 시 false */
  async setEnabled(on: boolean): Promise<boolean> {
    const next = on === true
    this._enabled = next
    this._revision++
    return this.write(COMPASS_STORAGE_KEY, next ? '1' : '')
  }
}
