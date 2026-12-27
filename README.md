# Toilet Nav — nearest public toilets on Even Realities G2

[한국어 README](README.ko.md) · Source: `https://github.com/Cheumbu/toilet-nav` · Site: `https://cheumbu.github.io/toilet-nav/`

> **Unofficial community project.** Not affiliated with or endorsed by Even Realities, OpenStreetMap, Seoul Metropolitan Government,
> HeiGIT / openrouteservice, SK open API or any data provider. **Korea-first beta build (v0.4.2, data `2026.12.27.2`) — public repository and Pages, plus private
> (not public) Even Hub builds v0.2.0 / v0.2.1 / v0.3.0 / v0.4.0 / v0.4.1 / v0.4.2 for testing on the author's own glasses.**

**Toilet Nav** is a free, open-source companion app for Even Realities G2 smart glasses.
The phone does the computing (through the Even Hub bridge); the glasses show a short list, distance and direction, and a tiny road sketch.
No account, no ads, and **in the default mode (no API key) your exact location is never sent to or stored on a server**.
The optional **walking-directions mode is BYOK** (bring your own key): if you save your own ORS/HeiGIT or TMAP key, start and end coordinates go
**directly from your phone to that provider only when you start a route** — no developer server, no bundled key, no shared free routing server.

## What it does (v0.4.2 G2 build · B UI/UX + BYOK walking directions · high-contrast dark phone screen · key-saved badges)

1. **Nearest public toilets first** — sorted from the phone's location in Korea. Opening status is *hours-based*:
   derived from each facility's published schedule in its own timezone — *Hours-based open* / *Hours-based closed* /
   *Hours unknown* — and never presented as a live check.
2. **Glasses UI (v0.3.0 B plan)** — 5 list rows (header `Nearby toilets`, divider, bordered list, brightness hierarchy);
   detail screen as a bordered card (name · arrow/distance/cardinal/status) + ≤ 3 body lines + divider + credit + hint =
   **at most 8 text lines, no scrolling**; the move screen has a **large 16-direction pixel arrow dial with the distance
   number**, a **heading-up rotated road sketch** (north-up with absolute 8-point bearing when the heading is missing or
   older than 30 s), a relative 8-sector word in line 1 (`Left ahead` …) · state in line 2 · basis label in line 3,
   ◎ self / ◆ facility markers joined by a 2 px dotted line, a progress bar (`To go ██▁▁`), and the
   “Sketch · not directions” notice. *Almost there · look around* inside 20–30 m, *Arrived · look around* within 20 m
   (GPS accuracy aware; never claims you are at the entrance).
   **Double-tap exits from every screen** (`shutDownPageContainer(1)`); single tap opens detail, starts moving, or goes back.
3. **Honest labels** — wheelchair `limited` is shown as “limited use”, not “accessible”; fee unknown is “Fee unknown”;
   `access=customers` is shown as customer-only, `private`/`no` are excluded from search; when no toilet is within
   1.5 km the app says “No toilets nearby” (no automatic long-distance suggestion — expand only on user action).
4. **Korea-first beta** — the search only activates when the location is reliably in Korea. Outside Korea, or when the
   location cannot be confirmed, the app says the region is not supported yet and does not fall back to a default city.
5. **3 languages** — English, Korean and Japanese (glasses UI, store description). The phone language selects the language.
6. **Web companion (source only, not in the G2 package)** — a separate Vite build (`npm run build:web`) keeps the
   MapLibre GL JS + OpenFreeMap phone map for a later phase; it is not shipped in the v0.2.1 `.ehpk`.
7. **Optional walking directions — BYOK (v0.4.0)** — the default guide (no key) is the same v0.3.0 straight-direction screen and makes
   **0 route API calls**. If you open the phone routing settings and save **your own** key for **ORS / HeiGIT** (worldwide · no card ·
   2,000/day · `api.heigit.org`) or **TMAP** (Korea only · no card · 1,000/day · `apis.openapi.sk.com`), then **long-press on the glasses
   move screen** to request a real walking route (explicit action only). The glasses switch to **`길 따라` / `Follow route`** mode:
   next-turn arrow dial + distance to the turn, `50m 후 우회전` instruction, heading-up route sketch (ahead route 14 · 3 px, passed
   route 6 · 2 px on the same 288×144 buffer), remaining walking distance + ETA + source (`ORS · OSM 도보경로` / `TMAP 보행자`).
   Arrival is judged by **remaining route distance** (20 m / 30 m, never claims the entrance). Failure falls back immediately to the
   direct screen with a short reason (`연결 실패·직선`, `키 확인 필요`, …) and `직선 방향으로 전환`. Policy: one call per request,
   duplicate blocked, session cache ≤ 5 min, 30 s minimum interval, 3 manual reroutes per trip, app daily cap 50, 6 s timeout,
   no automatic retry, no automatic provider switch, 1 s location updates used for local tracking only. The key stays on the device
   (Even Hub host local storage), is shown masked (`ey...****`), redacted in all error/diagnostic text (`REDACTED`) and can be deleted
   instantly with **Delete key**. The phone settings screen has 3 steps — choose service, paste key + one-time coordinate-consent,
   Test key / Save / Delete key with `N / 50` daily usage; nothing is sent without the key and consent, and no popup is forced on
   users without a key.
