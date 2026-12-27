# Changelog

## [0.1.0] — 2026-12-27 (pre-release)

First public staging tree. Not yet deployed; all URLs use placeholders until the public owner is chosen
(`scripts/configure_owner.py`).

### App (Even Hub)

- Even Hub app for Even Realities G2: glasses plugin (list → detail → navigate sketch → arrived; root double-tap exits
  via `shutDownPageContainer(1)`) and phone companion (MapLibre GL JS + OpenFreeMap with road-sketch and point-sketch fallbacks).
- Location from the Even Hub bridge (`getAppLocation` / `startAppLocationUpdates`) or `navigator.geolocation`, kept in memory only.
- Split-layer data loader: `odbl` default, `public-seoul` loaded only in Korea and grouped in memory (never redistributed).
- Korean main-road sketch packs (0.05° tiles in 0.5° bundles, 1e-5° delta encoding, DP 20 m).
- 8 declared languages (`en, de, fr, es, it, zh, ja, ko`); `en`, `ko`, `ja` complete.
- IndexedDB per-layer cache with a 20 MB LRU cap.
- `vitest`: 11 files, 86 tests (including integration tests against `site/`).

### Data

- **odbl/** layer (ODbL 1.0): 533,313 facilities, 446 packs, 13.4 MB gzip, 212 regions. OpenStreetMap `amenity=toilets`
  (216 countries queried) plus Korean public datasets with no usage restrictions.
- **public-seoul/** layer (KOGL Type 1, separate): 4,579 facilities, 5 packs, 0.16 MB gzip.
- **roads/kr/** (ODbL 1.0): 283,713 ways, 122,093 km, 5,144 tiles, 87 bundles, 3.36 MB gzip.
- Layer-separation cross-check: 0 cross-layer references, 0 shared facility ids, 0 pack integrity errors.

### Site & CI

- `site/`: static landing page, privacy policy (`privacy.html` — location memory-only, no server storage, all permissions and
  origins listed), attribution page (`attribution.html`), `.nojekyll`, and the three data layers.
- `.github/workflows/ci.yml`: Python unit tests, layer-separation check, public-repo audit, app type-check/tests/build.
- `.github/workflows/deploy-pages.yml`: deploys `site/` to GitHub Pages via Actions.

### Tooling

- `scripts/configure_owner.py`: one-pass substitution of `Cheumbu`, `toilet-nav`, `data-2026.12.27.1` and the Even Hub package id, with `--dry-run` and `--check`.
- `scripts/build_ehpk.sh`: local `.ehpk` packaging with the Even Hub CLI (`--sdk-ver 0.0.16`).
- `scripts/audit_public_repo.py`: scans tracked text files and published packs for secrets, personal data and banned paths.
