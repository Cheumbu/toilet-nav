/**
 * v1.3.3 Beta — 포켓 모드 글씨·버튼 가독성 개선 회귀 테스트.
 *
 *  · 포켓 모드 배경은 OLED 순수 검정 #000000 유지(바뀌면 실패).
 *  · 글씨·버튼은 읽기 편한 회색으로 밝아짐 — 상태 글자 #8a8a8a(약 6:1)
 *    · 배너 #c0c0c0(약 11.5:1) · 버튼 글자 #b8b8b8(약 10.6:1) · 버튼 테두리 #666666(약 3.7:1).
 *  · DOM 오버레이 실제 출력(cssText)이 이 값과 일치하고, 옛 어두운 값(#2a2a2a·#3a3a3a)이나 순백(#ffffff)이 남지 않는다.
 */
import { afterEach, describe, expect, it } from 'vitest'
import {
  POCKET_BG_HEX,
  POCKET_DIM_TEXT_HEX,
  POCKET_UNLOCK_HOLD_MS,
} from '../src/config.ts'
import {
  POCKET_BANNER_TEXT_HEX,
  POCKET_BUTTON_BORDER_HEX,
  POCKET_BUTTON_TEXT_HEX,
  POCKET_OVERLAY_ID,
  PocketSession,
  createDomPocketOverlay,
} from '../src/companion/pocket-mode.ts'

// --------------------------------------------------------------------------- WCAG 명암비 도우미
function channel(v: number): number {
  const s = v / 255
  return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4)
}
function luminance(hex: string): number {
  const h = hex.replace('#', '')
  const r = parseInt(h.slice(0, 2), 16)
  const g = parseInt(h.slice(2, 4), 16)
  const b = parseInt(h.slice(4, 6), 16)
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b)
}
function contrast(a: string, b: string): number {
  const la = luminance(a)
  const lb = luminance(b)
  const hi = Math.max(la, lb)
  const lo = Math.min(la, lb)
  return (hi + 0.05) / (lo + 0.05)
}

// --------------------------------------------------------------------------- 가짜 DOM
class FakeEl {
  tagName: string
  id = ''
  type = ''
  className = ''
  attrs: Record<string, string> = {}
  children: FakeEl[] = []
  parentNode: FakeEl | null = null
  style: Record<string, string> = {}
  listeners: Record<string, Array<(e?: any) => void>> = {}
  nodeType = 1
  private _text = ''
  constructor(tag: string) {
    this.tagName = tag.toUpperCase()
  }
  get textContent(): string {
    if (this.children.length > 0 && !this._text) return this.children.map((c) => c.textContent).join('')
    return this._text
  }
  set textContent(v: string) {
    this._text = v == null ? '' : String(v)
    this.children = []
  }
  appendChild(c: FakeEl): FakeEl {
    c.parentNode = this
    this.children.push(c)
    return c
  }
  append(...nodes: FakeEl[]): void {
    for (const n of nodes) this.appendChild(n)
  }
  removeChild(c: FakeEl): FakeEl {
    const i = this.children.indexOf(c)
    if (i >= 0) this.children.splice(i, 1)
    c.parentNode = null
    return c
  }
  setAttribute(k: string, v: string): void {
    this.attrs[k] = v
  }
  addEventListener(type: string, cb: (e?: any) => void): void {
    ;(this.listeners[type] ||= []).push(cb)
  }
  find(pred: (e: FakeEl) => boolean): FakeEl | null {
    if (pred(this)) return this
    for (const c of this.children) {
      const hit = c.find(pred)
      if (hit) return hit
    }
    return null
  }
  all(): FakeEl[] {
    const out: FakeEl[] = [this]
    for (const c of this.children) out.push(...c.all())
    return out
  }
  byId(id: string): FakeEl | null {
    return this.find((e) => e.id === id)
  }
}

const origDocument = (globalThis as any).document
afterEach(() => {
  ;(globalThis as any).document = origDocument
})

function installFakeDocument(): FakeEl {
  const body = new FakeEl('body')
  ;(globalThis as any).document = {
    createElement: (tag: string) => new FakeEl(tag),
    body,
    documentElement: body,
  }
  return body
}

function makeSession() {
  let now = 1_000_000
  let seq = 1
  const timers = new Map<number, { at: number; cb: () => void }>()
  const session = new PocketSession({
    now: () => now,
    setTimer: (cb, ms) => {
      const id = seq++
      timers.set(id, { at: now + ms, cb })
      return id
    },
    clearTimer: (h) => {
      timers.delete(h as number)
    },
    getLang: () => 'ko',
  })
  return {
    session,
    advance(ms: number) {
      now += ms
      for (const [id, tm] of [...timers.entries()].sort((a, b) => a[1].at - b[1].at)) {
        if (tm.at <= now && timers.has(id)) {
          timers.delete(id)
          tm.cb()
        }
      }
    },
  }
}

