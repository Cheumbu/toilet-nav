# Adapter template — add a public toilet data source

Copy this directory to `pipeline/adapters/{country_code}/{source_id}/` and implement:

```
source.yaml          metadata + license verdict (null = unverified, never auto-true)
adapter.py           download → parse → normalized schema (13 fields; drop contact fields)
README.md            what the source is, update cadence, caveats
LICENSE-NOTICE.md    required notice/attribution text for this source
fixtures/sample.json small synthetic or clearly redistributable rows (no personal data)
test_adapter.py      normal / missing / malformed / idempotent tests
```

## Normalized schema (13 pack columns)

`id, lat, lon, name, access, opening_hours, timezone, fee, wheelchair, changing_table,
source_refs, source_updated_at, location_confidence`

- `id`: `pub:<source_id>:<original_id>` (OSM is `osm:n…`/`osm:w…`/`osm:r…`).
- `access`: `public | customers | private | no | null`.
- `opening_hours`: OSM `opening_hours` syntax or `null` when unknown/unparseable (never guess).
- `timezone`: IANA zone derived from the facility coordinates (not the server timezone).
- `fee`: `yes | no | null`; `wheelchair`/`changing_table`: `yes | no | limited | null`.
- `source_refs`: list of contributing source IDs (must include this source).
- Do **not** emit: phone numbers, manager/contact names, emails, `user`/`uid`/`changeset`.

## Merge policy

| `redistribution_allowed` | `odbl_compatible` | Result |
|---|---|---|
| `true` | `true` | May be merged into the ODbL layer (`merge_policy: merge`) |
| `true` | `false` / `"unknown"` / `null` | Separate layer only (`merge_policy: separate`), own manifest/license |
| `false` / `null` | any | Excluded until verified |

Example: Seoul Smart Seoul Map (theme 100106) and Seoul OA-22586 are **KOGL Type 1 (Attribution)** —
`merge_policy: separate`, layer `public-seoul`. They are not merged into the ODbL database.

## PR checklist (9 items)

1. Official dataset name, provider, landing URL in `source.yaml`.
2. License terms quoted; redistribution allowed and ODbL compatibility judged; null stays unmerged.
3. Coordinates validated (WGS84; range; not 0,0); coordinate system documented.
4. OSM duplicate handling described (no merge without name/address evidence; ≤30 m + name match ≠ conflict).
5. Opening hours normalized or `null`; facility timezone from coordinates; holiday/irregular rules → `null`.
6. Accessibility/amenity fields as machine-readable codes.
7. Tests: normal rows, missing columns/rows, malformed coordinates, repeated runs (idempotent), failure recovery.
8. Personal/contact fields removed; fixture contains no personal data.
9. `update_interval_days` and retry/resume behavior documented; interrupted runs don't corrupt existing output.

## Run tests

```bash
python3 -m unittest tests.unit.test_<source_id>_adapter
```

## Attribution

Fill `LICENSE-NOTICE.md` using the template and add the same text to `ATTRIBUTION.md` for the
layer this adapter feeds (ODbL layer or a separate layer).
