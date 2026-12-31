/**
 * v0.9.0 — 폰 설정 `방향` 섹션 (폰 나침반 opt-in 토글 · 축소안 A).
 *
 *  - 토글 **`나침반 방향 사용`** — 기본 OFF. 켜는 순간(체크 제스처)이 센서 시작 지점이다.
 *  - 5개 국어 문구는 무새 원문 표(제자리에서 돌 때도 방향을 알려 드릴게요 / GPS 방향만으로 계속 동작해요)와
 *    회의 REPORT §6-3 의 배터리·8자 교정 문구를 그대로 쓴다.
 *  - 거부·미지원·iOS 환경에서는 토글을 ON 으로 남겨 두지 않는다(실제 동작과 표시 불일치 금지) —
 *    `GPS 방향만으로 계속 동작해요` 를 조용히 보여 준다(오류 0 · 자동 재요청 0).
 *  - 8자 교정 안내(`폰을 8자 모양으로 움직여 보세요`)는 간섭이 감지될 때만 폰 화면에서만 보인다(안경 표시 금지).
 *  - v1.1.1 — 정직한 상태 1줄(status) + 진단 카운터 1줄(diag: 수신 · 수락 · 거부 · 리스너)을 5개 국어로 보여 준다.
 *    stale(일시 무응답)는 미지원이 아니다 — 설정은 유지되고 상태 줄만 사실대로 말한다.
 *  - 5개 국어 · 44px 터치 · aria-label · 고대비 다크(index.html 의 `--tn-*` 토큰만). 글자는 textContent 로만.
 */
import { COMPASS_MAX_AUTO_RETRIES } from './config.ts'
import type { CompassSettingsStore } from './core/heading/compass-settings.ts'
import type { CompassSensorState, CompassSensorStats } from './companion/compass-sensor.ts'
import { resolveLanguage, type Lang } from './i18n/index.ts'

export interface PhoneHeadingText {
  title: string
  toggleLabel: string
  desc: string
  battery: string
  fallback: string
  calibration: string
  privacy: string
  tip: string
  // v1.1.3(F-02) — 1회성 복구 안내(이전 버전에서 꺼졌을 수 있음 · 자동 ON 복원 금지) + 닫기 버튼
  notice: string
  noticeDismiss: string
  // v1.1.1 — 정직한 상태 1줄(5개 국어)
  statusIdle: string
  statusStarting: string
  statusActive: string
  statusStale: string
  statusNoSignal: string
  statusPaused: string
  reasonUnsupported: string
  reasonDenied: string
  reasonInsecure: string
  reasonIosDisabled: string
  // v1.1.1 — 진단 카운터 라벨
  diagReceived: string
  diagAccepted: string
  diagRejected: string
  diagListening: string
}

const KO: PhoneHeadingText = {
  title: '방향',
  toggleLabel: '나침반 방향 사용',
  desc: '제자리에서 돌 때도 방향을 알려 드릴게요',
  battery: '나침반을 켜면 배터리를 조금 더 써요',
  fallback: 'GPS 방향만으로 계속 동작해요',
  calibration: '폰을 8자 모양으로 움직여 보세요',
  privacy: '나침반 값은 이 폰 안에서만 처리하고 저장·전송하지 않아요.',
  tip: '폰을 앞으로 들고 걸으면 더 정확해요',
  notice: '이전 버전에서 나침반 설정이 꺼졌을 수 있어요. 필요하면 다시 켜 주세요.',
  noticeDismiss: '확인',
  statusIdle: 'GPS 방향 사용 중',
  statusStarting: '나침반 신호 확인 중 · 현재 GPS 방향 사용',
  statusActive: '나침반 방향 사용 중',
  statusStale: '나침반 신호 대기 중 · 현재 GPS 방향 사용',
  statusNoSignal: '나침반 신호 없음 · GPS 방향 사용 중',
  statusPaused: '나침반 일시정지',
  reasonUnsupported: '나침반 사용 불가 · 이 기기에는 방향 센서가 없어요',
  reasonDenied: '나침반 사용 불가 · 권한이 거부됐어요',
  reasonInsecure: '나침반 사용 불가 · 보안 연결에서만 동작해요',
  reasonIosDisabled: '나침반 사용 불가 · 이 기기에서는 아직 지원하지 않아요',
  diagReceived: '수신',
  diagAccepted: '수락',
  diagRejected: '거부',
  diagListening: '리스너',
}

