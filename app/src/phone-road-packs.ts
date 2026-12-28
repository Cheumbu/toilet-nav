/**
 * v0.6.2 — 휴대폰 WebView `오프라인 지도` 섹션 (진단 페이지와 분리된 별도 섹션, 폰 UI 전면 개편).
 *
 *  - 용량 게이지 바: `사용 중 X.X / 50 MB` + 진행 막대(role=progressbar)
 *  - 카드 A `내 주변 바로 저장` (전 세계 어디서나): 큰 강조 버튼 `현재 위치 주변 도로 저장`
 *      → 현재 GPS 위치(없음·정확도 불량이면 안내) 기준 OpenFreeMap z13 3×3 타일을
 *        `toilet-nav-offline-roads` v2(50 MiB)에 `local-pin:{latGrid}:{lonGrid}` 핀으로 원자적 저장
 *      → 저장된 주변 핀 목록(`현재 위치 주변 · 저장 시각 · 타일 수 · 크기`) + 삭제
 *      → 한국이면 `한국은 기본 도로 팩에 포함돼 있어요` 안내
 *  - 카드 B `여행지 도시 미리 받기 (15개 도시)`: 1줄 설명 + `자동 도로 정보 받기 (OFM 실시간)` 토글
 *      + 접이식 도시 목록(국기 · 도시명 · 예상 용량 · 저장됨 배지 · 진행률 · 다운로드/다시 받기/삭제)
 *  - 하단 attribution: `© OpenStreetMap contributors (ODbL) · OpenFreeMap · OpenMapTiles`
 *  - 다크모드 고대비(AA 4.5:1+) — index.html 의 `--tn-*` 토큰만 쓴다. 글자는 textContent 로만 넣는다.
 */
import type { RoadSettingsStore } from './core/roads-settings.ts'
import { OFFLINE_ROADS_MAX_BYTES } from './config.ts'
import { isStorageFullError } from './data/idb-util.ts'
import {
  LOCAL_PIN_MAX_ACCURACY_M,
  isKoreaLatLon,
  isLocalPinMeta,
  localPinTiles,
  type LocalPinMeta,
  type LocalPinProgress,
} from './data/local-pins.ts'
import {
  canStorePack,
  formatMb,
  storedPackUpToDate,
  type OfflineRoadPackStore,
  type ReplacementHandle,
  type RoadsRegion,
  type RoadsRegionsManifest,
  type StoredRoadPackMeta,
} from './data/roads-regions.ts'
import { resolveLanguage, type Lang } from './i18n/index.ts'

/** v0.6.2 — 현재 위치(폰 브리지 getAppLocation). 정확도는 선택(없으면 null/undefined). */
export interface PhoneGeoLocation {
  lat: number
  lon: number
  accuracy?: number | null
}

export interface PhoneRoadPacksDeps {
  lang?: string
  /** 지역 카탈로그 (loader.loadRoadsRegionsManifest) */
  loadCatalog: () => Promise<RoadsRegionsManifest | null>
  /** 번들 파일 1개 다운로드 (loader.fetchRoadRegionFile) */
  fetchFile: (file: string, signal?: AbortSignal) => Promise<Uint8Array>
  store: OfflineRoadPackStore
  settings: RoadSettingsStore
  /** v0.6.2 — 현재 위치(없거나 실패하면 null) */
  getLocation?: () => Promise<PhoneGeoLocation | null>
  /** v0.6.2 — 현재 위치 주변 도로 저장(loader.saveLocalPinAround) */
  savePin?: (
    lat: number,
    lon: number,
    opts?: { signal?: AbortSignal; onProgress?: (p: LocalPinProgress) => void },
  ) => Promise<StoredRoadPackMeta>
  /** v0.6.3 LN-01 — 저장·다운로드 진행 상태가 바뀔 때 알린다(언어 변경 잠금용) */
  onBusyChange?: (busy: boolean) => void
  onChanged?: () => void
  now?: () => number
}

export interface PhoneRoadPacksView {
  root: HTMLElement
  refresh(): void
  destroy(): void
  /** v0.6.3 LN-01 — 저장·다운로드가 진행 중인가 */
  isBusy(): boolean
}

