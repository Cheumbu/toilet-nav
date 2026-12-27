# Layer separation — ODbL layer vs Seoul KOGL Type 1 layer

Seoul municipal toilet datasets (Smart Seoul Map theme 100106, OA-22586) are released under **KOGL Type 1 (Attribution)**.
OpenStreetMap is **ODbL 1.0** (Share-Alike). Their compatibility is unclear, so the two are never mixed: they are built,
stored, published, cached and loaded as separate databases. The app only groups the same toilet **in memory** when it
displays the list.

## 1. The two layers

| | ODbL layer (`odbl/`) | Seoul layer (`public-seoul/`) |
|---|---|---|
| License | ODbL 1.0 + Korean public data with no usage restrictions | **KOGL Type 1 (Attribution)** + MOIS enrichment (no restrictions) |
| Sources | OSM worldwide + MOIS enrichment + Seoul Metro + Jeju City + Busan Dongnae-gu + Busan Galmaetgil | Smart Seoul Map (theme 100106) + Seoul OA-22586 (+ MOIS enrichment) |
| Scope | 212 regions · 533,304 facilities (overseas 526,730 + Korea 6,574) | Seoul only · 4,579 facilities |
| Manifest | `dataset=toilet-nav`, `layer=odbl`, `license=ODbL-1.0` | `dataset=toilet-nav-seoul`, `layer=public-seoul`, `license=KOGL-1.0-Attribution` |
| Files | `site/odbl/**` | `site/public-seoul/**` |
| Load | Always (default layer) | Korea only; optional — if missing or failing the app still works |

Target directory layout:

```
site/
├── odbl/                       manifest.json(.gz), regions/<cc>/index.json, regions/<cc>/packs/*.json.gz,
│                               versions/<version>/…, state/region_versions.json, ATTRIBUTION.md, LICENSE-DATA.md
├── public-seoul/               manifest.json(.gz), regions/kr/index.json, regions/kr/packs/*.json.gz,
│                               versions/<version>/…, state/region_versions.json, ATTRIBUTION.md, LICENSE-NOTICE.md
├── roads/kr/                   manifest.json(.gz), bundles/*.json.gz, ATTRIBUTION.md, LICENSE-DATA.md   (ODbL, OSM roads)
├── index.html · privacy.html · attribution.html · .nojekyll
```

## 2. Rules

1. A Seoul KOGL record is **never** put into an ODbL cluster. The merge runs once per layer
   (`merge.py --layer odbl`, `merge.py --layer public-seoul`).
2. Packs, indexes, manifests, versions and `data_version`s are fully separate. No file is shared.
3. MOIS attribute enrichment (no usage restrictions) is applied to both layers independently (plan B):
   same matching rules, separate input copies. `odbl` matched 767 records; `public-seoul` matched 3,198.
4. At runtime the app downloads each layer separately (separate IndexedDB cache entries) and groups items that look
   like the same toilet (≤ 30 m, matching normalised name, no conflicting level/entrance) **for display only**; the
   grouped result is never written to a file or redistributed. Seoul entries show a `서울시 상세` badge.
5. The mixed pre-split build (4,577 Seoul records inside Korean ODbL packs) is **not** published and not part of this
   repository. Only the split build under `site/` is.

## 3. Enforced checks (`scripts/verify_layer_separation.py`)

Run in CI against `site/`:

| Check | Result on `2026.12.27.3` (packs unchanged from `2026.12.27.2`) |
|---|---|
| `odbl/**` after gunzip: occurrences of `pub:seoul-ssm:` / `pub:seoul-oa22586:` | **0** (1,093 files, 451 gzip) |
| `public-seoul/**` after gunzip: `osm:` references | **0** (15 files, 6 gzip) |
| Facility ids present in both layers | **0** (533,304 ∩ 4,579) |
| Pack SHA-256, size, JSON, pack id/version, 13-column rows, valid coordinates, unique ids | **0 errors** (446 + 5 packs) |
| Coordinate / timezone gate (Korean public source prefixes inside their box, `Asia/Seoul`) | **0 violated records**, 0 bbox-cap issues |
| Manifest `layer` / `dataset` / `license` fields and attribution keys | match expected |
| Manifest `.gz` equals the plain manifest; no forbidden tokens in it | yes |
| Nearest-facility parity vs brute force (Busan, Seoul, Tokyo, Paris, New York, Sydney) * | all match |
| 0.01° grid boundary walk (151 points + grid lines + corners) * | 0 mismatches |
| `verify.py --layer odbl` / `--layer public-seoul` | 0 failures |

\* These two checks need the local working layer `data/layers/<layer>/facilities.jsonl.gz`, which is not committed;
CI skips them when it is absent and runs every other check.

## 4. Runtime grouping (in memory only)

`app/src/core/dedupe.ts` pairs an `odbl` item with a `public-seoul` item when:

- distance ≤ 30 m after comparing both coordinates, and
- `name_key` is equal after normalisation, and
- `level` / `entrance` is not known to differ.

The Seoul record becomes the primary row with badge `서울시 상세`; the ODbL id is recorded as “also in”. No grouped
data is persisted; cache entries remain per layer. The TypeScript side mirrors the checks in
`app/tests/local-dist-integration.test.ts` (odbl loads without Seoul refs in Busan; both layers load and group in Seoul).

## 5. Why not merge into one file?

Publishing ODbL data and KOGL Type 1 data inside one derived database would put KOGL records under ODbL Share-Alike (or
ODbL data under KOGL terms) without a clear legal basis. Keeping two files and two manifests avoids any doubt, and the
app gives users the same result on screen.