const EN: PhoneHeadingText = {
  title: 'Direction',
  toggleLabel: 'Use compass',
  desc: 'Direction even when standing still',
  battery: 'The compass uses a little more battery',
  fallback: 'GPS direction only',
  calibration: 'Move your phone in a figure eight',
  privacy: 'Compass values are processed on this phone only — not saved, not sent.',
  tip: 'Hold your phone in front of you while walking for better accuracy',
  notice: 'Compass may have been turned off in an earlier version. Turn it back on if you want compass direction.',
  noticeDismiss: 'OK',
  statusIdle: 'Using GPS heading',
  statusStarting: 'Checking compass signal · Using GPS',
  statusActive: 'Using compass heading',
  statusStale: 'Waiting for compass signal · Using GPS',
  statusNoSignal: 'No compass signal · Using GPS',
  statusPaused: 'Compass paused',
  reasonUnsupported: 'Compass unavailable · No direction sensor on this device',
  reasonDenied: 'Compass unavailable · Permission was denied',
  reasonInsecure: 'Compass unavailable · Works only on a secure connection',
  reasonIosDisabled: 'Compass unavailable · Not supported on this device yet',
  diagReceived: 'Received',
  diagAccepted: 'Accepted',
  diagRejected: 'Rejected',
  diagListening: 'Listening',
}

const JA: PhoneHeadingText = {
  title: '方向',
  toggleLabel: 'コンパスを使う',
  desc: 'その場で回っても方向を表示',
  battery: 'コンパスを使うと電池を少し多く使います',
  fallback: 'GPS方向のみで動作',
  calibration: 'スマホを8の字に動かしてください',
  privacy: 'コンパスの値はこの端末内でのみ処理し、保存・送信しません。',
  tip: 'スマホを前に持って歩くとより正確になります',
  notice: '以前のバージョンでコンパス設定がオフになった可能性があります。必要ならもう一度オンにしてください。',
  noticeDismiss: 'OK',
  statusIdle: 'GPSによる進行方向を使用中',
  statusStarting: 'コンパス信号を確認中・GPSを使用中',
  statusActive: 'コンパスによる方位を使用中',
  statusStale: 'コンパス信号を待機中・GPSを使用中',
  statusNoSignal: 'コンパス信号なし・GPSを使用中',
  statusPaused: 'コンパスを一時停止中',
  reasonUnsupported: 'コンパス利用不可・この端末には方向センサーがありません',
  reasonDenied: 'コンパス利用不可・権限が拒否されました',
  reasonInsecure: 'コンパス利用不可・安全な接続でのみ動作します',
  reasonIosDisabled: 'コンパス利用不可・この端末ではまだ対応していません',
  diagReceived: '受信',
  diagAccepted: '採用',
  diagRejected: '拒否',
  diagListening: 'リスナー',
}

const ZH_HANS: PhoneHeadingText = {
  title: '方向',
  toggleLabel: '使用指南针',
  desc: '站着转身也能显示方向',
  battery: '开启指南针会稍微多耗电',
  fallback: '仅用GPS方向',
  calibration: '请将手机按8字形移动',
  privacy: '指南针数值仅在本机处理，不保存、不上传。',
  tip: '走路时把手机拿在前面会更准确',
  notice: '之前的版本可能已关闭指南针设置。如需使用指南针方向，请重新开启。',
  noticeDismiss: '知道了',
  statusIdle: '正在使用GPS方向',
  statusStarting: '正在检查指南针信号 · 使用GPS',
  statusActive: '正在使用指南针方向',
  statusStale: '正在等待指南针信号 · 使用GPS',
  statusNoSignal: '无指南针信号 · 正在使用GPS',
  statusPaused: '指南针已暂停',
  reasonUnsupported: '指南针不可用 · 此设备没有方向传感器',
  reasonDenied: '指南针不可用 · 权限被拒绝',
  reasonInsecure: '指南针不可用 · 仅在安全连接下可用',
  reasonIosDisabled: '指南针不可用 · 此设备暂不支持',
  diagReceived: '接收',
  diagAccepted: '接受',
  diagRejected: '拒绝',
  diagListening: '监听',
}

