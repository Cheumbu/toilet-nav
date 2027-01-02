import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { DATA_SOURCES, OPENFREEMAP_STYLE_URL, PUBLIC_OWNER, PUBLIC_REPO, DATA_TAG, CACHE_MAX_BYTES } from '../src/config.ts'
import { resolveLanguage, SUPPORTED_LANGUAGES as I18N_LANG } from '../src/i18n/index.ts'

const root = fileURLToPath(new URL('..', import.meta.url))
const appJson = JSON.parse(readFileSync(`${root}/app.json`, 'utf-8'))

// Before release the owner is the `Cheumbu` placeholder; after
// `scripts/configure_owner.py --owner <name>` it is a real GitHub name.
const OWNER_OK = /^(Cheumbu|[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?)$/
const REPO_OK = /^(toilet-nav|[A-Za-z0-9._-]+)$/
const TAG_OK = /^(data-2026.12.27.4|[A-Za-z0-9._-]+)$/
const PKG_ID_OK = /^[a-z][a-z0-9]*(\.[a-z][a-z0-9]*)+$/

describe('app.json manifest (Even Hub)', () => {
  it('app name is at most 20 characters and does not contain "Even"', () => {
    expect(appJson.name.length).toBeLessThanOrEqual(20)
    expect(appJson.name.toLowerCase()).not.toContain('even')
    expect(typeof appJson.tagline).toBe('string')
    expect(appJson.tagline.length).toBeLessThanOrEqual(50)
  })

  it('package_id is a valid Even Hub package id (placeholder com.cheumbu.toiletnav or configured)', () => {
    // com.cheumbu.toiletnav before release; scripts/configure_owner.py --package-id replaces it
    expect(appJson.package_id).toMatch(PKG_ID_OK)
    expect(appJson.package_id.split('.').length).toBeGreaterThanOrEqual(2)
    expect(appJson.entrypoint).toBe('index.html')
    expect(appJson.min_sdk_version).toBe('0.0.16')
  })

  it('declares the Even Hub manifest languages — en/ko/ja/zh (v0.6.1; the CLI schema accepts only zh for Chinese) and every one resolves to a complete dictionary', () => {
    // Even Hub `evenhub pack` schema: valid values are en, de, fr, es, it, zh, ja, ko — script variants are not allowed.
    expect(appJson.supported_languages).toEqual(['en', 'ko', 'ja', 'zh'])
    expect([...I18N_LANG]).toEqual(['en', 'ko', 'ja', 'zh-Hans', 'zh-Hant'])
    for (const l of appJson.supported_languages as string[]) {
      if (l === 'zh') continue // manifest `zh` covers both scripts
      expect(I18N_LANG as readonly string[]).toContain(l) // en·ko·ja
    }
    // Chinese: the manifest `zh` covers both scripts, which the app resolves itself
    expect(resolveLanguage('zh-CN')).toBe('zh-Hans')
    expect(resolveLanguage('zh-TW')).toBe('zh-Hant')
    expect(resolveLanguage('zh')).toBe('zh-Hans')
    expect(resolveLanguage('zh-Hant')).toBe('zh-Hant')
  })

  it('version 1.1.2, min_app_version 2.2.10 (the floor for the APIs used)', () => {
    expect(appJson.version).toBe('1.4.1')
    expect(appJson.min_app_version).toBe('2.2.10')
    const pkg = JSON.parse(readFileSync(`${root}/package.json`, 'utf-8'))
    expect(pkg.version).toBe(appJson.version)
  })

  it('network whitelist lists exactly five origins — GitHub Pages, jsDelivr, OpenFreeMap (v0.5.2), HeiGIT (ORS) and SK open API (TMAP)', () => {
    const net = appJson.permissions.find((p: any) => p.name === 'network')
    expect(net).toBeTruthy()
    expect(net.whitelist).toEqual([
      `https://${PUBLIC_OWNER.toLowerCase()}.github.io`,
      'https://cdn.jsdelivr.net',
      'https://tiles.openfreemap.org',
      'https://api.heigit.org',
      'https://apis.openapi.sk.com',
    ])
    for (const w of net.whitelist) {
      expect(w.startsWith('https://')).toBe(true)
      // origin-only (no path, no wildcard)
      expect(w).toMatch(/^https:\/\/[^/]+$/)
    }
    expect(net.whitelist.some((w: string) => w.includes('*'))).toBe(false)
    // v0.5.2 — OpenFreeMap 실시간 z13 오리진이 설명에 드러난다(심사·방침 문구와 일치)
    expect(JSON.stringify(net)).toContain('openfreemap')
  })

  it('declares the location permission with a description', () => {
    const loc = appJson.permissions.find((p: any) => p.name === 'location')
    expect(loc).toBeTruthy()
    expect(loc.desc.length).toBeGreaterThan(10)
  })

  it('every permission description is 1–300 characters and honestly mentions the opt-in route transfer', () => {
    for (const p of appJson.permissions as Array<{ name: string; desc: string }>) {
      expect(p.desc.length, p.name).toBeGreaterThanOrEqual(1)
      expect(p.desc.length, p.name).toBeLessThanOrEqual(300)
    }
    const loc = appJson.permissions.find((p: any) => p.name === 'location')
    const net = appJson.permissions.find((p: any) => p.name === 'network')
    // v0.4.0 — "never sent to a server" is no longer unconditionally true; wording must be conditional on BYOK.
    expect(loc.desc).not.toMatch(/never stored or sent to a server/i)
    expect(loc.desc).toMatch(/own key|BYOK/i)
    expect(loc.desc).toMatch(/routing provider/i)
    expect(net.desc).toMatch(/own API key/i)
    expect(net.desc).toMatch(/HeiGIT|TMAP/i)
  })
})

describe('config placeholders and constants', () => {
  it('owner/repo/data tag are placeholders or valid names (no personal data)', () => {
    expect(PUBLIC_OWNER).toMatch(OWNER_OK)
    expect(PUBLIC_REPO).toMatch(REPO_OK)
    expect(DATA_TAG).toMatch(TAG_OK)
    expect(DATA_SOURCES.map((s) => s.id)).toEqual(['github-pages', 'jsdelivr'])
    expect(DATA_SOURCES[0].baseUrl).toBe(`https://${PUBLIC_OWNER.toLowerCase()}.github.io/${PUBLIC_REPO}`)
    expect(DATA_SOURCES[1].baseUrl).toBe(`https://cdn.jsdelivr.net/gh/${PUBLIC_OWNER}/${PUBLIC_REPO}@${DATA_TAG}`)
    expect(OPENFREEMAP_STYLE_URL.startsWith('https://tiles.openfreemap.org/')).toBe(true)
    expect(CACHE_MAX_BYTES).toBe(20 * 1024 * 1024)
  })
})
