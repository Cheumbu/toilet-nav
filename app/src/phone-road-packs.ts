/**
 * v0.5.2 — 휴대폰 WebView `[오프라인 도로 팩]` 설정 화면 (진단 페이지·도보 경로 설정과 분리된 별도 섹션).
 *
 *  - `자동 도로 정보 받기 (OFM 실시간)` ON/OFF 토글 (기본 ON · `RoadSettingsStore`)
 *  - 저장 용량 `사용량 / 50.0 MB` + best-effort 안내
 *  - 해외 주요 여행지 목록: 국기 · 도시명 · 예상 용량 · `저장됨` 배지 · 진행률 `% / MB` · `다운로드` / `다시 받기` / `삭제`
 *  - 하단 attribution: `© OpenStreetMap contributors (ODbL) · OpenFreeMap · OpenMapTiles`
 *  - 다크모드 고대비(AA 4.5:1+) — index.html 의 `--tn-*` 토큰만 쓴다.
 *  - 모든 글자는 textContent 로만 넣는다(HTML 해석 없음).
 */
import type { RoadSettingsStore } from './core/roads-settings.ts'
import { OFFLINE_ROADS_MAX_BYTES } from './config.ts'
import { isStorageFullError } from './data/idb-util.ts'
import {
  canStorePack,
  formatMb,
  storedPackUpToDate,
  type OfflineRoadPackStore,
  type RoadsRegion,
  type RoadsRegionsManifest,
  type StoredRoadPackMeta,
} from './data/roads-regions.ts'
import { resolveLanguage, type Lang } from './i18n/index.ts'

export interface PhoneRoadPacksDeps {
  lang?: string
  /** 지역 카탈로그 (loader.loadRoadsRegionsManifest) */
  loadCatalog: () => Promise<RoadsRegionsManifest | null>
  /** 번들 파일 1개 다운로드 (loader.fetchRoadRegionFile) */
  fetchFile: (file: string, signal?: AbortSignal) => Promise<Uint8Array>
  store: OfflineRoadPackStore
  settings: RoadSettingsStore
  onChanged?: () => void
  now?: () => number
}

export interface PhoneRoadPacksView {
  root: HTMLElement
  refresh(): void
  destroy(): void
}

interface PacksText {
  title: string
  lead: string
  toggle: string
  toggleNote: string
  usage: string
  bestEffort: string
  saved: string
  download: string
  redownload: string
  delete: string
  progress: string
  failed: string
  noSpace: string
  deleted: string
  savedOk: string
  loading: string
  loadFailed: string
  noRegions: string
  attribution: string
}

