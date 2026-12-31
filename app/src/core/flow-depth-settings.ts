/**
 * v1.2.0 — 폰 설정 `입체 지도(2.5D)` 토글 저장소(기본 ON).
 *
 *  - 저장하는 것은 사용 선택 1비트뿐이다(`tn.flowDepthAdaptive.v1` = '0' 이면 OFF · 그 밖/없음이면 ON).
 *  - 우선 Even Hub host localStorage(`bridge.getLocalStorage/setLocalStorage`) — 없거나 실패하면 메모리 fallback.
 *    `CompassSettingsStore` 와 같은 패턴.
 *  - OFF 로 바꾸면 안경 약도는 즉시 v1.1.3 평면 E-70(`renderSketchGray4` 원출력)으로 돌아간다.
 *    그 밖의 저장·전송은 없다(새 권한·새 서버 호출 0).
 */
import { FLOW_DEPTH_ENABLED_STORAGE_KEY } from '../config.ts'

export interface FlowDepthStorageLike {
  kind?: 'memory' | 'host'
  setLocalStorage?(key: string, value: string): Promise<boolean>
  getLocalStorage?(key: string): Promise<string>
}

export const FLOW_DEPTH_SETTINGS_KEY = FLOW_DEPTH_ENABLED_STORAGE_KEY

export function createMemoryFlowDepthStorage(): FlowDepthStorageLike & { dump(): Record<string, string> } {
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

export class FlowDepthSettingsStore {
  private storage: FlowDepthStorageLike | null
  private mem = new Map<string, string>()
  /** 기본 ON — 저장값이 정확히 '0' 일 때만 OFF */
  private _enabled = true
  private _loaded = false
  private _revision = 0
  private hostWriteFailed = false

  constructor(storage?: FlowDepthStorageLike | null) {
    this.storage = storage ?? null
  }

  attachStorage(storage: FlowDepthStorageLike | null): void {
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

  get revision(): number {
    return this._revision
  }

  /** 사용자 선택(기본 true = ON · 2.5D) */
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

  /** 저장된 선택을 읽는다 — '0' 일 때만 OFF */
  async load(): Promise<void> {
    this.hostWriteFailed = false
    const raw = (await this.read(FLOW_DEPTH_SETTINGS_KEY)).trim()
    this._enabled = raw !== '0'
    this._loaded = true
    this._revision++
  }

  /** 토글 저장 — 상태를 즉시 반영 */
  async setEnabled(on: boolean): Promise<boolean> {
    const next = on === true
    this._enabled = next
    this._revision++
    return this.write(FLOW_DEPTH_SETTINGS_KEY, next ? '1' : '0')
  }
}