8. **Phone diagnostic page (v0.2.1)** — the glasses are drawn through the bridge, so the phone WebView shows a status page
   instead of a blank screen: bridge, glasses startup page, location, data, current glasses screen, events, and any error
   message verbatim. **Move screen follow (v0.3.0):** redraws every ~8 m walked (accumulated from the last rendered position)
   or when the smoothed heading turns ≥ 15°; only changed text uses `textContainerUpgrade`, a changed arrow step queues the dial
   image, an 8 m move / 15° rotation queues the sketch image (one image in flight, one latest pending per container, 1 s
   minimum interval). Heading uses a circular EMA (α 0.3), a 5° arrow hysteresis, a 15° minimum sketch rotation and a
   2-fix recovery rule. Rollback flags (`largeArrow` · `headingUp` · `measuredTextLayout`, default true) restore the v0.2.1
   screens.

## Architecture

```
                    ┌──────────────────────────── phone (Even Hub WebView, G2 build) ───────────────────────────┐
                    │  src/companion/location.ts   getAppLocation / startAppLocationUpdates (memory only)        │
                    │  src/data/loader.ts ── manifest ─▶ region index ─▶ nearby packs (bbox) ─▶ gzip JSON packs   │
                    │         │  sources: GitHub Pages → jsDelivr fallback · cache: IndexedDB 20 MB LRU          │
                    │         │  3–5 s host timeout / 15 s total · cache-first for hashed & tagged files          │
                    │         ├─ odbl/          533,304 facilities · 446 packs · ODbL 1.0          (212 regions)  │
                    │         ├─ public-seoul/    4,579 facilities ·   5 packs · KOGL Type 1      (Korea only)   │
                    │         └─ roads/kr/      283,713 ways · 87 bundles (3.36 MB gz) · ODbL 1.0 (lazy per tile)│
                    │  core/: pack.ts → geo.ts → opening-hours.ts → dedupe.ts (in-memory display grouping)        │
                    │  glasses/view.ts (text) · glasses/sketch.ts (288×144 4-bit image, 2 px/byte)               │
                    └─────────┼──────────────────────────────────────┼────────────────────────────────────────────┘
                              │ Even Hub bridge (text containers)    │ updateImageRawData (4-bit sketch)
                              ▼                                      ▼
                    ┌────────────────────── Even Realities G2 glasses (576×288) ──────────────────────┐
                    │  List:  120m · Hours-based open · Free  /  400m · Hours unknown                 │
                    │  Detail → Move: ↗ 120m + road sketch  →  Arrived · look around      (double-tap = exit) │
                    └────────────────────────────────────────────────────────────────────────────────┘
```

**Phone computes, glasses display.** The G2 has no GNSS: location and heading come from the phone WebView; the glasses only draw
the list, detail and sketch. The G2 build does not include MapLibre or request `tiles.openfreemap.org`.

### Data in this repository (`site/`, data version `2026.12.27.2`)

| Layer (`site/...`) | Contents | Size | License |
|---|---|---:|---|
| `odbl/` (default) | OpenStreetMap `amenity=toilets` (216 country areas queried → 212 region codes) + Korean public datasets with no usage restrictions (MOIS, Seoul Metro, Jeju City, Busan Dongnae-gu, Busan Galmaetgil). **533,304 facilities**, 446 packs | 13.38 MB gzip | **ODbL 1.0** (© OpenStreetMap contributors) — Share-Alike |
| `public-seoul/` (separate) | Smart Seoul Map theme 100106 + Seoul OA-22586 (+ MOIS attribute enrichment). **4,579 facilities**, 5 packs. Never merged into the ODbL database. | 0.16 MB gzip | **KOGL Type 1 (Attribution)** — 2014년 (theme 100106) / 2025년 (OA-22586) notices in `ATTRIBUTION.md` |
| `roads/kr/` | OSM motorway–tertiary roads in Korea: **283,713 ways, 122,093 km**, Douglas-Peucker 20 m, 5,144 tiles of 0.05° in **87 bundles** | 3.36 MB gzip | **ODbL 1.0** |

