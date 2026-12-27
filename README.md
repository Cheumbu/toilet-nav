# Toilet Nav — nearest public toilets on Even Realities G2

[한국어 README](README.ko.md) · Source: `https://github.com/Cheumbu/toilet-nav` · Site: `https://cheumbu.github.io/toilet-nav/`

> **Unofficial community project.** Not affiliated with or endorsed by Even Realities, OpenStreetMap, Seoul Metropolitan Government,
> or any data provider. Not yet published — this tree is the pre-release staging repository (v0.1.0).

**Toilet Nav** is a free, open-source companion app for Even Realities G2 smart glasses.
The phone does the computing; the glasses show a short list, distance and direction, and a tiny road sketch.
No account, no ads, and **your location is never sent to or stored on a server**.

## What it does

1. **Nearest public toilets first** — sorted from the phone's location, with opening status computed from each facility's own
   timezone: *Open* / *Closed* / *Hours unknown* (`opening_hours` evaluated at the facility, never guessed).
2. **Glasses-first UI** — 3-line list and detail: distance, free/paid, wheelchair, changing table, then a 288×144 road sketch
   (north-up with a heading arrow, labelled “Sketch · not navigation”) and an *Arrived · look around* state within 20–30 m
   (it never claims you are at the entrance).
3. **Phone map companion** — MapLibre GL JS + OpenFreeMap vector map (free, no API key) with a fallback chain
   OpenFreeMap → self-generated road sketch → point sketch.
4. **8 declared languages** — `en, de, fr, es, it, zh, ja, ko`; `en`, `ko`, `ja` are complete, the other five fall back to English.
   Glasses text supports `en·ko·ja` (G2 fonts have no Arabic/Thai/Devanagari glyphs).

Offline after the first regional pack download. If the online map fails, the app falls back to self-generated sketches and the
facility list — **search always works**.

## Architecture

```
                    ┌──────────────────────────── phone (Even Hub WebView / companion) ────────────────────────────┐
                    │                                                                                                 │
  location ───────▶ │  src/companion/location.ts   getAppLocation / startAppLocationUpdates  (memory only, no storage)  │
  (GNSS+heading)    │         │                                                                                       │
                    │         ▼                                                                                       │
                    │  src/data/loader.ts ── manifest ─▶ region index ─▶ nearby packs (bbox) ─▶ gzip JSON packs          │
                    │         │  sources: GitHub Pages  →  jsDelivr fallback (plain GET)   cache: IndexedDB 20 MB LRU      │
                    │         │                                                                                       │
                    │         ├─ odbl/          533,313 facilities · 446 packs · ODbL 1.0            (all regions)     │
                    │         ├─ public-seoul/    4,579 facilities ·   5 packs · KOGL Type 1  (loaded only in Korea)     │
                    │         └─ roads/kr/      283,713 ways · 87 bundles (3.36 MB gz) · ODbL 1.0      (lazy, per tile)  │
                    │         ▼                                                                                       │
                    │  core/: pack.ts → geo.ts (Haversine, bearing, 8-way arrow) → opening-hours.ts → dedupe.ts       │
                    │         │  (in-memory display grouping of odbl + public-seoul, never written or redistributed)  │
                    │         ▼                                                                                       │
                    │  glasses/view.ts  (text)   glasses/sketch.ts  (288×144 4-bit image, 2 px/byte)                    │
                    └─────────┼──────────────────────────────────────┼──────────────────────────────────────────────┘
                              │ Even Hub bridge (text containers)    │ updateImageRawData (4-bit sketch)
                              ▼                                      ▼
                    ┌────────────────────── Even Realities G2 glasses (576×288) ──────────────────────┐
                    │  List:  120m · Open · Free  /  400m · Hours unknown  /  600m · Closed · opens 09:00  │
                    │  Detail → Navigate: ↗ 120m + road sketch  →  Arrived · look around                    │
                    │  root double-tap = shutDownPageContainer(1)                                            │
                    └────────────────────────────────────────────────────────────────────────────────────────┘
```

