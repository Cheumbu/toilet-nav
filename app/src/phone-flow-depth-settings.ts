/**
 * v1.2.0 — 폰 설정 `지도 표시` 섹션 (입체 지도 2.5D 토글 · 기본 ON).
 *
 *  - 토글 **`입체 지도(2.5D) 사용`** — 켜면 걷는 동안 완만한 원근 지도(F2), 회전이 가까우면 자동으로 평면 전환.
 *  - 끄면(1탭) 안경 약도는 v1.1.3 의 평면 E-70 지도로 즉시 돌아간다(롤백).
 *  - 5개 국어 · 44px 터치 · aria-label · 다크 테마(index.html `--tn-*` 토큰만). 글자는 textContent 로만.
 */
import type { FlowDepthSettingsStore } from './core/flow-depth-settings.ts'
import { resolveLanguage, type Lang } from './i18n/index.ts'

export interface PhoneFlowDepthText {
  title: string
  toggleLabel: string
  desc: string
  offNote: string
  privacy: string
}

const KO: PhoneFlowDepthText = {
  title: '지도 표시',
  toggleLabel: '입체 지도(2.5D) 사용',
  desc: '걷는 동안 지도에 공간감을 더해요. 회전이 가까우면 평면으로 바꿔요',
  offNote: '끄면 예전의 평면 지도로 돌아가요',
  privacy: '이 설정은 이 폰 안에만 저장하고 다른 곳으로 보내지 않아요.',
}

const EN: PhoneFlowDepthText = {
  title: 'Map display',
  toggleLabel: 'Use 3D-style map (2.5D)',
  desc: 'Adds depth to the map while you walk. Switches to flat when a turn is close',
  offNote: 'When off, the map returns to the earlier flat view',
  privacy: 'This setting stays on this phone only — it is not sent anywhere.',
}

const JA: PhoneFlowDepthText = {
  title: '地図の表示',
  toggleLabel: '立体的な地図（2.5D）を使う',
  desc: '歩いている間、地図に奥行きを出します。曲がる地点が近いと平面に切り替えます',
  offNote: 'オフにすると以前の平面地図に戻ります',
  privacy: 'この設定はこの端末内にのみ保存し、外部には送信しません。',
}

const ZH_HANS: PhoneFlowDepthText = {
  title: '地图显示',
  toggleLabel: '使用立体地图（2.5D）',
  desc: '走路时让地图更有空间感。转弯临近时自动切换为平面',
  offNote: '关闭后回到原来的平面地图',
  privacy: '此设置仅保存在本机，不会发送到其他位置。',
}

const ZH_HANT: PhoneFlowDepthText = {
  title: '地圖顯示',
  toggleLabel: '使用立體地圖（2.5D）',
  desc: '走路時讓地圖更有空間感。轉彎接近時自動切換為平面',
  offNote: '關閉後回到原本的平面地圖',
  privacy: '此設定僅儲存在本機，不會傳送到其他位置。',
}

export const PHONE_FLOW_DEPTH_TEXT: Record<Lang, PhoneFlowDepthText> = {
  ko: KO,
  en: EN,
  ja: JA,
  'zh-Hans': ZH_HANS,
  'zh-Hant': ZH_HANT,
}

export function phoneFlowDepthText(lang?: string | null): PhoneFlowDepthText {
  return PHONE_FLOW_DEPTH_TEXT[resolveLanguage(lang ?? 'ko')]
}

export interface PhoneFlowDepthDeps {
  lang?: string
  /** 저장된 선택(기본 ON) */
  settings: FlowDepthSettingsStore
  /** release flag — false 면 토글을 잠근다(롤백) */
  available?: boolean
  /** 토글 변경(동기) — main 이 플러그인에 즉시 반영 */
  onToggle?: (enabled: boolean) => void
}

export interface PhoneFlowDepthView {
  root: HTMLElement
  refresh(): void
  destroy(): void
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (text != null) node.textContent = text
  return node
}

export function mountPhoneFlowDepthSettings(container: HTMLElement, deps: PhoneFlowDepthDeps): PhoneFlowDepthView {
  const T = phoneFlowDepthText(deps.lang)
  const root = el('section', 'tn-flowdepth')
  root.setAttribute('aria-label', T.title)
  const title = el('h2', 'tn-flowdepth-title', T.title)

  const row = el('div', 'tn-flowdepth-toggle-row')
  const label = el('label', 'tn-flowdepth-toggle-label')
  const box = el('input', 'tn-flowdepth-toggle')
  box.type = 'checkbox'
  box.setAttribute('aria-label', T.toggleLabel)
  const boxText = el('span', 'tn-flowdepth-toggle-text', T.toggleLabel)
  label.append(box, boxText)

  const desc = el('p', 'tn-flowdepth-desc', T.desc)
  const state = el('p', 'tn-flowdepth-state', T.offNote)
  state.setAttribute('role', 'status')
  state.setAttribute('aria-live', 'polite')
  state.hidden = true
  const privacy = el('p', 'tn-flowdepth-note tn-flowdepth-privacy', T.privacy)

  row.append(label, desc, state, privacy)
  root.append(title, row)
  container.appendChild(root)

  function refresh(): void {
    const available = deps.available !== false
    const enabled = deps.settings.enabled === true && available
    box.checked = enabled
    box.disabled = !available
    state.hidden = enabled
  }

  box.addEventListener('change', () => {
    if (box.disabled) return
    const next = box.checked === true
    deps.onToggle?.(next)
    refresh()
  })

  refresh()

  return {
    root,
    refresh,
    destroy() {
      root.remove()
    },
  }
}