- **Korea display set: 11,095 places** = 6,574 Korean ODbL + 4,579 Seoul − 58 grouped in memory on display.
- Pack columns (13): `id, lat, lon, name, access, opening_hours, timezone, fee, wheelchair, changing_table, source_refs,
  source_updated_at, location_confidence`.
- Each layer has its own manifest, content-hashed pack filenames (`<packid>.<sha256[:12]>.json.gz`) and version snapshots.
- **Data-version rule:** a published tag (`data-2026.12.27.1`) is immutable; corrections are published as a new tag
  (`data-2026.12.27.2`) and the app's `DATA_TAG` moves to it.
- The layer split and coordinate gate are enforced by `scripts/verify_layer_separation.py` in CI: zero Seoul KOGL references in
  `odbl/`, zero OSM references in `public-seoul/`, zero shared ids, full pack SHA-256 / JSON / coordinate integrity, per-prefix
  coordinate + timezone gate (Korean public sources must sit inside their box with `Asia/Seoul`) and a region-bbox area cap.

### Data corrections in `2026.12.27.2`

- **9 records excluded** because the source CSV itself had impossible coordinates (not a parsing error):
  `pub:seoul-metro:15` 청량리역, `pub:seoul-metro:38` 역삼역, `pub:jeju:PT0056` 제주 문화예술진흥원 (the 3 found in the
  pre-release audit) plus 6 more found by the new gate: `pub:seoul-metro:143` 송정역, `pub:jeju:PT0073`, `pub:jeju:PT0218`,
  `pub:jeju:PT0286`, `pub:busan-dongnae:40`, `pub:busan-dongnae:84`. They were **not** patched by guesswork — no official
  coordinate was found for them, so they are left out. Report: `reports/coord_gate_odbl.json` in the build output.
- Consequence: the `kr` region bbox is clean again (`33.11–38.59°N, 124.74–130.91°E`); it no longer extends to 66.5°N, so
  Chinese cities such as Harbin/Changchun are no longer classified as `kr`.
- New pipeline gates (`src/toiletnav/coord_gate.py`): per-source-prefix coordinate box + timezone check, timezone presence
  count, and a region-bbox area cap (120 deg², 38 legitimately large/overseas-territory regions allow-listed).

## Free, zero-cost structure

| Piece | How it stays at $0 |
|---|---|
| Toilet + road packs | Static files on **GitHub Pages** (`site/`, ~18 MB of a 1 GB site allowance); **jsDelivr** mirrors the same bytes as a fallback. No server, no database, no Cron. |
| CI / deploy | **GitHub Actions** (tests + Pages artifact upload). |
| Data updates | Python pipeline in `src/toiletnav/` rebuilds packs from official sources (Overpass API, data.go.kr, Seoul open data). |
| Client | No accounts, no analytics, no developer server. Default mode contacts only GitHub Pages and jsDelivr (0 route API calls). Optional BYOK walking directions use your own free provider key (ORS/HeiGIT or TMAP) sent directly from your phone. |

## Honest limitations

- **Opening hours coverage (measured on this data):** 4.63% of the ODbL layer worldwide, 20.0% of the Korean ODbL layer,
  94.0% of the Seoul layer, **50.2% of the Korea display set** (5,572 / 11,095). Everything else shows “Hours unknown”.
  Status is hours-based; there is no real-time occupancy or fault data.
- **93.6% of facilities have no name** (503,520 / 537,883; Korea display set 43.9%), so list rows rely on distance, direction and tags.
- The default glasses sketch is **not turn-by-turn navigation**; distances are straight-line; road sketches exist for Korea only.
  Optional BYOK walking routes come from your chosen provider (ORS/HeiGIT or TMAP) under its terms and are shown in the session only
  (never merged into the data packs); a route does not guarantee a specific entrance or a safe crossing.
- **BYOK is not "unconditional free"** — it uses quota of your own provider account (ORS daily reset is a rolling 24 h from the first
  request; TMAP shares the 1,000/day quota with other route products of the key). The app's own cap of 50 calls/day is separate.
- **Not yet verified with a real provider key on a device:** real ORS/TMAP WebView calls, lock-screen route requests, on-glasses
  `길 따라` rendering, fallback paths and key deletion.