const ZH_HANT: PhoneHeadingText = {
  title: '方向',
  toggleLabel: '使用指南針',
  desc: '站著轉身也能顯示方向',
  battery: '開啟指南針會稍微多耗電',
  fallback: '僅用GPS方向',
  calibration: '請將手機按8字形移動',
  privacy: '指南針數值僅在本機處理，不儲存、不上傳。',
  tip: '走路時把手機拿在前面會更準確',
  notice: '先前的版本可能已關閉指南針設定。如需使用指南針方向，請重新開啟。',
  noticeDismiss: '知道了',
  statusIdle: '正在使用GPS方向',
  statusStarting: '正在檢查指南針訊號 · 使用GPS',
  statusActive: '正在使用指南針方向',
  statusStale: '正在等待指南針訊號 · 使用GPS',
  statusNoSignal: '無指南針訊號 · 正在使用GPS',
  statusPaused: '指南針已暫停',
  reasonUnsupported: '指南針無法使用 · 此裝置沒有方向感測器',
  reasonDenied: '指南針無法使用 · 權限被拒絕',
  reasonInsecure: '指南針無法使用 · 僅在安全連線下可用',
  reasonIosDisabled: '指南針無法使用 · 此裝置暫不支援',
  diagReceived: '接收',
  diagAccepted: '接受',
  diagRejected: '拒絕',
  diagListening: '監聽',
}

export const PHONE_HEADING_TEXT: Record<Lang, PhoneHeadingText> = {
  ko: KO,
  en: EN,
  ja: JA,
  'zh-Hans': ZH_HANS,
  'zh-Hant': ZH_HANT,
}

export function phoneHeadingText(lang?: string | null): PhoneHeadingText {
  return PHONE_HEADING_TEXT[resolveLanguage(lang ?? 'ko')]
}

export interface PhoneHeadingStatus {
  sensorState?: CompassSensorState | null
  calibrationHint?: boolean
  /** v1.1.1 — 이번 장애에서 시작한 자동 재시도 횟수 · 상한 */
  retryCount?: number
  maxRetries?: number
  /** v1.1.1 — 진단 카운터(수신 · 수락 · 거부 · 리스너) */
  stats?: Pick<CompassSensorStats, 'eventsReceived' | 'eventsAccepted' | 'eventsRejected' | 'listenerCount'> | null
}

export interface PhoneHeadingDeps {
  lang?: string
  /** 저장된 opt-in 설정(기본 OFF) */
  settings: CompassSettingsStore
  /** release flag — false 면 토글을 잠근다(롤백) */
  available?: boolean
  /** 토글 변경 — 체크 제스처 핸들러 안에서 동기 호출(main 이 센서 start/stop) */
  onToggle?: (enabled: boolean) => void
  /** v1.1.3(F-02) — 1회성 복구 안내의 `확인` 을 눌렀을 때(저장은 호출자 몫) */
  onDismissNotice?: () => void
  /** 센서 상태·교정 안내 조회 */
  getStatus?: () => PhoneHeadingStatus
}

export interface PhoneHeadingView {
  root: HTMLElement
  refresh(): void
  destroy(): void
}

const UNAVAILABLE_STATES: ReadonlyArray<CompassSensorState> = ['unsupported', 'denied', 'insecure', 'ios-disabled']

/** v1.1.1 — 상태 1줄 문구(5개 국어 표에서 고른다) */
export function headingStatusLine(T: PhoneHeadingText, state: CompassSensorState | null, retryCount = 0, maxRetries: number = COMPASS_MAX_AUTO_RETRIES): string {
  switch (state) {
    case 'idle':
      return T.statusIdle
    case 'starting':
      // 첫 시도는 '확인 중' · 자동 재시도 창에서는 '대기 중'을 유지한다(문구 깜박임 방지)
      return retryCount > 0 ? T.statusStale : T.statusStarting
    case 'active':
      return T.statusActive
    case 'stale':
      // 예산을 다 쓴 뒤에는 '확인 중'이라고 쓰지 않는다 — 신호 없음
      return retryCount >= maxRetries ? T.statusNoSignal : T.statusStale
    case 'paused':
      return T.statusPaused
    case 'unsupported':
      return T.reasonUnsupported
    case 'denied':
      return T.reasonDenied
    case 'insecure':
      return T.reasonInsecure
    case 'ios-disabled':
      return T.reasonIosDisabled
    default:
      return ''
  }
}

/** v1.1.1 — 진단 카운터 1줄: 수신 / 수락 / 거부 / 리스너 */
export function headingDiagLine(
  T: PhoneHeadingText,
  stats: Pick<CompassSensorStats, 'eventsReceived' | 'eventsAccepted' | 'eventsRejected' | 'listenerCount'>,
): string {
  return `${T.diagReceived} ${stats.eventsReceived} · ${T.diagAccepted} ${stats.eventsAccepted} · ${T.diagRejected} ${stats.eventsRejected} · ${T.diagListening} ${stats.listenerCount}`
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (text != null) node.textContent = text
  return node
}

