/**
 * v0.6.2 — 테스트 전용 최소 MVT 인코더 (OpenFreeMap `transportation` 레이어, extent 4096).
 * `ofm.test.ts` 의 합성 타일 인코더를 재사용 가능하게 옮긴 것.
 */
function varint(v: number): number[] {
  const out: number[] = []
  let n = v >>> 0
  while (n > 0x7f) {
    out.push((n & 0x7f) | 0x80)
    n >>>= 7
  }
  out.push(n)
  return out
}

function tag(field: number, wire: number): number[] {
  return varint((field << 3) | wire)
}

function bytesField(field: number, data: number[]): number[] {
  return [...tag(field, 2), ...varint(data.length), ...data]
}

function varintField(field: number, v: number): number[] {
  return [...tag(field, 0), ...varint(v)]
}

function strField(field: number, s: string): number[] {
  return bytesField(field, [...new TextEncoder().encode(s)])
}

function packed(field: number, vals: number[]): number[] {
  return bytesField(field, vals.flatMap(varint))
}

function zigzag(v: number): number {
  return (v << 1) ^ (v >> 31)
}

export interface TestMvtFeature {
  cls: string
  ramp?: number
  type?: number
  /** 타일 픽셀 좌표 [x, y] (extent 4096) */
  line: Array<[number, number]>
}

export function makeMvtTile(features: TestMvtFeature[], extent = 4096): Uint8Array {
  const keys: string[] = []
  const values: Array<string | number> = []
  const keyIdx = (s: string): number => {
    let i = keys.indexOf(s)
    if (i < 0) {
      keys.push(s)
      i = keys.length - 1
    }
    return i
  }
  const valIdx = (v: string | number): number => {
    let i = values.indexOf(v)
    if (i < 0) {
      values.push(v)
      i = values.length - 1
    }
    return i
  }
  const valueMsg = (v: string | number): number[] => (typeof v === 'number' ? varintField(4, v) : strField(1, v))
  const featureMsgs: number[][] = []
  for (const f of features) {
    const tags: number[] = [keyIdx('class'), valIdx(f.cls)]
    if (f.ramp != null) tags.push(keyIdx('ramp'), valIdx(f.ramp))
    const geom: number[] = []
    let px = 0
    let py = 0
    f.line.forEach((p, i) => {
      const dx = p[0] - px
      const dy = p[1] - py
      px = p[0]
      py = p[1]
      if (i === 0) {
        geom.push(9)
        geom.push(zigzag(dx), zigzag(dy))
      } else {
        if (i === 1) geom.push((2 & 0x7) | ((f.line.length - 1) << 3))
        geom.push(zigzag(dx), zigzag(dy))
      }
    })
    const fm = [...packed(2, tags), ...varintField(3, f.type ?? 2), ...packed(4, geom)]
    featureMsgs.push(fm)
  }
  const layer: number[] = [
    ...varintField(15, 2),
    ...strField(1, 'transportation'),
    ...featureMsgs.flatMap((fm) => bytesField(2, fm)),
    ...keys.flatMap((k) => strField(3, k)),
    ...values.flatMap((v) => bytesField(4, valueMsg(v))),
    ...varintField(5, extent),
  ]
  return new Uint8Array(bytesField(3, layer))
}

/** 위경도 → 그 타일 안 픽셀 좌표(extent 4096) */
export function latLonToTilePixel(lat: number, lon: number, z: number, tx: number, ty: number, extent = 4096): [number, number] {
  const n = 2 ** z
  const la = (lat * Math.PI) / 180
  const fx = ((lon + 180) / 360) * n - tx
  const fy = ((1 - Math.log(Math.tan(la) + 1 / Math.cos(la)) / Math.PI) / 2) * n - ty
  return [Math.round(fx * extent), Math.round(fy * extent)]
}

/** 테스트용 합성 타일 — lat/lon 이 속한 타일이면 그 지점을 지나는 간선(primary) 도로를, 다른 타일이면 가운데 도로를 그린다 */
export function syntheticRoadTile(tile: { z: number; x: number; y: number }, center: { lat: number; lon: number }): Uint8Array {
  const n = 2 ** tile.z
  const la = (center.lat * Math.PI) / 180
  const cx = Math.floor(((center.lon + 180) / 360) * n)
  const cy = Math.floor(((1 - Math.log(Math.tan(la) + 1 / Math.cos(la)) / Math.PI) / 2) * n)
  if (tile.x === cx && tile.y === cy) {
    const [px, py] = latLonToTilePixel(center.lat, center.lon, tile.z, tile.x, tile.y)
    const x0 = Math.max(0, px - 400)
    const x1 = Math.min(4096, px + 400)
    return makeMvtTile([
      { cls: 'primary', line: [[x0, py], [x1, py]] },
      { cls: 'secondary', line: [[px, Math.max(0, py - 300)], [px, Math.min(4096, py + 300)]] },
    ])
  }
  return makeMvtTile([{ cls: 'tertiary', line: [[200, 2048], [3800, 2048]] }])
}
