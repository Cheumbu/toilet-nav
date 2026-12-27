/**
 * 시크릿 마스킹 필터(v0.4.0, v0.6.0 보강) — 오류 원문·URL·헤더·브리지 로그에 키가 섞이지 않게 한다.
 *
 * - 알려진 키 문자열( 설정 저장소의 키)을 우선 지운다.
 * - `Authorization: ...` · `x-api-key: ...` · `appKey: ...` 헤더 꼴(JSON 이스케이프 `\"Authorization\":` 포함)
 * - `?key=` · `&access_token=` · `apiKey=` · `api_key=` · `appKey=` · `token=` · `secret=` 쿼리 꼴
 * - JSON/객체 덤프의 `"key":"..."` · `"apiKey":"..."` · `"appKey":"..."` · `"token":"..."` 꼴(타임아웃·JSON 파싱 오류 메시지 포함)
 * - 라벨 없이 나오는 `Bearer <토큰>` 꼴과 JWT 꼴(`eyJ...`)
 * 치환 문자열은 항상 `REDACTED`.
 */
export const REDACTED = 'REDACTED'

export function redactSecrets(text: string, extraKeys?: Array<string | null | undefined>): string {
  if (!text) return text
  let out = String(text)
  const keys = (extraKeys ?? [])
    .map((k) => (k ?? '').trim())
    .filter((k) => k.length >= 4)
    .sort((a, b) => b.length - a.length)
  for (const k of keys) out = out.split(k).join(REDACTED)
  // Authorization / x-api-key / appKey 헤더 꼴 — JSON 이스케이프(\") 도 인식
  out = out.replace(
    /\b(authorization)\b(\\?["']?\s*[:=]\s*\\?["']?)(?:(?:bearer|basic)\s+)?([^\s,;"'}&\\]+)/gi,
    `$1$2${REDACTED}`,
  )
  out = out.replace(/\b(x-api-key)\b(\\?["']?\s*[:=]\s*\\?["']?)([^\s,;"'}&\\]+)/gi, `$1$2${REDACTED}`)
  out = out.replace(/\b(app[-_]?key)\b(\\?["']?\s*[:=]\s*\\?["']?)([^\s,;"'}&\\]+)/gi, `$1$2${REDACTED}`)
  // 쿼리 파라미터 꼴
  out = out.replace(/\b(key|access_token|api[-_]?key|app[-_]?key|token|secret)=([^\s&,;"'}#\\]*)/gi, `$1=${REDACTED}`)
  // JSON/객체 덤프 꼴: "key":"...", "apiKey":"...", "token":"..." (이스케이프 따옴표 포함)
  out = out.replace(
    /(\\?["'])(key|api[-_]?key|app[-_]?key|access_token|token|secret)\1(\s*:\s*)(\\?["'])([^"'\\]*)(\\?["'])/gi,
    `$1$2$1$3$4${REDACTED}$6`,
  )
  // 라벨 없이 나오는 Bearer 토큰
  out = out.replace(/\b(bearer)\s+([A-Za-z0-9._~+/=-]{8,})/gi, `$1 ${REDACTED}`)
  out = out.replace(/\beyJ[A-Za-z0-9_-]{10,}(?:\.[A-Za-z0-9_-]+){0,2}=*/g, REDACTED)
  return out
}