describe('v1.3.3 포켓 모드 색상 상수 — 배경 #000000 유지 + 글씨·버튼 밝기', () => {
  it('배경은 OLED 순수 검정 #000000 그대로다', () => {
    expect(POCKET_BG_HEX).toBe('#000000')
    const h = makeSession()
    h.session.startNavigation()
    expect(h.session.view().bg).toBe('#000000')
  })

  it('상태 글자는 #8a8a8a — #000000 위 명암비 약 6:1, 옛 #2a2a2a 보다 확실히 밝다', () => {
    expect(POCKET_DIM_TEXT_HEX).toBe('#8a8a8a')
    const ratio = contrast(POCKET_DIM_TEXT_HEX, POCKET_BG_HEX)
    expect(ratio).toBeGreaterThanOrEqual(5.5)
    expect(ratio).toBeLessThan(8) // 순백(#ffffff, 21:1) 눈부심 없이
    expect(ratio).toBeGreaterThan(contrast('#2a2a2a', POCKET_BG_HEX) * 3)
    const h = makeSession()
    h.session.startNavigation()
    expect(h.session.view().dimText).toBe('#8a8a8a')
  })

  it('배너 #c0c0c0 · 버튼 글자 #b8b8b8 · 버튼 테두리 #666666 — 모두 읽을 만한 회색', () => {
    expect(POCKET_BANNER_TEXT_HEX).toBe('#c0c0c0')
    expect(POCKET_BUTTON_TEXT_HEX).toBe('#b8b8b8')
    expect(POCKET_BUTTON_BORDER_HEX).toBe('#666666')
    expect(contrast(POCKET_BANNER_TEXT_HEX, POCKET_BG_HEX)).toBeGreaterThanOrEqual(7)
    expect(contrast(POCKET_BUTTON_TEXT_HEX, POCKET_BG_HEX)).toBeGreaterThanOrEqual(7)
    expect(contrast(POCKET_BUTTON_BORDER_HEX, POCKET_BG_HEX)).toBeGreaterThanOrEqual(3)
  })
})

describe('v1.3.3 DOM 오버레이 출력 — 실제 인라인 스타일(cssText)이 새 색과 일치', () => {
  it('잠금 상태 — 배경 #000000 · 상태 글자 · 배너가 새 회색으로 그려진다', () => {
    const body = installFakeDocument()
    const port = createDomPocketOverlay((globalThis as any).document, {
      onPointerDown: () => undefined,
      onPointerUp: () => undefined,
      onExit: () => undefined,
      onRelock: () => undefined,
      onReenter: () => undefined,
    })
    const h = makeSession()
    h.session.startNavigation()
    port.render(h.session.view())

    const root = body.byId(POCKET_OVERLAY_ID)!
    expect(root).toBeTruthy()
    expect(root.style.cssText).toContain('background:#000000')
    expect(root.style.background).toBe('#000000')

    const els = body.all()
    // 상태 글자(제목·힌트·정직 고지·웨이크록) — 모두 POCKET_DIM_TEXT_HEX
    const dimEls = els.filter((e) => e.style.cssText?.includes(`color:${POCKET_DIM_TEXT_HEX}`))
    expect(dimEls.length).toBeGreaterThanOrEqual(3)
    // 배너 — #c0c0c0, 예전 #3a3a3a 아님
    const banner = els.find((e) => e.style.cssText?.includes('font-weight:600'))!
    expect(banner).toBeTruthy()
    expect(banner.style.cssText).toContain(`color:${POCKET_BANNER_TEXT_HEX}`)
    expect(banner.style.cssText).not.toContain('#3a3a3a')
  })

  it('잠금 해제 상태 — 버튼은 검정 배경 유지 + 테두리 #666666 · 글자 #b8b8b8', () => {
    const body = installFakeDocument()
    const port = createDomPocketOverlay((globalThis as any).document, {
      onPointerDown: () => undefined,
      onPointerUp: () => undefined,
      onExit: () => undefined,
      onRelock: () => undefined,
      onReenter: () => undefined,
    })
    const h = makeSession()
    h.session.startNavigation()
    h.session.pointerDown()
    h.advance(POCKET_UNLOCK_HOLD_MS)
    const view = h.session.view()
    expect(view.locked).toBe(false)
    port.render(view)

    const buttons = body.all().filter((e) => e.tagName === 'BUTTON' && e.style.cssText?.includes('min-height:44px'))
    expect(buttons.length).toBe(2)
    for (const b of buttons) {
      expect(b.style.cssText).toContain('background:#000')
      expect(b.style.cssText).toContain(`border:1px solid ${POCKET_BUTTON_BORDER_HEX}`)
      expect(b.style.cssText).toContain(`color:${POCKET_BUTTON_TEXT_HEX}`)
      expect(b.style.cssText).not.toContain('#2a2a2a')
      expect(b.style.cssText).not.toContain('#3a3a3a')
    }
  })

  it('오버레이 전체에 옛 어두운 값(#2a2a2a·#3a3a3a)이나 순백 글자(#ffffff·#fff)가 남지 않는다', () => {
    const body = installFakeDocument()
    const port = createDomPocketOverlay((globalThis as any).document, {
      onPointerDown: () => undefined,
      onPointerUp: () => undefined,
      onExit: () => undefined,
      onRelock: () => undefined,
      onReenter: () => undefined,
    })
    const h = makeSession()
    h.session.startNavigation()
    h.session.pointerDown()
    h.advance(POCKET_UNLOCK_HOLD_MS)
    port.render(h.session.view())

    const root = body.byId(POCKET_OVERLAY_ID)!
    for (const e of root.all()) {
      const css = e.style.cssText ?? ''
      expect(css).not.toContain('#2a2a2a')
      expect(css).not.toContain('#3a3a3a')
      expect(css).not.toMatch(/(?:^|;)color:#(?:fff(?:fff)?)(?:;|$)/i)
    }
    port.destroy()
  })
})