export function mountPhoneHeadingSettings(container: HTMLElement, deps: PhoneHeadingDeps): PhoneHeadingView {
  const T = phoneHeadingText(deps.lang)
  const root = el('section', 'tn-heading')
  root.setAttribute('aria-label', T.title)
  const title = el('h2', 'tn-heading-title', T.title)

  // v1.1.3(F-02) — 1회성 복구 안내(꺼짐 + 아직 닫거나 다시 켜지 않았을 때만) · 44px 닫기 버튼
  const noticeBox = el('div', 'tn-heading-recovery')
  noticeBox.setAttribute('role', 'status')
  noticeBox.hidden = true
  const noticeText = el('p', 'tn-heading-recovery-text', T.notice)
  const noticeDismiss = el('button', 'tn-heading-recovery-dismiss', T.noticeDismiss)
  noticeDismiss.type = 'button'
  noticeDismiss.setAttribute('aria-label', T.noticeDismiss)
  noticeBox.append(noticeText, noticeDismiss)

  const row = el('div', 'tn-heading-toggle-row')
  const label = el('label', 'tn-heading-toggle-label')
  const box = el('input', 'tn-heading-toggle')
  box.type = 'checkbox'
  box.setAttribute('aria-label', T.toggleLabel)
  const boxText = el('span', 'tn-heading-toggle-text', T.toggleLabel)
  label.append(box, boxText)

  const desc = el('p', 'tn-heading-desc', T.desc)
  const battery = el('p', 'tn-heading-note tn-heading-battery', T.battery)
  const tip = el('p', 'tn-heading-note tn-heading-tip', T.tip)
  const status = el('p', 'tn-heading-status', '')
  status.setAttribute('role', 'status')
  status.setAttribute('aria-live', 'polite')
  status.hidden = true
  // v1.1.1 — 진단 카운터 1줄(수신 · 수락 · 거부 · 리스너)
  const diagLine = el('p', 'tn-heading-diag', '')
  diagLine.hidden = true
  const fallback = el('p', 'tn-heading-fallback', T.fallback)
  fallback.hidden = true
  const calibration = el('p', 'tn-heading-calibration', T.calibration)
  calibration.setAttribute('role', 'status')
  calibration.setAttribute('aria-live', 'polite')
  calibration.hidden = true
  const privacy = el('p', 'tn-heading-note tn-heading-privacy', T.privacy)

  row.append(label, desc, battery, tip, status, diagLine, fallback, calibration, privacy)
  root.append(title, noticeBox, row)
  container.appendChild(root)

  function refresh(): void {
    const available = deps.available !== false
    const enabled = deps.settings.enabled === true && available
    box.checked = enabled
    box.disabled = !available
    const st = deps.getStatus?.() ?? {}
    // v1.1.3(F-02) — 설정이 꺼져 있고 아직 닫거나 다시 켜지 않았으면 1회성 복구 안내를 보여 준다
    noticeBox.hidden = !(enabled === false && deps.settings.recoveryNoticeDone !== true)
    const sensorState = st.sensorState ?? null
    const unavailable = sensorState != null && UNAVAILABLE_STATES.includes(sensorState)
    fallback.hidden = !(unavailable && !enabled)
    calibration.hidden = !(enabled && st.calibrationHint === true)
    // v1.1.1 — 정직한 상태 1줄: 켜져 있으면 항상, 꺼져 있어도 미지원(terminal)이면 이유를 보여 준다
    const showStatus = sensorState != null && (enabled || unavailable)
    const line = showStatus ? headingStatusLine(T, sensorState, st.retryCount ?? 0, st.maxRetries ?? COMPASS_MAX_AUTO_RETRIES) : ''
    status.textContent = line
    status.hidden = !showStatus || line.length === 0
    if (sensorState != null) status.setAttribute('data-state', sensorState)
    // v1.1.1 — 진단 카운터 1줄(켜져 있을 때만)
    const stats = st.stats ?? null
    const showDiag = enabled && stats != null
    diagLine.textContent = showDiag ? headingDiagLine(T, stats!) : ''
    diagLine.hidden = !showDiag
  }

  box.addEventListener('change', () => {
    if (box.disabled) return
    const next = box.checked === true
    deps.onToggle?.(next)
    refresh()
  })

  noticeDismiss.addEventListener('click', () => {
    deps.onDismissNotice?.()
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
