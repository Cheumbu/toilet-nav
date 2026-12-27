/**
 * 시크릿 마스킹 필터(v0.4.0) — 오류 원문·URL·헤더·브리지 로그에 키가 섞이지 않게 한다.
 *
 * - 알려진 키 문자열(설정 저장소의 키)을 우선 지운다.
 * - `Authorization: ...` · `appKey: ...` · `x-api-key: ...` 헤더 꼴
 * - `?key=` · `&access_token=` · `apiKey=` · `api_key=` · `appKey=` 쿼리 꼴
 * - JWT 꼴(`eyJ...`) 토큰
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
  out = out.replace(/\b(authorization)\b(\s*["']?\s*[:=]\s*["']?)(?:(?:bearer|basic)\s+)?([^\s,;"'}&]+)/gi, `$1$2${REDACTED}`)
  out = out.replace(/\b(x-api-key)\b(\s*["']?\s*[:=]\s*["']?)([^\s,;"'}&]+)/gi, `$1$2${REDACTED}`)
  out = out.replace(/\b(app[-_]?key)\b(\s*["']?\s*[:=]\s*["']?)([^\s,;"'}&]+)/gi, `$1$2${REDACTED}`)
  out = out.replace(/\b(key|access_token|api[-_]?key|app[-_]?key)=([^\s&,;"'}#]*)/gi, `$1=${REDACTED}`)
  out = out.replace(/\beyJ[A-Za-z0-9_-]{10,}(?:\.[A-Za-z0-9_-]+){0,2}=*/g, REDACTED)
  return out
}
