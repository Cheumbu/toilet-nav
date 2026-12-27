/**
 * name_key — Python `toiletnav.merge.name_key` 의 이식(런타임 표시 묶음용).
 * 괄호 내용·기호 제거, 소문자화, "공중화장실/개방화장실/간이화장실/이동화장실/화장실/공중/개방" 제거.
 */
const BRACKETS = /\(.*?\)|（.*?）|\[.*?\]/g
const NON_KEY = /[^0-9a-z가-힣]/g
const WORDS = ['공중화장실', '개방화장실', '간이화장실', '이동화장실', '화장실', '공중', '개방']

export function nameKey(s: string | null | undefined): string | null {
  if (!s) return null
  let out = String(s).toLowerCase()
  out = out.replace(BRACKETS, ' ')
  out = out.replace(NON_KEY, '')
  for (const w of WORDS) out = out.split(w).join('')
  return out.length ? out : null
}