export const ROAD_PACKS_TEXT: Record<Lang, PacksText> = {
  ko: {
    title: '오프라인 도로 팩',
    lead: '해외 여행지의 간선 도로 약도를 휴대폰에 저장해 두면 인터넷이 없어도 안경 약도에 도로가 표시돼요.',
    toggle: '자동 도로 정보 받기 (OFM 실시간)',
    toggleNote: '켜면 해외에서 OpenFreeMap 도로 타일을 받아 약도를 그려요. 끄면 저장된 오프라인 팩만 사용하고, 없으면 점 약도로 안내해요.',
    usage: '사용량 {used} / {cap} MB',
    bestEffort: '기기 저장공간 정리 시 삭제될 수 있으며 다시 받을 수 있습니다.',
    saved: '저장됨',
    download: '다운로드',
    redownload: '다시 받기',
    delete: '삭제',
    progress: '{pct}% · {mb} / {total} MB',
    failed: '받기 실패 · 다시 시도',
    noSpace: '저장 공간이 부족해요. 다른 지역을 삭제한 뒤 다시 시도해 주세요.',
    deleted: '{city} 팩을 삭제했어요.',
    savedOk: '{city} 팩을 저장했어요.',
    loading: '지역 목록을 불러오는 중…',
    loadFailed: '지역 목록을 불러오지 못했어요. 연결을 확인해 주세요.',
    noRegions: '저장할 수 있는 지역이 없어요.',
    attribution: '© OpenStreetMap contributors (ODbL) · OpenFreeMap · OpenMapTiles',
  },
  en: {
    title: 'Offline road packs',
    lead: 'Save the main-road sketch of an overseas city on this phone, and the glasses road sketch still works without internet.',
    toggle: 'Download road data automatically (OpenFreeMap live)',
    toggleNote: 'On: overseas, road tiles are fetched from OpenFreeMap to draw the sketch. Off: only saved offline packs are used, otherwise the dot sketch is shown.',
    usage: 'Used {used} / {cap} MB',
    bestEffort: 'May be removed when the device clears storage — you can download it again.',
    saved: 'Saved',
    download: 'Download',
    redownload: 'Download again',
    delete: 'Delete',
    progress: '{pct}% · {mb} / {total} MB',
    failed: 'Download failed · retry',
    noSpace: 'Not enough storage. Delete another city and try again.',
    deleted: 'Deleted the {city} pack.',
    savedOk: 'Saved the {city} pack.',
    loading: 'Loading the city list…',
    loadFailed: 'Could not load the city list. Check your connection.',
    noRegions: 'No city packs are available.',
    attribution: '© OpenStreetMap contributors (ODbL) · OpenFreeMap · OpenMapTiles',
  },
  ja: {
    title: 'オフライン道路パック',
    lead: '海外の都市の幹線道路略図をスマホに保存しておくと、インターネットがなくてもグラスの略図に道路が表示されます。',
    toggle: '道路データを自動取得（OpenFreeMap リアルタイム）',
    toggleNote: 'オンにすると海外で OpenFreeMap の道路タイルを取得して略図を描きます。オフにすると保存済みのオフラインパックのみを使い、なければ点の略図になります。',
    usage: '使用量 {used} / {cap} MB',
    bestEffort: '端末の空き容量整理で削除されることがあります。再ダウンロードできます。',
    saved: '保存済み',
    download: 'ダウンロード',
    redownload: '再ダウンロード',
    delete: '削除',
    progress: '{pct}% · {mb} / {total} MB',
    failed: '失敗 · 再試行',
    noSpace: '空き容量が不足しています。他の地域を削除してからお試しください。',
    deleted: '{city} パックを削除しました。',
    savedOk: '{city} パックを保存しました。',
    loading: '地域一覧を読み込み中…',
    loadFailed: '地域一覧を読み込めませんでした。接続を確認してください。',
    noRegions: '保存できる地域がありません。',
    attribution: '© OpenStreetMap contributors (ODbL) · OpenFreeMap · OpenMapTiles',
  },
  // v0.6.1 — 简体中文
  'zh-Hans': {
    title: '离线道路包',
    lead: '将海外旅行城市的主要道路示意图保存到手机后，即使没有网络，眼镜示意图也会显示道路。',
    toggle: '自动获取道路数据（OpenFreeMap 实时）',
    toggleNote: '开启后，在海外会从 OpenFreeMap 获取道路瓦片来绘制示意图。关闭后只使用已保存的离线包，没有时显示点状示意图。',
    usage: '已用 {used} / {cap} MB',
    bestEffort: '设备清理存储空间时可能会被删除，可重新下载。',
    saved: '已保存',
    download: '下载',
    redownload: '重新下载',
    delete: '删除',
    progress: '{pct}% · {mb} / {total} MB',
    failed: '下载失败 · 请重试',
    noSpace: '存储空间不足。请删除其他城市后再试。',
    deleted: '已删除 {city} 离线包。',
    savedOk: '已保存 {city} 离线包。',
    loading: '正在加载城市列表…',
    loadFailed: '无法加载城市列表。请检查网络连接。',
    noRegions: '没有可保存的城市。',
    attribution: '© OpenStreetMap contributors (ODbL) · OpenFreeMap · OpenMapTiles',
  },
  // v0.6.1 — 繁體中文
  'zh-Hant': {
    title: '離線道路包',
    lead: '將海外旅遊城市的主要道路示意圖儲存到手機後，即使沒有網路，眼鏡示意圖也會顯示道路。',
    toggle: '自動取得道路資料（OpenFreeMap 即時）',
    toggleNote: '開啟後，在海外會從 OpenFreeMap 取得道路圖磚來繪製示意圖。關閉後只使用已儲存的離線包，沒有時顯示點狀示意圖。',
    usage: '已用 {used} / {cap} MB',
    bestEffort: '裝置清理儲存空間時可能會被刪除，可重新下載。',
    saved: '已儲存',
    download: '下載',
    redownload: '重新下載',
    delete: '刪除',
    progress: '{pct}% · {mb} / {total} MB',
    failed: '下載失敗 · 請重試',
    noSpace: '儲存空間不足。請刪除其他城市後再試。',
    deleted: '已刪除 {city} 離線包。',
    savedOk: '已儲存 {city} 離線包。',
    loading: '正在載入城市列表…',
    loadFailed: '無法載入城市列表。請檢查網路連線。',
    noRegions: '沒有可儲存的城市。',
    attribution: '© OpenStreetMap contributors (ODbL) · OpenFreeMap · OpenMapTiles',
  },
}

