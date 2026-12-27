# Even Hub submission checklist — Toilet Nav (공공 화장실 내비)

Status: **local-only preparation**. No Even Hub project, upload, beta promotion or public release exists yet.
`[x]` = verified on the local build / config; `[ ]` = must be done or verified on a real device or by a person before submitting.

## A. Manifest (`app/app.json`)

- [x] **App name ≤ 20 characters** — `공공 화장실 내비` (9 characters including spaces). The CLI validates
      `name` at max 20.
- [x] **Name does not contain “Even”** — checked case-insensitively by `app/tests/app-config.test.ts`.
- [x] **Tagline ≤ 50 characters** — `가까운 공공 화장실과 약도를 안경에서` (18 characters).
- [x] **Package id format** — `com.cheumbu.toiletnav` placeholder matches `^[a-z][a-z0-9]*(\.[a-z][a-z0-9]*)+$`;
      replace it with the real owner id via `scripts/configure_owner.py --package-id …` before upload.
- [x] **`edition` 202601, `entrypoint` index.html, `min_sdk_version` 0.0.16, `min_app_version` 2.5.0**
      (the CLI's floor for SDK 0.0.16 is 2.2.10; a higher declared value is kept).
- [x] **`supported_languages`** lists 8 valid codes only: `en, de, fr, es, it, zh, ja, ko`
      (en/ko/ja complete, others fall back to en).
- [ ] **Every permission is declared with a clear description (max 300 characters)** — done in `app.json`; review the
      wording on the listing screen.
- [ ] **All network origins are declared, origin-only (no paths, no wildcards)**:
      - `https://cheumbu.github.io` (GitHub Pages: packs, manifests, privacy/attribution pages)
      - `https://tiles.openfreemap.org` (phone map style, tiles, glyphs, sprites)
      - `https://cdn.jsdelivr.net` (fallback mirror of the same static packs)
      - [ ] Confirm no other host is requested at runtime (dev tools network log on device).
- [x] **Location permission description** states memory-only use and no server storage.

## B. Privacy policy URL (listing requirement)

- [ ] `https://cheumbu.github.io/toilet-nav/privacy.html` is publicly reachable (HTTP 200) **after** Pages is enabled.
- [x] Privacy page lists: no account; location processed in phone memory only; nothing stored on a server;
      `localStorage` + IndexedDB cache; **both permissions** (location, network) and what happens if location is denied;
      **all three origins** with purpose, provider, country and international-transfer note; retention/deletion; children;
      changes; contact via GitHub Issues.
- [x] Repository copy `PRIVACY.md` matches the page (effective date 2026-12-27, v0.1.0).
- [ ] Put the same URL into the Even Hub store listing and app description.

## C. Device behaviour (review tests)

- [ ] **App keeps running with the phone screen locked for 5 minutes** — start from the list or navigate screen, lock
      the phone, wait ≥ 5 minutes, unlock: the app resumes on the same screen without crashing or losing state.
      Test with the location permission granted and with it denied.
- [ ] **Root double-tap exits** — on the root list a double-tap calls `shutDownPageContainer(1)` and the glasses return
      to the previous screen/app. (Single tap opens the detail; never exit from a sub-screen on a single tap.)
- [ ] **Permission denial path** — denying location does not crash: manual region selection and list browsing still work.
- [ ] **Glasses rendering** — list rows (6 max), detail lines wrap within the G2 text budget (~13 CJK / 26 latin units
      per line, 999 UTF-8 bytes), no emoji, no clipped glyphs.
- [ ] **Sketch upload** — 288×144 4-bit image appears correctly on the G2 (`updateImageRawData` nibble order verified);
      road sketch and point-sketch fallback both render; “Sketch · not navigation” and “Arrived · look around” visible.
- [ ] **Location bridge** — `getAppLocation` / `startAppLocationUpdates` returns fixes on a real phone while unlocked;
      heading is “when available” (app must still work without heading).
- [ ] **Phone companion map** — OpenFreeMap tiles/glyphs/sprites load under the WebView whitelist; MapLibre WebGL runs at
      a usable frame rate; when the map fails the canvas sketch appears.
- [ ] **Offline** — after one successful load, turning off the network still shows the cached list (IndexedDB cache).

## D. Privacy / safety checks

- [x] No account, login, ads, analytics or tracking SDK in the app bundle.
- [x] No API keys or secrets in the `.ehpk` (public-repo audit passes).
- [x] No real-time occupancy claims; “Hours unknown” shown where opening hours are not known.
- [x] Attribution visible in-app: `Data: © OpenStreetMap contributors (ODbL) + 공공데이터`, `서울시 상세` badge,
      About/data-licenses screen with links to `privacy.html` and `attribution.html`.
- [x] No personal data in the package: no phone numbers, manager names, e-mails or local paths.

## E. Packaging and Beta slot

- [x] Local package builds: `bash scripts/build_ehpk.sh` → `build/toilet-nav-0.1.0.ehpk`
      (`evenhub pack app.json dist --sdk-ver 0.0.16`; no network call, manifest stamped `min_app_version 2.5.0`).
- [ ] Package rebuilt after `configure_owner.py` with the real package id and owner origin.
- [ ] **Even Hub project created** (first upload creates it) — Private build `0.1.0`.
- [ ] **Beta slot** — one beta build per app: Builds tab → `Private` tag → `Beta` → **Promote to Beta**
      (or `evenhub promote 0.1.0 --to beta`). Promoting another version replaces the beta build.
- [ ] **Testers** — invited from the Testing group tab; each tester must accept the invitation and show `Active`
      before installing. Install via Even Realities App → Even Hub → Beta builds.
- [ ] Store listing prepared: short/long description, icon, screenshots, privacy URL, data-source notes.
      Public publishing and review stay in the Even Hub portal; released public builds are immutable (fix-forward).

## F. Listing text (draft)

- **Name:** 공공 화장실 내비 (working English name: Toilet Nav)
- **Tagline:** 가까운 공공 화장실과 약도를 안경에서
- **Short description:** 전 세계 공공 화장실을 가까운 순으로 보여 주는 G2 앱. 운영시간(계산값)·거리·방향·약도.
  위치는 휴대폰 메모리에서만 사용하며 서버에 저장하지 않습니다. 계정·광고 없습니다.
- **Data notice:** © OpenStreetMap contributors (ODbL 1.0) + 한국 공공데이터. 서울 상세는 공공누리 제1유형(출처표시) 분리 레이어.
  실시간 점유 정보는 제공하지 않으며, 운영시간은 게시된 일정 기준입니다.
- **Privacy policy:** `https://cheumbu.github.io/toilet-nav/privacy.html`
