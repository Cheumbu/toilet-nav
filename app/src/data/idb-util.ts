/**
 * v0.6.0 — IndexedDB 공용 유틸: 요청/트랜잭션 Promise · 저장 공간 부족(QuotaExceededError) 판별.
 *
 *  - `QuotaExceededError` 는 일반 오류(네트워크·손상)와 구분해 UI 가 "저장 공간이 부족해요" 를 보여 준다.
 *    브라우저별 이름·코드(Chrome 22, Firefox 1014)를 모두 인식하고, 우리 저장소 상한 초과도 같은 부류로 본다.
 */

/** 우리 오프라인 팩 저장소의 50 MiB 상한 초과(용량 부족 안내용) */
export class OfflineStorageFullError extends Error {
  constructor(message = 'offline store full') {
    super(message)
    this.name = 'OfflineStorageFullError'
  }
}

export function reqToPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

export function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
    tx.onabort = () => reject(tx.error ?? new Error('transaction aborted'))
  })
}

interface ErrorLike {
  name?: string
  code?: number
  message?: string
  cause?: unknown
}

/** 브라우저 저장 공간 부족(QuotaExceededError)인가 — DOMException name/코드 22·1014, 메시지, 중첩 cause */
export function isQuotaExceededError(e: unknown): boolean {
  if (!e || typeof e !== 'object') return false
  const err = e as ErrorLike
  if (err.name === 'QuotaExceededError' || err.name === 'NS_ERROR_DOM_QUOTA_REACHED') return true
  if (err.code === 22 || err.code === 1014) return true
  if (typeof err.message === 'string' && /quota|storage.*full/i.test(err.message)) return true
  if (err.cause && err.cause !== e) return isQuotaExceededError(err.cause)
  return false
}

/** 용량 부족으로 안내해야 하는 오류(브라우저 쿼터 + 우리 50 MiB 상한) */
export function isStorageFullError(e: unknown): boolean {
  if (e && typeof e === 'object' && (e as ErrorLike).name === 'OfflineStorageFullError') return true
  if (typeof e === 'object' && e && String((e as ErrorLike).message ?? '').includes('offline store full')) return true
  return isQuotaExceededError(e)
}

/** IDBKeyRange 가 전역에 있다고 보고 범위를 만든다(테스트의 가짜 IDB 도 전역을 채운다) */
export function idbKeyRange(): typeof IDBKeyRange {
  const kr = (globalThis as { IDBKeyRange?: typeof IDBKeyRange }).IDBKeyRange
  if (!kr) throw new Error('IDBKeyRange is not available')
  return kr
}