**Phone computes, glasses display.** The G2 has no GNSS: location and heading come from the phone WebView; the glasses only draw
the list, detail and sketch.

### Data in this repository

| Layer (`site/...`) | Contents | Size | License |
|---|---|---:|---|
| `odbl/` (default) | OpenStreetMap `amenity=toilets` (216 countries queried → 212 region codes) + Korean public datasets with no usage restrictions (MOIS, Seoul Metro, Jeju City, Busan Dongnae-gu, Busan Galmaetgil). **533,313 facilities**, 446 packs | 13.4 MB gzip | **ODbL 1.0** (© OpenStreetMap contributors) — Share-Alike |
| `public-seoul/` (separate) | Smart Seoul Map theme 100106 + Seoul OA-22586 (+ MOIS attribute enrichment). **4,579 facilities**, 5 packs. Never merged into the ODbL database. | 0.16 MB gzip | **KOGL Type 1 (Attribution)** |
| `roads/kr/` | OSM motorway–tertiary roads in Korea: **283,713 ways, 122,093 km**, Douglas-Peucker 20 m, 5,144 tiles of 0.05° in **87 bundles** | 3.36 MB gzip | **ODbL 1.0** |

- Each layer has its own manifest (`site/odbl/manifest.json`, `site/public-seoul/manifest.json`, `site/roads/kr/manifest.json`),
  content-hashed pack filenames (`<packid>.<sha256[:12]>.json.gz`) and version snapshots.
- Pack columns (13): `id, lat, lon, name, access, opening_hours, timezone, fee, wheelchair, changing_table, source_refs,
  source_updated_at, location_confidence`.
- The layer split is enforced by `scripts/verify_layer_separation.py` in CI: zero Seoul KOGL references in `odbl/`, zero OSM
  references in `public-seoul/`, zero facility ids in common, and full pack SHA-256 / JSON / coordinate integrity checks.

## Free, zero-cost structure