/** v0.6.1 — 도시 이름 중국어(간·번체) 라벨. 매니페스트 이름은 ko/en/ja 3개뿐이라 여기서 보완한다(데이터 파일 불변). */
export const REGION_NAME_ZH: Record<string, { 'zh-Hans': string; 'zh-Hant': string }> = {
  'jp-tokyo': { 'zh-Hans': '东京', 'zh-Hant': '東京' },
  'jp-osaka': { 'zh-Hans': '大阪', 'zh-Hant': '大阪' },
  'jp-kyoto': { 'zh-Hans': '京都', 'zh-Hant': '京都' },
  'jp-fukuoka': { 'zh-Hans': '福冈', 'zh-Hant': '福岡' },
  'tw-taipei': { 'zh-Hans': '台北', 'zh-Hant': '臺北' },
  'hk-hongkong': { 'zh-Hans': '香港', 'zh-Hant': '香港' },
  'sg-singapore': { 'zh-Hans': '新加坡', 'zh-Hant': '新加坡' },
  'th-bangkok': { 'zh-Hans': '曼谷', 'zh-Hant': '曼谷' },
  'fr-paris': { 'zh-Hans': '巴黎', 'zh-Hant': '巴黎' },
  'gb-london': { 'zh-Hans': '伦敦', 'zh-Hant': '倫敦' },
  'us-newyork': { 'zh-Hans': '纽约', 'zh-Hant': '紐約' },
  'au-sydney': { 'zh-Hans': '悉尼', 'zh-Hant': '雪梨' },
  'it-rome': { 'zh-Hans': '罗马', 'zh-Hant': '羅馬' },
  'es-madrid': { 'zh-Hans': '马德里', 'zh-Hant': '馬德里' },
  'de-berlin': { 'zh-Hans': '柏林', 'zh-Hant': '柏林' },
}

export function regionDisplayName(region: RoadsRegion, lang: Lang): string {
  if (lang === 'zh-Hans' || lang === 'zh-Hant') return REGION_NAME_ZH[region.id]?.[lang] ?? region.name.en ?? region.id
  return region.name[lang] || region.name.en || region.id
}

function fillTemplate(tpl: string, params: Record<string, string | number>): string {
  let out = tpl
  for (const [k, v] of Object.entries(params)) out = out.split(`{${k}}`).join(String(v))
  return out
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (text != null) node.textContent = text
  return node
}

interface RegionRow {
  region: RoadsRegion
  li: HTMLLIElement
  flag: HTMLSpanElement
  city: HTMLSpanElement
  size: HTMLSpanElement
  badge: HTMLSpanElement
  progress: HTMLDivElement
  downloadBtn: HTMLButtonElement
  redownloadBtn: HTMLButtonElement
  deleteBtn: HTMLButtonElement
}