- Some datasets are stale or incomplete; providers disclaim accuracy and continuity.
- **Korea-first beta:** outside Korea the app says the region is not supported yet (global search index is a later phase).
- **Not yet verified on hardware:** Even Hub WebView location bridge, 4-bit sketch upload, G2 glyph wrapping, lock-screen
  behaviour and `.ehpk` install. The `.ehpk` has not been uploaded to Even Hub.

## Repository layout

```
toilet-nav/
├── README.md · README.ko.md · LICENSE (MIT, code only) · LICENSE-DATA.md · ATTRIBUTION.md
├── PRIVACY.md · SECURITY.md · CONTRIBUTING.md · CHANGELOG.md
├── app/                     Even Hub app (G2 glasses plugin + source-only web companion), Vite + TypeScript
│   ├── app.json             manifest: name ≤ 20 chars, en/ko/ja, network/location permissions (2 origins)
│   ├── src/                 glasses/, companion/, core/, data/, i18n/
│   ├── tests/               vitest (glasses plugin, loader, coordinate gate, buildSpec contract, companion …)
│   └── dist/                G2 build (`npm run build`) — no MapLibre chunk
├── src/toiletnav/           data pipeline (Python): fetch → normalize → merge → packs → verify, coord_gate, roads, layers
├── tests/                   Python unit tests (opening_hours, geo/merge, coord gate, layer separation, roads)
├── scripts/
│   ├── verify_layer_separation.py   cross-layer + coordinate-gate audit of site/ (CI)
│   ├── audit_public_repo.py         secret / personal-data / banned-path audit (CI)
│   ├── configure_owner.py           one-pass substitution of Cheumbu / toilet-nav / data tag / package id
│   ├── build_ehpk.sh                local .ehpk packaging via Even Hub CLI
│   └── gen_region_bboxes.py         regenerates app/src/data/region-bboxes.ts from site/odbl
├── pipeline/adapters/template/      specification + template for new country data adapters
├── site/                    published static site (GitHub Pages): odbl/, public-seoul/, roads/kr/,
│                            index.html, privacy.html, attribution.html, .nojekyll
├── docs/                    ARCHITECTURE · PIPELINE · DATA_SOURCES · LAYER_SEPARATION · DEPLOYMENT ·
│                            EVEN_HUB_SUBMISSION_CHECKLIST · LAUNCH_POSTS
└── .github/                 workflows/ (ci.yml, deploy-pages.yml) · ISSUE_TEMPLATE/ (data correction)
```

## Build & test

```bash
# Python: pipeline unit tests, layer-separation + coordinate gate, public-repo audit
python3 -m unittest discover -s tests -v
python3 scripts/verify_layer_separation.py --dist site
python3 scripts/audit_public_repo.py

# App: type-check, tests, G2 build (no MapLibre), optional web companion build
cd app
npm ci
npm run typecheck
npm test
npm run build          # → app/dist/  (G2 package: glasses entry, no MapLibre chunk)
npm run build:web      # → app/dist-web/ (source-only web companion with the phone map)
cd ..

# Local Even Hub package (optional; needs the Even Hub CLI — see docs/DEPLOYMENT.md)
bash scripts/build_ehpk.sh
```

Rebuilding data from the official sources is documented in [`docs/PIPELINE.md`](docs/PIPELINE.md); sources and terms are in
[`docs/DATA_SOURCES.md`](docs/DATA_SOURCES.md).

## Licenses

- **Code** (pipeline, app, scripts): MIT — see [`LICENSE`](LICENSE) (pure MIT text; data is not covered by it).
- **Data**: licensed separately — see [`LICENSE-DATA.md`](LICENSE-DATA.md) and [`ATTRIBUTION.md`](ATTRIBUTION.md).
  - `odbl/` and `roads/kr/`: **ODbL 1.0**, © OpenStreetMap contributors. The adapted database is offered under ODbL 1.0 (Share-Alike).
  - `public-seoul/`: **KOGL Type 1 (Attribution)**, kept separate and never merged into the ODbL database.

## Privacy

See [`PRIVACY.md`](PRIVACY.md) and the hosted [`privacy.html`](site/privacy.html).
Short version: **exact location stays in phone memory; no account; no tracking;** requests go only to the static data host
(`https://cheumbu.github.io`, fallback `https://cdn.jsdelivr.net`). The data host receives your IP address and the requested
region pack path (a region code such as `kr`, not your exact position). The v0.2.1 G2 build does not call any map tile provider.

## Contributing

Issues and pull requests are welcome — especially new public-data adapters with a verified license
(`pipeline/adapters/template/`) and data corrections via the “Data correction” issue template.
Please read [`CONTRIBUTING.md`](CONTRIBUTING.md) and [`LICENSE-DATA.md`](LICENSE-DATA.md) first.