| Piece | How it stays at $0 |
|---|---|
| Toilet + road packs | Static files on **GitHub Pages** (this repository's `site/`, ~17.4 MB of a 1 GB site allowance); **jsDelivr** mirrors the same bytes as a fallback. No server, no database, no Cron. |
| CI / deploy | **GitHub Actions** (tests + Pages artifact upload). No build server to pay for. |
| Phone map | **OpenFreeMap** (`https://tiles.openfreemap.org`) — free, keyless, single origin. MapLibre GL JS is BSD-3-Clause. |
| Data updates | The Python pipeline in `src/toiletnav/` rebuilds packs from official sources (Overpass API, data.go.kr, Seoul open data). |
| Client | No accounts, no analytics, no paid map APIs (Google/Kakao/Naver are not used). |

## Honest limitations

- **Opening hours are known for only ~5.4% of facilities worldwide (7.6% in Korea).** Everything else shows “Hours unknown”.
  Status comes from published schedules — there is no real-time data.
- **No real-time occupancy or fault data exists** anywhere; the app never claims a toilet is “open right now”.
- The glasses sketch is **not turn-by-turn navigation**; distances are straight-line. Road sketches exist for Korea only;
  elsewhere the app uses a point sketch.
- Some datasets are stale or incomplete; providers disclaim accuracy and continuity. Seoul KOGL notice year/author must be
  confirmed from the dataset pages before public release (`docs/DEPLOYMENT.md`).
- Not yet verified on hardware: Even Hub WebView location bridge, 4-bit sketch upload, OpenFreeMap CORS/WebGL on phones,
  G2 glyph wrapping, lock-screen behaviour and `.ehpk` install.

## Repository layout

```
toilet-nav/
├── README.md · README.ko.md · LICENSE · LICENSE-DATA.md · ATTRIBUTION.md
├── PRIVACY.md · SECURITY.md · CONTRIBUTING.md · CHANGELOG.md
├── app/                     Even Hub app (G2 glasses plugin + phone companion WebView), Vite + TypeScript
│   ├── app.json             manifest: name ≤ 20 chars, 8 languages, network/location permissions, origin whitelist
│   ├── src/                 glasses/, companion/, core/, data/, i18n/
│   └── tests/               vitest — 11 files, 86 tests (incl. integration against ../site)
├── src/toiletnav/           data pipeline (Python): fetch → normalize → merge → packs → verify, roads, layers
├── tests/                   Python unit tests (opening_hours, geo/merge, layer separation, roads)
├── scripts/
│   ├── verify_layer_separation.py   cross-layer audit of site/ (CI)
│   ├── audit_public_repo.py         secret / personal-data / banned-path audit (CI)
│   ├── configure_owner.py           one-pass substitution of Cheumbu toilet-nav data-2026.12.27.1 package id
│   ├── build_ehpk.sh                local .ehpk packaging via Even Hub CLI
│   └── gen_region_bboxes.py         regenerates app/src/data/region-bboxes.ts from site/odbl
├── pipeline/adapters/template/      specification + template for new country data adapters
├── site/                    published static site (GitHub Pages): odbl/, public-seoul/, roads/kr/,
│                            index.html, privacy.html, attribution.html, .nojekyll
├── docs/                    ARCHITECTURE · PIPELINE · DATA_SOURCES · LAYER_SEPARATION · DEPLOYMENT ·
│                            EVEN_HUB_SUBMISSION_CHECKLIST · LAUNCH_POSTS
└── .github/workflows/       ci.yml (tests + layer check + app build) · deploy-pages.yml (site/ → Pages)
```

## Build & test

```bash
# Python: pipeline unit tests, layer-separation check, public-repo audit
python3 -m unittest discover -s tests -v        # 43 tests
python3 scripts/verify_layer_separation.py --dist site
python3 scripts/audit_public_repo.py

# App: type-check, tests, production build
cd app
npm ci
npm run typecheck
npm test                                        # vitest: 11 files, 86 tests
npm run build                                   # → app/dist/

# Local Even Hub package (optional; needs the Even Hub CLI — see docs/DEPLOYMENT.md)
bash scripts/build_ehpk.sh
```

Rebuilding data from the official sources is documented in [`docs/PIPELINE.md`](docs/PIPELINE.md); sources and terms are in
[`docs/DATA_SOURCES.md`](docs/DATA_SOURCES.md).

## Before going public

The public owner is not decided yet, so every URL uses placeholders. One command substitutes them:

```bash
python3 scripts/configure_owner.py --owner <github-owner> --repo toilet-nav \
    --package-id <com.your.bundle.id> --data-tag data-2026.12.27.1 --dry-run   # preview
python3 scripts/configure_owner.py --owner <github-owner> --repo toilet-nav \
    --package-id <com.your.bundle.id> --data-tag data-2026.12.27.1             # apply
```

See [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md) for repository creation, Pages setup and Even Hub upload steps.

## Licenses

- **Code** (pipeline, app, scripts): MIT — see [`LICENSE`](LICENSE).
- **Data**: licensed separately — see [`LICENSE-DATA.md`](LICENSE-DATA.md) and [`ATTRIBUTION.md`](ATTRIBUTION.md).
  - `odbl/` and `roads/kr/`: **ODbL 1.0**, © OpenStreetMap contributors. The adapted database is offered under ODbL 1.0 (Share-Alike).
  - `public-seoul/`: **KOGL Type 1 (Attribution)**, kept separate and never merged into the ODbL database.
- **OpenFreeMap** (phone map, not stored here) and **MapLibre GL JS** (BSD-3-Clause) credit is in `ATTRIBUTION.md`.

## Privacy

See [`PRIVACY.md`](PRIVACY.md) and the hosted [`privacy.html`](site/privacy.html).
Short version: **location stays on the device; no account; no tracking;** requests go only to the static data host(s)
(`https://cheumbu.github.io`, fallback `https://cdn.jsdelivr.net`) and `https://tiles.openfreemap.org`.

## Contributing

Issues and pull requests are welcome — especially new public-data adapters with a verified license
(`pipeline/adapters/template/`). Please read [`CONTRIBUTING.md`](CONTRIBUTING.md) and [`LICENSE-DATA.md`](LICENSE-DATA.md) first.