interface BusyState {
  done: number
  total: number
  controller: AbortController
}

export function mountPhoneRoadPacks(container: HTMLElement, deps: PhoneRoadPacksDeps): PhoneRoadPacksView {
  const lang = resolveLanguage(deps.lang) as Lang
  const T = ROAD_PACKS_TEXT[lang]
  const now = deps.now ?? (() => Date.now())
  container.replaceChildren()

  const root = el('section', 'tn-packs')
  root.setAttribute('aria-labelledby', 'tn-packs-title')

  // v0.6.0 — 국기 이모지(aria-hidden) 옆에 국가명을 화면 낭독기용으로 병기한다(Intl.DisplayNames, 없으면 ISO 코드)
  let regionNames: Intl.DisplayNames | null = null
  try {
    if (typeof Intl !== 'undefined' && typeof Intl.DisplayNames === 'function') {
      regionNames = new Intl.DisplayNames([lang], { type: 'region' })
    }
  } catch {
    regionNames = null
  }
  function countryName(cc: string): string {
    const code = (cc || '').trim().toUpperCase()
    if (!code) return ''
    try {
      return regionNames?.of(code) ?? code
    } catch {
      return code
    }
  }
  const title = el('h2', 'tn-packs-title', T.title)
  title.id = 'tn-packs-title'
  const lead = el('p', 'tn-packs-lead', T.lead)

  // 자동 받기 토글
  const toggleRow = el('div', 'tn-packs-toggle-row')
  const toggleLabel = el('label', 'tn-packs-toggle-label')
  const toggle = el('input', 'tn-packs-toggle')
  toggle.type = 'checkbox'
  const toggleText = el('span', 'tn-packs-toggle-text', T.toggle)
  toggleLabel.append(toggle, toggleText)
  const toggleNote = el('p', 'tn-packs-note', T.toggleNote)
  toggleRow.append(toggleLabel, toggleNote)

  // 저장 용량 + best-effort
  const usage = el('div', 'tn-packs-usage', '')
  usage.setAttribute('role', 'status')
  usage.setAttribute('aria-live', 'polite')
  const bestEffort = el('p', 'tn-packs-note', T.bestEffort)

  // 목록 상태 메시지
  const status = el('div', 'tn-packs-status', '')
  status.setAttribute('role', 'status')
  status.setAttribute('aria-live', 'polite')

  const list = el('ul', 'tn-packs-list')
  const attr = el('p', 'tn-packs-attr', T.attribution)

  root.append(title, lead, toggleRow, usage, bestEffort, status, list, attr)
  container.appendChild(root)

  let catalog: RoadsRegionsManifest | null = null
  let catalogState: 'loading' | 'ok' | 'error' = 'loading'
  const rows = new Map<string, RegionRow>()
  const busy = new Map<string, BusyState>()
  const errors = new Map<string, string>()
  let usedBytes = 0
  let metas = new Map<string, StoredRoadPackMeta>()
  let destroyed = false

  function setStatus(text: string, kind: 'neutral' | 'ok' | 'error' = 'neutral'): void {
    status.textContent = text
    status.dataset.kind = kind
  }

  function regionLabel(r: RoadsRegion): string {
    return regionDisplayName(r, lang)
  }

  function setProgress(row: RegionRow, b: BusyState): void {
    const pct = b.total > 0 ? Math.max(0, Math.min(100, Math.round((b.done / b.total) * 100))) : 0
    row.progress.textContent = fillTemplate(T.progress, {
      pct,
      mb: formatMb(b.done),
      total: formatMb(b.total),
    })
    row.progress.hidden = false
  }

  function buildRow(region: RoadsRegion): RegionRow {
    const li = el('li', 'tn-packs-item')
    li.dataset.region = region.id
    li.dataset.stored = 'false'
    const head = el('div', 'tn-packs-head')
    const flag = el('span', 'tn-packs-flag', region.flag)
    flag.setAttribute('aria-hidden', 'true')
    const country = el('span', 'tn-packs-country tn-sr-only', countryName(region.cc))
    const city = el('span', 'tn-packs-city', regionLabel(region))
    const size = el('span', 'tn-packs-size', `${formatMb(region.bytes)} MB`)
    const badge = el('span', 'tn-packs-badge', T.saved)
    badge.hidden = true
    head.append(flag, country, city, size, badge)
    const progress = el('div', 'tn-packs-progress', '')
    progress.setAttribute('role', 'status')
    progress.setAttribute('aria-live', 'polite')
    progress.hidden = true
    const actions = el('div', 'tn-packs-actions')
    const downloadBtn = el('button', 'tn-packs-btn tn-packs-download', T.download)
    downloadBtn.type = 'button'
    const redownloadBtn = el('button', 'tn-packs-btn tn-packs-redownload', T.redownload)
    redownloadBtn.type = 'button'
    const deleteBtn = el('button', 'tn-packs-btn tn-packs-delete', T.delete)
    deleteBtn.type = 'button'
    actions.append(downloadBtn, redownloadBtn, deleteBtn)
    li.append(head, progress, actions)
    const row: RegionRow = { region, li, flag, city, size, badge, progress, downloadBtn, redownloadBtn, deleteBtn }
    downloadBtn.addEventListener('click', () => void downloadPack(region.id))
    redownloadBtn.addEventListener('click', () => void downloadPack(region.id))
    deleteBtn.addEventListener('click', () => void deletePack(region.id))
    return row
  }

  function renderRows(): void {
    list.replaceChildren()
    rows.clear()
    if (catalogState === 'loading') {
      setStatus(T.loading, 'neutral')
      return
    }
    if (catalogState === 'error' || !catalog) {
      setStatus(T.loadFailed, 'error')
      return
    }
    if (catalog.regions.length === 0) {
      setStatus(T.noRegions, 'neutral')
      return
    }
    for (const region of catalog.regions) {
      const row = buildRow(region)
      rows.set(region.id, row)
      list.appendChild(row.li)
    }
  }

  function refresh(): void {
    if (destroyed) return
    toggle.checked = deps.settings.autoLive
    usage.textContent = fillTemplate(T.usage, {
      used: formatMb(usedBytes),
      cap: formatMb(deps.store.maxBytes ?? OFFLINE_ROADS_MAX_BYTES),
    })
    if (!catalog) {
      if (catalogState !== 'loading') setStatus(T.loadFailed, 'error')
      return
    }
    for (const region of catalog.regions) {
      const row = rows.get(region.id)
      if (!row) continue
      const meta = metas.get(region.id) ?? null
      const stored = storedPackUpToDate(meta, region, catalog.version)
      const b = busy.get(region.id)
      row.li.dataset.stored = stored ? 'true' : 'false'
      row.li.dataset.busy = b ? 'true' : 'false'
      row.badge.hidden = !stored
      row.downloadBtn.hidden = stored || !!b
      row.redownloadBtn.hidden = !stored || !!b
      row.deleteBtn.hidden = !stored
      row.downloadBtn.disabled = !!b
      row.redownloadBtn.disabled = !!b
      row.deleteBtn.disabled = !!b
      if (b) {
        setProgress(row, b)
      } else {
        row.progress.hidden = true
        const err = errors.get(region.id)
        row.progress.textContent = err ? err : ''
        if (err) row.progress.hidden = false
      }
    }
  }

  async function reloadStore(): Promise<void> {
    try {
      usedBytes = await deps.store.bytesUsed()
    } catch {
      usedBytes = 0
    }
    try {
      const listMeta = await deps.store.listMeta()
      metas = new Map(listMeta.map((m) => [m.id, m]))
    } catch {
      metas = new Map()
    }
  }

  async function downloadPack(id: string): Promise<void> {
    if (!catalog || busy.has(id)) return
    const region = catalog.regions.find((r) => r.id === id)
    if (!region) return
    const meta = metas.get(id) ?? null
    const stored = storedPackUpToDate(meta, region, catalog.version)
    const replacing = stored ? (meta?.bytes ?? 0) : 0
    if (!canStorePack(usedBytes, region.bytes, deps.store.maxBytes, replacing)) {
      errors.set(id, T.noSpace)
      setStatus(T.noSpace, 'error')
      refresh()
      return
    }
    errors.delete(id)
    const controller = new AbortController()
    const b: BusyState = { done: 0, total: region.bytes, controller }
    busy.set(id, b)
    setStatus(regionLabel(region), 'neutral')
    refresh()
    try {
      // v0.6.0 — 도시 staging: 이전 번들 정리·미완료 표시 → 번들 저장 → 메타 확정(원자적)
      if (deps.store.beginPack) await deps.store.beginPack(id)
      else if (stored) await deps.store.deletePack(id)
      const files: string[] = []
      let done = 0
      for (const f of region.files) {
        const bytes = await deps.fetchFile(f.f, controller.signal)
        if (controller.signal.aborted) throw new Error('aborted')
        await deps.store.putBundle(id, f.f, bytes)
        done += bytes.byteLength
        files.push(f.f)
        b.done = done
        const row = rows.get(id)
        if (row) setProgress(row, b)
      }
      const meta = { id, version: catalog.version, bytes: done, files, downloadedAt: now() }
      if (deps.store.commitPack) await deps.store.commitPack(meta)
      else await deps.store.putMeta(meta)
      busy.delete(id)
      await reloadStore()
      setStatus(fillTemplate(T.savedOk, { city: regionLabel(region) }), 'ok')
      refresh()
      deps.onChanged?.()
    } catch (e) {
      busy.delete(id)
      const aborted = controller.signal.aborted || (e instanceof Error && e.message === 'aborted')
      // 부분 저장 정리 — 중단·실패 모두 번들·staging 을 지운다
      try {
        if (deps.store.abortPack) await deps.store.abortPack(id)
        else await deps.store.deletePack(id)
      } catch {
        /* ignore */
      }
      if (!aborted) {
        // v0.6.0 — QuotaExceededError(저장 공간 부족)는 일반 실패와 다른 안내
        const msg = isStorageFullError(e) ? T.noSpace : T.failed
        errors.set(id, msg)
        setStatus(msg, 'error')
      }
      await reloadStore()
      refresh()
      deps.onChanged?.()
    }
  }

  async function deletePack(id: string): Promise<void> {
    if (!catalog || busy.has(id)) return
    const region = catalog.regions.find((r) => r.id === id)
    if (!region) return
    try {
      await deps.store.deletePack(id)
      errors.delete(id)
      await reloadStore()
      setStatus(fillTemplate(T.deleted, { city: regionLabel(region) }), 'neutral')
    } catch {
      setStatus(T.failed, 'error')
    }
    refresh()
    deps.onChanged?.()
  }

  toggle.addEventListener('change', () => {
    void deps.settings.setAutoLive(toggle.checked === true).then(() => {
      refresh()
      deps.onChanged?.()
    })
  })

  // 첫 렌더: 토글·용량 표시 → 고아 번들 정리 → 카탈로그 로드 → 목록
  refresh()
  void (async () => {
    try {
      await deps.store.cleanupOrphans?.()
    } catch {
      /* 정리 실패는 무시 — 표시는 그대로 */
    }
    await reloadStore()
    refresh()
    try {
      const cat = await deps.loadCatalog()
      if (destroyed) return
      if (!cat) {
        catalogState = 'error'
        catalog = null
      } else {
        catalog = cat
        catalogState = 'ok'
      }
    } catch {
      if (destroyed) return
      catalogState = 'error'
      catalog = null
    }
    renderRows()
    await reloadStore()
    refresh()
  })()

  return {
    root,
    refresh() {
      void reloadStore().then(() => refresh())
    },
    destroy() {
      destroyed = true
      for (const b of busy.values()) b.controller.abort()
      busy.clear()
      root.remove()
    },
  }
}