interface PacksText {
  title: string
  gauge: string
  gaugeAria: string
  bestEffort: string
  // 카드 A — 내 주변 바로 저장
  pinTitle: string
  pinTag: string
  pinDesc: string
  pinSave: string
  pinSaveBusy: string
  pinProgress: string
  pinLocating: string
  pinNoLocation: string
  pinPoorAccuracy: string
  pinKoreaNote: string
  pinSaved: string
  /** v0.6.3 LP-04 — 일부 타일만 저장된 경우(타일 n/total) */
  pinSavedPartial: string
  pinFailed: string
  pinDeleted: string
  pinDeleteConfirm: string
  cancel: string
  pinName: string
  pinMeta: string
  pinListLabel: string
  /** v0.6.3 CA-02 — 기기 저장소를 쓰지 못해 메모리로만 저장 중일 때 경고 배너 */
  storageWarning: string
  // 카드 B — 여행지 도시 미리 받기
  citiesTitle: string
  citiesDesc: string
  citiesSummary: string
  toggle: string
  toggleNote: string
  // 도시 목록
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
    title: '오프라인 지도',
    gauge: '사용 중 {used} / {cap} MiB',
    gaugeAria: '오프라인 저장 용량',
    bestEffort: '기기 저장공간 정리 시 삭제될 수 있으며 다시 받을 수 있습니다.',
    pinTitle: '내 주변 바로 저장',
    pinTag: '전 세계 어디서나',
    pinDesc: '지금 있는 곳 주변 도로를 기기에 저장해요',
    pinSave: '현재 위치 주변 도로 저장',
    pinSaveBusy: '저장하는 중…',
    pinProgress: '타일 {done} / {total} 저장 중…',
    pinLocating: '현재 위치를 확인하는 중…',
    pinNoLocation: '현재 위치를 확인할 수 없어요. 위치 권한을 확인한 뒤 다시 시도해 주세요.',
    pinPoorAccuracy: '위치 정확도가 낮아요(±{acc}m). 잠시 후 다시 시도해 주세요.',
    pinKoreaNote: '한국은 기본 도로 팩에 포함돼 있어요 — 오프라인에서도 기본 약도가 보여요. 기본 팩을 못 받을 때를 대비해 지금 위치 주변도 저장해 둘 수 있어요.',
    pinSaved: '주변 도로 타일 {n}개를 저장했어요. 오프라인에서도 약도가 보여요.',
    pinSavedPartial: '주변 도로 타일 {n}/{total}개를 저장했어요 · 일부 지역은 도로가 없을 수 있어요.',
    pinFailed: '저장하지 못했어요. 연결을 확인한 뒤 다시 시도해 주세요.',
    pinDeleted: '저장한 주변 지역을 삭제했어요.',
    pinDeleteConfirm: '이 주변 지역을 삭제할까요?',
    cancel: '취소',
    pinName: '현재 위치 주변',
    pinMeta: '{time} · 타일 {n}개 · {mb} MiB',
    pinListLabel: '저장한 주변 지역',
    storageWarning: '기기 저장소를 사용할 수 없어요 — 지금 저장한 내용은 앱을 종료하면 사라질 수 있어요.',
    citiesTitle: '여행지 도시 미리 저장 ({n}개 도시)',
    citiesDesc: '출발 전에 도시 통째로 한 번에 저장해 두세요',
    citiesSummary: '도시 목록 보기 ({n}개)',
    toggle: '자동 도로 정보 받기 (OFM 실시간)',
    toggleNote: '켜면 해외에서 OpenFreeMap 도로 타일을 받아 약도를 그려요(해외에서는 로밍·데이터 요금이 들 수 있어요). 끄면 저장된 오프라인 지도만 사용해요.',
    saved: '저장됨',
    download: '저장',
    redownload: '다시 저장',
    delete: '삭제',
    progress: '{pct}% · {mb} / {total} MiB',
    failed: '저장 실패 · 다시 시도',
    noSpace: '저장 공간이 부족해요. 다른 지역을 삭제한 뒤 다시 시도해 주세요.',
    deleted: '{city} 팩을 삭제했어요.',
    savedOk: '{city} 팩을 저장했어요.',
    loading: '지역 목록을 불러오는 중…',
    loadFailed: '지역 목록을 불러오지 못했어요. 연결을 확인해 주세요.',
    noRegions: '저장할 수 있는 지역이 없어요.',
    attribution: '© OpenStreetMap contributors (ODbL) · OpenFreeMap · OpenMapTiles',
  },
  en: {
    title: 'Offline map',
    gauge: 'Used {used} / {cap} MiB',
    gaugeAria: 'Offline storage usage',
    bestEffort: 'May be removed when the device clears storage — you can download it again.',
    pinTitle: 'Save around me now',
    pinTag: 'Anywhere worldwide',
    pinDesc: 'Saves the roads around your current spot to this device',
    pinSave: 'Save roads around my location',
    pinSaveBusy: 'Saving…',
    pinProgress: 'Saving tile {done} / {total}…',
    pinLocating: 'Checking your location…',
    pinNoLocation: 'Could not get your location. Check location permission and try again.',
    pinPoorAccuracy: 'Location accuracy is low (±{acc}m). Try again in a moment.',
    pinKoreaNote: 'Korea is already included in the built-in road pack — the road sketch works offline there. You can also save the area around you now in case the built-in pack cannot be loaded.',
    pinSaved: 'Saved {n} road tiles around you. The sketch works offline too.',
    pinSavedPartial: 'Saved {n} of {total} road tiles around you · some areas may have no roads.',
    pinFailed: 'Could not save. Check the connection and try again.',
    pinDeleted: 'Deleted the saved nearby area.',
    pinDeleteConfirm: 'Delete this nearby area?',
    cancel: 'Cancel',
    pinName: 'Around my location',
    pinMeta: '{time} · {n} tiles · {mb} MiB',
    pinListLabel: 'Saved nearby areas',
    storageWarning: 'Device storage is unavailable — what you save now may disappear when the app closes.',
    citiesTitle: 'Save travel cities ahead ({n} cities)',
    citiesDesc: 'Save a whole city in one tap before you leave',
    citiesSummary: 'Show city list ({n})',
    toggle: 'Download road data automatically (OpenFreeMap live)',
    toggleNote: 'On: overseas, road tiles are fetched from OpenFreeMap (roaming data charges may apply abroad). Off: only saved offline maps are used.',
    saved: 'Saved',
    download: 'Save',
    redownload: 'Save again',
    delete: 'Delete',
    progress: '{pct}% · {mb} / {total} MiB',
    failed: 'Save failed · retry',
    noSpace: 'Not enough storage. Delete another area and try again.',
    deleted: 'Deleted the {city} pack.',
    savedOk: 'Saved the {city} pack.',
    loading: 'Loading the city list…',
    loadFailed: 'Could not load the city list. Check your connection.',
    noRegions: 'No city packs are available.',
    attribution: '© OpenStreetMap contributors (ODbL) · OpenFreeMap · OpenMapTiles',
  },
  ja: {
    title: 'オフライン地図',
    gauge: '使用中 {used} / {cap} MiB',
    gaugeAria: 'オフライン保存容量',
    bestEffort: '端末の空き容量整理で削除されることがあります。再ダウンロードできます。',
    pinTitle: '現在地の周辺を保存',
    pinTag: '世界中どこでも',
    pinDesc: '今いる場所の周辺の道路を端末に保存します',
    pinSave: '現在地の周辺の道路を保存',
    pinSaveBusy: '保存中…',
    pinProgress: 'タイル {done} / {total} を保存中…',
    pinLocating: '現在地を確認中…',
    pinNoLocation: '現在地を確認できません。位置情報の権限を確認して再試行してください。',
    pinPoorAccuracy: '位置の精度が低いです（±{acc}m）。少し待ってからお試しください。',
    pinKoreaNote: '韓国は基本の道路パックに含まれています — オフラインでも基本の略図が表示されます。基本パックを取得できない場合に備えて、現在地の周辺も保存しておけます。',
    pinSaved: '周辺の道路タイル {n}枚を保存しました。オフラインでも略図が表示されます。',
    pinSavedPartial: '周辺の道路タイル {n}/{total}枚を保存しました · 一部の地域は道路がない場合があります。',
    pinFailed: '保存できませんでした。接続を確認して再試行してください。',
    pinDeleted: '保存した周辺地域を削除しました。',
    pinDeleteConfirm: 'この周辺地域を削除しますか？',
    cancel: 'キャンセル',
    pinName: '現在地の周辺',
    pinMeta: '{time} · タイル {n}枚 · {mb} MiB',
    pinListLabel: '保存した周辺地域',
    storageWarning: '端末のストレージを使用できません — 今保存した内容はアプリを終了すると消える可能性があります。',
    citiesTitle: '旅行先の都市を先に保存（{n}都市）',
    citiesDesc: '出発前に都市をまるごと1回で保存',
    citiesSummary: '都市一覧を見る（{n}）',
    toggle: '道路データを自動取得（OpenFreeMap リアルタイム）',
    toggleNote: 'オンにすると海外で OpenFreeMap の道路タイルを取得します（海外ではローミング・データ通信料がかかることがあります）。オフにすると保存済みのオフライン地図のみを使います。',
    saved: '保存済み',
    download: '保存',
    redownload: '再保存',
    delete: '削除',
    progress: '{pct}% · {mb} / {total} MiB',
    failed: '保存に失敗 · 再試行',
    noSpace: '空き容量が不足しています。他の地域を削除してからお試しください。',
    deleted: '{city} パックを削除しました。',
    savedOk: '{city} パックを保存しました。',
    loading: '地域一覧を読み込み中…',
    loadFailed: '地域一覧を読み込めませんでした。接続を確認してください。',
    noRegions: '保存できる地域がありません。',
    attribution: '© OpenStreetMap contributors (ODbL) · OpenFreeMap · OpenMapTiles',
  },
  // v0.6.1 — 简体中文（v0.6.2 개편 문구 반영）
  'zh-Hans': {
    title: '离线地图',
    gauge: '已用 {used} / {cap} MiB',
    gaugeAria: '离线存储用量',
    bestEffort: '设备清理存储空间时可能会被删除，可重新下载。',
    pinTitle: '保存当前位置周边',
    pinTag: '全球任何地方',
    pinDesc: '把当前所在位置周边的道路保存到本机',
    pinSave: '保存当前位置周边道路',
    pinSaveBusy: '正在保存…',
    pinProgress: '正在保存瓦片 {done} / {total}…',
    pinLocating: '正在确认当前位置…',
    pinNoLocation: '无法确认当前位置。请检查位置权限后重试。',
    pinPoorAccuracy: '位置精度较低（±{acc}m）。请稍后重试。',
    pinKoreaNote: '韩国已包含在默认道路包中 — 离线时也会显示默认示意图。以防默认包无法获取，也可以先把当前位置周边保存下来。',
    pinSaved: '已保存周边道路瓦片 {n} 个。离线时也会显示示意图。',
    pinSavedPartial: '已保存周边道路瓦片 {n}/{total} 个 · 部分地区可能没有道路。',
    pinFailed: '保存失败。请检查网络后重试。',
    pinDeleted: '已删除保存的周边区域。',
    pinDeleteConfirm: '要删除这个周边区域吗？',
    cancel: '取消',
    pinName: '当前位置周边',
    pinMeta: '{time} · {n} 个瓦片 · {mb} MiB',
    pinListLabel: '已保存的周边区域',
    storageWarning: '无法使用设备存储 — 现在保存的内容在关闭应用后可能会消失。',
    citiesTitle: '提前下载旅行城市（{n} 个城市）',
    citiesDesc: '出发前把整座城市一次保存好',
    citiesSummary: '查看城市列表（{n}）',
    toggle: '自动获取道路数据（OpenFreeMap 实时）',
    toggleNote: '开启后，在海外会从 OpenFreeMap 获取道路瓦片（海外可能产生漫游数据费用）。关闭后只使用已保存的离线地图。',
    saved: '已保存',
    download: '保存',
    redownload: '重新保存',
    delete: '删除',
    progress: '{pct}% · {mb} / {total} MiB',
    failed: '保存失败 · 请重试',
    noSpace: '存储空间不足。请删除其他区域后再试。',
    deleted: '已删除 {city} 离线包。',
    savedOk: '已保存 {city} 离线包。',
    loading: '正在加载城市列表…',
    loadFailed: '无法加载城市列表。请检查网络连接。',
    noRegions: '没有可保存的城市。',
    attribution: '© OpenStreetMap contributors (ODbL) · OpenFreeMap · OpenMapTiles',
  },
  // v0.6.1 — 繁體中文（v0.6.2 개편 문구 반영）
  'zh-Hant': {
    title: '離線地圖',
    gauge: '已用 {used} / {cap} MiB',
    gaugeAria: '離線儲存用量',
    bestEffort: '裝置清理儲存空間時可能會被刪除，可重新下載。',
    pinTitle: '儲存目前位置周邊',
    pinTag: '全球任何地方',
    pinDesc: '把目前所在位置周邊的道路儲存到本機',
    pinSave: '儲存目前位置周邊道路',
    pinSaveBusy: '正在儲存…',
    pinProgress: '正在儲存圖磚 {done} / {total}…',
    pinLocating: '正在確認目前位置…',
    pinNoLocation: '無法確認目前位置。請檢查位置權限後重試。',
    pinPoorAccuracy: '位置精度較低（±{acc}m）。請稍後重試。',
    pinKoreaNote: '韓國已包含在預設道路包中 — 離線時也會顯示預設示意圖。為防預設包無法取得，也可以先把目前位置周邊儲存下來。',
    pinSaved: '已儲存周邊道路圖磚 {n} 個。離線時也會顯示示意圖。',
    pinSavedPartial: '已儲存周邊道路圖磚 {n}/{total} 個 · 部分地區可能沒有道路。',
    pinFailed: '儲存失敗。請檢查網路後重試。',
    pinDeleted: '已刪除儲存的周邊區域。',
    pinDeleteConfirm: '要刪除這個周邊區域嗎？',
    cancel: '取消',
    pinName: '目前位置周邊',
    pinMeta: '{time} · {n} 個圖磚 · {mb} MiB',
    pinListLabel: '儲存的周邊區域',
    storageWarning: '無法使用裝置儲存空間 — 現在儲存的內容在關閉應用程式後可能會消失。',
    citiesTitle: '提前下載旅行城市（{n} 個城市）',
    citiesDesc: '出發前把整座城市一次儲存好',
    citiesSummary: '查看城市列表（{n}）',
    toggle: '自動取得道路資料（OpenFreeMap 即時）',
    toggleNote: '開啟後，在海外會從 OpenFreeMap 取得道路圖磚（海外可能產生漫遊資料費用）。關閉後只使用已儲存的離線地圖。',
    saved: '已儲存',
    download: '儲存',
    redownload: '重新儲存',
    delete: '刪除',
    progress: '{pct}% · {mb} / {total} MiB',
    failed: '儲存失敗 · 請重試',
    noSpace: '儲存空間不足。請刪除其他區域後再試。',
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

/** v0.6.2 — 저장한 주변 핀의 저장 시각 표기(언어 로케일, 실패 시 ISO) */
export function formatPinTime(ms: number, lang: Lang): string {
  const locale = lang === 'ko' ? 'ko-KR' : lang === 'ja' ? 'ja-JP' : lang === 'zh-Hans' ? 'zh-CN' : lang === 'zh-Hant' ? 'zh-TW' : 'en-US'
  try {
    return new Intl.DateTimeFormat(locale, { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(ms))
  } catch {
    return new Date(ms).toISOString().slice(5, 16).replace('T', ' ')
  }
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

interface PinBusyState {
  done: number
  total: number
  ok: number
  controller: AbortController
}

const DEFAULT_CITY_COUNT = 15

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

  // ── v0.6.3 CA-02 — 기기 저장소를 쓰지 못해 메모리로만 저장 중일 때의 경고 배너(무고지 강등 금지)
  const storageWarning = el('p', 'tn-storage-warning', T.storageWarning)
  storageWarning.setAttribute('role', 'alert')
  storageWarning.hidden = true

  // ── 용량 게이지 바 (사용 중 X.X / 50 MB)
  const gauge = el('div', 'tn-gauge')
  const gaugeHead = el('div', 'tn-gauge-head')
  const usage = el('span', 'tn-packs-usage tn-gauge-text', '')
  usage.setAttribute('role', 'status')
  usage.setAttribute('aria-live', 'polite')
  const gaugePct = el('span', 'tn-gauge-pct', '0%')
  gaugeHead.append(usage, gaugePct)
  const gaugeTrack = el('div', 'tn-gauge-track')
  gaugeTrack.setAttribute('role', 'progressbar')
  gaugeTrack.setAttribute('aria-label', T.gaugeAria)
  gaugeTrack.setAttribute('aria-valuemin', '0')
  const gaugeFill = el('div', 'tn-gauge-fill')
  gaugeTrack.appendChild(gaugeFill)
  const bestEffort = el('p', 'tn-packs-note tn-gauge-note', T.bestEffort)
  gauge.append(gaugeHead, gaugeTrack, bestEffort)

  // ── 카드 A: 내 주변 바로 저장 (전 세계 어디서나)
  const pinCard = el('section', 'tn-pin-card')
  pinCard.setAttribute('aria-labelledby', 'tn-pin-title')
  const pinHead = el('div', 'tn-pin-card-head')
  const pinTitle = el('h3', 'tn-pin-title', T.pinTitle)
  pinTitle.id = 'tn-pin-title'
  const pinTag = el('span', 'tn-pin-tag', T.pinTag)
  pinHead.append(pinTitle, pinTag)
  const pinDesc = el('p', 'tn-pin-desc', T.pinDesc)
  const pinSaveBtn = el('button', 'tn-pin-save', T.pinSave)
  pinSaveBtn.type = 'button'
  const pinGeoNote = el('p', 'tn-pin-note tn-pin-geo', T.pinKoreaNote)
  pinGeoNote.hidden = true
  const pinStatus = el('div', 'tn-pin-status', '')
  pinStatus.setAttribute('role', 'status')
  pinStatus.setAttribute('aria-live', 'polite')
  const pinList = el('ul', 'tn-pin-list')
  pinList.setAttribute('aria-label', T.pinListLabel)
  pinCard.append(pinHead, pinDesc, pinSaveBtn, pinGeoNote, pinStatus, pinList)

  // ── 카드 B: 여행지 도시 미리 받기 (15개 도시)
  const cityCard = el('section', 'tn-city-card')
  cityCard.setAttribute('aria-labelledby', 'tn-city-title')
  const cityTitle = el('h3', 'tn-city-title', fillTemplate(T.citiesTitle, { n: DEFAULT_CITY_COUNT }))
  cityTitle.id = 'tn-city-title'
  const cityDesc = el('p', 'tn-city-desc', T.citiesDesc)

  // 자동 받기 토글
  const toggleRow = el('div', 'tn-packs-toggle-row')
  const toggleLabel = el('label', 'tn-packs-toggle-label')
  const toggle = el('input', 'tn-packs-toggle')
  toggle.type = 'checkbox'
  const toggleText = el('span', 'tn-packs-toggle-text', T.toggle)
  toggleLabel.append(toggle, toggleText)
  const toggleNote = el('p', 'tn-packs-note', T.toggleNote)
  toggleRow.append(toggleLabel, toggleNote)

  // 접이식 도시 목록
  const citiesAcc = el('details', 'tn-cities-acc')
  const citiesSummary = el('summary', 'tn-cities-summary', fillTemplate(T.citiesSummary, { n: DEFAULT_CITY_COUNT }))
  const citiesBody = el('div', 'tn-cities-body')
  const status = el('div', 'tn-packs-status', '')
  status.setAttribute('role', 'status')
  status.setAttribute('aria-live', 'polite')
  const list = el('ul', 'tn-packs-list')
  citiesBody.append(status, list)
  citiesAcc.append(citiesSummary, citiesBody)
  cityCard.append(cityTitle, cityDesc, toggleRow, citiesAcc)

  const attr = el('p', 'tn-packs-attr', T.attribution)

  root.append(title, storageWarning, gauge, pinCard, cityCard, attr)
  container.appendChild(root)

  let catalog: RoadsRegionsManifest | null = null
  let catalogState: 'loading' | 'ok' | 'error' = 'loading'
  const rows = new Map<string, RegionRow>()
  const busy = new Map<string, BusyState>()
  const errors = new Map<string, string>()
  let usedBytes = 0
  let metas = new Map<string, StoredRoadPackMeta>()
  let pinMetas: LocalPinMeta[] = []
  let pinBusy: PinBusyState | null = null
  let confirmPinId: string | null = null
  let destroyed = false

  function isBusyNow(): boolean {
    return busy.size > 0 || pinBusy != null
  }

  function notifyBusy(): void {
    deps.onBusyChange?.(isBusyNow())
  }

  function setStatus(text: string, kind: 'neutral' | 'ok' | 'error' = 'neutral'): void {
    status.textContent = text
    status.dataset.kind = kind
  }

  function setPinStatus(text: string, kind: 'neutral' | 'ok' | 'error' = 'neutral'): void {
    pinStatus.textContent = text
    pinStatus.dataset.kind = kind
  }

  function regionLabel(r: RoadsRegion): string {
    return regionDisplayName(r, lang)
  }

  function cityCount(): number {
    return catalog && catalog.regions.length > 0 ? catalog.regions.length : DEFAULT_CITY_COUNT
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

  function refreshGauge(): void {
    const maxBytes = deps.store.maxBytes ?? OFFLINE_ROADS_MAX_BYTES
    // v0.6.3 CA-02 — Resilient 저장소가 메모리 전용으로 강등(또는 IndexedDB 미지원)됐으면 경고 배너를 보여 준다
    storageWarning.hidden = !(deps.store.kind === 'memory' || deps.store.isDegraded === true)
    const usedMb = Math.max(0, usedBytes) / (1024 * 1024)
    const capMb = Math.max(0, maxBytes) / (1024 * 1024)
    const pctRaw = capMb > 0 ? (usedMb / capMb) * 100 : 0
    const pct = Math.max(0, Math.min(100, Math.round(pctRaw * 10) / 10))
    usage.textContent = fillTemplate(T.gauge, { used: formatMb(usedBytes), cap: formatMb(maxBytes) })
    gaugePct.textContent = `${Math.round(pct)}%`
    gaugeFill.style.width = `${pct}%`
    gaugeFill.dataset.level = pct >= 90 ? 'high' : 'normal'
    gaugeTrack.setAttribute('aria-valuemax', formatMb(maxBytes))
    gaugeTrack.setAttribute('aria-valuenow', formatMb(usedBytes))
  }

  // ── 저장한 주변 핀 목록
  function buildPinRow(pin: LocalPinMeta): HTMLLIElement {
    const li = el('li', 'tn-pin-item')
    li.dataset.pin = pin.id
    const head = el('div', 'tn-pin-head')
    const name = el('span', 'tn-pin-name', T.pinName)
    const coords = el('span', 'tn-pin-coords', `${pin.center[0].toFixed(3)}, ${pin.center[1].toFixed(3)}`)
    head.append(name, coords)
    const meta = el('div', 'tn-pin-meta', fillTemplate(T.pinMeta, {
      time: formatPinTime(pin.downloadedAt, lang),
      n: pin.tileCount ?? pin.files.length,
      mb: formatMb(pin.bytes),
    }))
    const del = el('button', 'tn-pin-delete', T.delete)
    del.type = 'button'
    del.disabled = pinBusy != null
    if (confirmPinId === pin.id) {
      // v0.6.3 UX — 핀 삭제는 확인을 거친다(오래된 핀 자동 삭제는 하지 않는다)
      const box = el('div', 'tn-pin-confirm')
      box.setAttribute('role', 'group')
      box.setAttribute('aria-label', T.pinDeleteConfirm)
      const q = el('p', 'tn-pin-confirm-text', T.pinDeleteConfirm)
      const actions = el('div', 'tn-pin-confirm-actions')
      const confirmBtn = el('button', 'tn-pin-delete tn-pin-delete-confirm', T.delete)
      confirmBtn.type = 'button'
      confirmBtn.disabled = pinBusy != null
      confirmBtn.addEventListener('click', () => {
        confirmPinId = null
        void deletePin(pin.id)
      })
      const cancelBtn = el('button', 'tn-pin-cancel', T.cancel)
      cancelBtn.type = 'button'
      cancelBtn.addEventListener('click', () => {
        confirmPinId = null
        renderPins()
      })
      actions.append(confirmBtn, cancelBtn)
      box.append(q, actions)
      li.append(head, meta, box)
    } else {
      del.addEventListener('click', () => {
        confirmPinId = pin.id
        renderPins()
      })
      li.append(head, meta, del)
    }
    return li
  }

  function renderPins(): void {
    pinList.replaceChildren()
    for (const pin of pinMetas) pinList.appendChild(buildPinRow(pin))
    pinList.hidden = pinMetas.length === 0
    if (confirmPinId && !pinMetas.some((p) => p.id === confirmPinId)) confirmPinId = null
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
    const size = el('span', 'tn-packs-size', `${formatMb(region.bytes)} MiB`)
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
    refreshGauge()
    renderPins()
    const n = cityCount()
    cityTitle.textContent = fillTemplate(T.citiesTitle, { n })
    citiesSummary.textContent = fillTemplate(T.citiesSummary, { n })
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
    // v0.6.3 UX-06 — 도시 목록은 사용자가 접어 둔 상태를 존중해 자동으로 펼치지 않는다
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
      pinMetas = listMeta.filter(isLocalPinMeta).sort((a, b) => b.downloadedAt - a.downloadedAt)
    } catch {
      metas = new Map()
      pinMetas = []
    }
  }

  // ── 내 주변 바로 저장
  async function savePinNow(): Promise<void> {
    if (pinBusy || destroyed) return
    if (!deps.savePin) {
      setPinStatus(T.pinFailed, 'error')
      return
    }
    setPinStatus(T.pinLocating, 'neutral')
    pinSaveBtn.disabled = true
    let loc: PhoneGeoLocation | null = null
    try {
      loc = deps.getLocation ? await deps.getLocation() : null
    } catch {
      loc = null
    }
    if (destroyed) return
    if (!loc || !Number.isFinite(loc.lat) || !Number.isFinite(loc.lon)) {
      pinSaveBtn.disabled = false
      setPinStatus(T.pinNoLocation, 'error')
      return
    }
    const korea = isKoreaLatLon(loc.lat, loc.lon)
    pinGeoNote.hidden = !korea
    pinGeoNote.textContent = T.pinKoreaNote
    if (typeof loc.accuracy === 'number' && Number.isFinite(loc.accuracy) && loc.accuracy > LOCAL_PIN_MAX_ACCURACY_M) {
      pinSaveBtn.disabled = false
      setPinStatus(fillTemplate(T.pinPoorAccuracy, { acc: Math.round(loc.accuracy) }), 'error')
      return
    }
    const controller = new AbortController()
    // v0.6.3 LP-04 — 진행률의 전체 타일 수는 하드코딩 9 대신 실제 타일 수를 쓴다
    const expectedTiles = localPinTiles(loc.lat, loc.lon).length
    pinBusy = { done: 0, total: expectedTiles, ok: 0, controller }
    notifyBusy()
    pinSaveBtn.disabled = true
    pinSaveBtn.textContent = T.pinSaveBusy
    setPinStatus(fillTemplate(T.pinProgress, { done: 0, total: expectedTiles }), 'neutral')
    let ok = false
    try {
      const meta = await deps.savePin(loc.lat, loc.lon, {
        signal: controller.signal,
        onProgress: (p) => {
          if (!pinBusy) return
          pinBusy.done = p.done
          pinBusy.total = p.total
          pinBusy.ok = p.ok
          setPinStatus(fillTemplate(T.pinProgress, { done: p.done, total: p.total }), 'neutral')
        },
      })
      ok = true
      pinBusy = null
      notifyBusy()
      await reloadStore()
      const m = meta as LocalPinMeta
      const tileCount = typeof m.tileCount === 'number' ? m.tileCount : meta.files.length
      const expected = typeof m.expectedTiles === 'number' ? m.expectedTiles : expectedTiles
      if (tileCount < expected) setPinStatus(fillTemplate(T.pinSavedPartial, { n: tileCount, total: expected }), 'ok')
      else setPinStatus(fillTemplate(T.pinSaved, { n: tileCount }), 'ok')
    } catch (e) {
      pinBusy = null
      notifyBusy()
      const aborted = controller.signal.aborted || (e instanceof Error && e.message === 'aborted')
      if (!aborted) setPinStatus(isStorageFullError(e) ? T.noSpace : T.pinFailed, 'error')
      await reloadStore()
    }
    if (destroyed) return
    if (!ok && controller.signal.aborted) return
    pinSaveBtn.disabled = false
    pinSaveBtn.textContent = T.pinSave
    refresh()
    deps.onChanged?.()
  }

  async function deletePin(id: string): Promise<void> {
    if (pinBusy || destroyed) return
    confirmPinId = null
    try {
      await deps.store.deletePack(id)
      await reloadStore()
      setPinStatus(T.pinDeleted, 'neutral')
    } catch {
      setPinStatus(T.pinFailed, 'error')
    }
    refresh()
    deps.onChanged?.()
  }

  async function downloadPack(id: string): Promise<void> {
    if (!catalog || busy.has(id)) return
    const region = catalog.regions.find((r) => r.id === id)
    if (!region) return
    // v0.6.3 CA-03 — 교체 중에는 기존 팩과 새 번들이 동시에 보관되므로 **최대(peak)** 용량으로 판정한다.
    // (구버전 팩도 실제로는 용량을 차지한다. 동시 보관 공간이 부족하면 업데이트를 거절하고 기존 팩을 유지한다.)
    if (!canStorePack(usedBytes, region.bytes, deps.store.maxBytes, 0)) {
      errors.set(id, T.noSpace)
      setStatus(T.noSpace, 'error')
      refresh()
      return
    }
    errors.delete(id)
    const controller = new AbortController()
    const b: BusyState = { done: 0, total: region.bytes, controller }
    busy.set(id, b)
    notifyBusy()
    setStatus(regionLabel(region), 'neutral')
    refresh()
    let handle: ReplacementHandle | null = null
    try {
      // v0.6.3 — 세대별 staging: 기존 확정 팩은 그대로 두고 이번 세대 staging 에 번들을 쓴다.
      // 실패·중단·용량 초과 시 이번 세대 staging 만 정리되므로 기존 팩은 보존된다.
      handle = await deps.store.beginReplacement(id)
      const h = handle
      const files: string[] = []
      let done = 0
      for (const f of region.files) {
        const bytes = await deps.fetchFile(f.f, controller.signal)
        if (controller.signal.aborted) throw new Error('aborted')
        await deps.store.putReplacementBundle(h, f.f, bytes)
        done += bytes.byteLength
        files.push(f.f)
        b.done = done
        const row = rows.get(id)
        if (row) setProgress(row, b)
      }
      const meta = { id, version: catalog.version, bytes: done, files, downloadedAt: now() }
      await deps.store.commitReplacement(h, meta)
      busy.delete(id)
      notifyBusy()
      await reloadStore()
      setStatus(fillTemplate(T.savedOk, { city: regionLabel(region) }), 'ok')
      refresh()
      deps.onChanged?.()
    } catch (e) {
      busy.delete(id)
      notifyBusy()
      const aborted = controller.signal.aborted || (e instanceof Error && e.message === 'aborted')
      // 부분 저장 정리 — 이번 세대 staging 만 지운다(기존 팩 보존)
      try {
        if (handle) await deps.store.abortReplacement(handle)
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

  pinSaveBtn.addEventListener('click', () => void savePinNow())
  citiesSummary.addEventListener('click', () => {
    // v0.6.3 — 도시 목록은 자동으로 열리지 않는다(사용자가 직접 여닫은 상태 그대로)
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
    isBusy() {
      return isBusyNow()
    },
    destroy() {
      destroyed = true
      for (const b of busy.values()) b.controller.abort()
      busy.clear()
      pinBusy?.controller.abort()
      pinBusy = null
      deps.onBusyChange?.(false)
      root.remove()
    },
  }
}
