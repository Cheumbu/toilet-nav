# Changelog

## [0.2.0] — 2026-12-27 (data `2026.12.27.2`) — pre-release audit fixes, not yet uploaded to Even Hub

Fixes from the 2026-12-27 pre-release audit (0–2 stages). Public repository and Pages are live; Even Hub upload is still pending.

### Data (`2026.12.27.2`; `data-2026.12.27.1` is kept immutable)

- **9 source records excluded for impossible coordinates** (source CSV typos, not a parser bug): `pub:seoul-metro:15` 청량리역,
  `pub:seoul-metro:38` 역삼역, `pub:jeju:PT0056` 제주 문화예술진흥원, plus 6 more found by the new gate
  (`pub:seoul-metro:143`, `pub:jeju:PT0073`, `pub:jeju:PT0218`, `pub:jeju:PT0286`, `pub:busan-dongnae:40`, `pub:busan-dongnae:84`).
  Not patched by guesswork. `kr` bbox is clean again (`33.11–38.59°N, 124.74–130.91°E`; before it reached 66.5°N).
- **New pipeline coordinate gate** (`src/toiletnav/coord_gate.py`): per-source-prefix coordinate box + `Asia/Seoul` timezone check,
  timezone-missing counter, region-bbox area cap (120 deg²; 38 legitimately large / overseas-territory regions allow-listed).
  Wired into `merge.py` (quarantine + `reports/coord_gate_<layer>.json`) and `scripts/verify_layer_separation.py`.
- **Seoul KOGL metadata confirmed** from the original pages (2026-12-27): theme 100106 year 2014 (registered 2014-07-09,
  department 시민건강국 보건의료정책과), OA-22586 year 2025 (공개일자 2025-04-03, 제공부서 시민건강국 감염병관리과).
  `attribution.seoul_kogl` + `seoul_kogl_sources` in `public-seoul/manifest.json`; all placeholders removed.
- Counts: **odbl 533,304 facilities · 446 packs · 212 regions · 13.38 MB gzip**; **public-seoul 4,579 · 5 packs · 0.16 MB**;
  roads/kr unchanged (283,713 ways · 87 bundles · 3.36 MB). Korea display set **11,095** (6,574 + 4,579 − 58).

### Docs & site (0-stage public corrections)

- **Privacy policy rewritten to match the code** (`site/privacy.html`, `PRIVACY.md`): removed `localStorage`, manual region
  picker and “draft”; states that exact coordinates stay on the device while the data host receives IP + region pack path;
  lists only the two origins actually used (GitHub Pages, jsDelivr); notes the G2 build does not call a map tile provider;
  children section; effective date.
- **Measured numbers everywhere:** opening hours 4.63% worldwide (ODbL) · 20.0% Korean ODbL · 94.0% Seoul · 50.2% Korea
  display set; nameless 93.6%; removed the phone-map / “start screen attribution” claims, placeholder text, stale CHANGELOG
  and DEPLOYMENT lines.
- `LICENSE` is now plain MIT text (GitHub can detect it); the data-license note lives in `LICENSE-DATA.md` and README.
- Added `.github/ISSUE_TEMPLATE/data-correction.yml` (matches what `SECURITY.md` promises).
- `site/attribution.html`, `ATTRIBUTION.md` and layer files describe where attribution really appears (glasses detail credit lines).

### App (G2 build v0.2.0)

- **G2 / web entry split:** the G2 package (`npm run build`) no longer bundles MapLibre (~1.04 MB) and its manifest no longer
  requests `tiles.openfreemap.org`. The web companion (`npm run build:web`) keeps the phone map for a later phase.
- **Bridge init retry:** no 1.2 s one-shot timeout — the G2 entry waits for the Even Hub bridge with retries and shows a
  retryable error screen instead of booting the companion or leaving the glasses blank.
- **Double-tap exits everywhere:** list, detail, move, loading and error screens call `shutDownPageContainer(1)` on double-tap.
- **Selected toilet pinned by facility id** (not list index) while walking — detail/move no longer switch to another toilet.
- **Credit on the glasses:** detail screen shows `© OpenStreetMap contributors (ODbL)` and, for Seoul-layer facilities,
  `서울: 공공누리 제1유형` (wrapped to the 13-CJK / 26-latin units line budget, 999 UTF-8 bytes).
- **Honest wording:** wheelchair `limited` → “limited use”; fee unknown → “Fee unknown”; `access=customers` → customer-only
  and `private`/`no` excluded; hours shown as “hours-based open/closed”; no auto long-distance fallback within 1.5 km
  (“No toilets nearby”, expand only on user action); GPS accuracy considered in distance/arrival hint; direction arrow basis
  (heading vs north-up) stated on screen with heading freshness check; heading-less devices show absolute bearing labelled as such.
- **Korea-first beta:** no default Busan Station — when location is unavailable the app shows “Location unavailable”;
  outside Korea (or not reliably Korean) it says the region is not supported yet. Global data is kept for later.
- **UI fixes:** detail status text wraps instead of being cut at 26 units; hints are rendered (`hintDetail`, `hintMove`);
  move screen single-tap goes back as the hint says.
- **Network & cache:** per-host timeout 4 s, total 15 s; cache-first for hashed packs and tagged manifests; identical requests
  coalesced; AbortController + request generation so late responses cannot overwrite a newer view; pack SHA-256 checked against
  the manifest when the file name carries the hash; gzip fallback (pure-JS inflate) when `DecompressionStream` is missing;
  the glasses plugin reloads packs when the location leaves the loaded area.
- `app.json`: version 0.2.0, `min_app_version` lowered to the SDK 0.0.16 floor **2.2.10**, `supported_languages` reduced to
  the three complete languages (`en`, `ko`, `ja`), network whitelist reduced to GitHub Pages + jsDelivr, English store
  description added; app name (9 chars, no “Even”) unchanged.
- Tests: companion tests, buildSpec contract tests (UTF-8 bytes, list ≤ 20 items, 288×144 image), plugin tests for exit / id
  pinning / wording, coordinate gate, cache/network; secret audit 0 hits.

## [0.1.0] — 2026-12-27 (pre-release)

First public staging tree: split data layers (ODbL / Seoul KOGL), Korean road packs, Even Hub app (glasses plugin + phone
companion with MapLibre GL JS + OpenFreeMap), Pages site, CI. Data tag `data-2026.12.27.1` (odbl 533,313 · public-seoul
4,579 · roads/kr 283,713 ways). Known audit findings fixed in 0.2.0 above.
