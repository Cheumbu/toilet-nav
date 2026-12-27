# Contributing

Thank you for helping improve public toilet data and translations.

## Ground rules

- **Do not edit generated data by hand.** Packs are built by `pipeline/`; changes belong in
  adapters or merge rules.
- **No personal data in output.** Phone numbers, manager names, emails and other contact fields
  from source datasets must be dropped during normalization — packs carry only the 13 schema fields.
- **License first.** A new source is accepted only when its license is verified (institution,
  URL, terms, redistribution, ODbL compatibility). Unknown license = not merged
  (`redistribution_allowed: null`, `odbl_compatible: null` are **not** treated as true).
- KOGL Type 1 sources (e.g. Seoul Smart Seoul Map / OA-22586) stay in the separate
  `public-seoul` layer and must not be merged into the ODbL database.
- Keep the default ODbL layer free of Seoul KOGL Type 1 references; CI checks this.

## Adding a data source adapter

Copy `pipeline/adapters/template/` to `pipeline/adapters/{country_code}/{source_id}/`
(currently the template is a spec for new adapters; the built-in OSM and Korean dataset
adapters live in `src/toiletnav/`):

```
source.yaml          metadata + license verdict
adapter.py           download/parse → normalized schema
README.md            source description, update cadence, known caveats
LICENSE-NOTICE.md    attribution/unmodified notices required by the source
fixtures/sample.json small synthetic or redistributable sample rows
test_adapter.py      normal / missing / error / idempotent tests
```

PR checklist (all 9):

1. Official source name and URL recorded in `source.yaml`.
2. License terms read and quoted; redistribution allowed (`true`/`false`/`null`); `null` stays separate/excluded.
3. Coordinates validated (WGS84, range, not 0,0) and coordinate system documented.
4. Deduplication against OSM described (distance/name rules, no merge without evidence).
5. Opening hours normalized to the OSM `opening_hours` syntax, or `null` when unknown (never guessed);
   facility timezone derived from facility location.
6. Accessibility/amenity values are machine-readable codes (`yes`/`no`/`limited`/`null`), not free text.
7. Tests cover normal, missing/empty, malformed rows, and repeated idempotent runs.
8. Personal/contact fields removed; no phone numbers, manager names or emails in output.
9. Update cadence (`update_interval_days`) and retry/resume behavior documented; failures don't corrupt prior output.

## Local checks

```bash
# Python: pipeline unit tests + layer-separation check against site/
python3 -m unittest discover -s tests -v
python3 scripts/verify_layer_separation.py --dist site
python3 scripts/audit_public_repo.py

# App: type-check, tests (14 files, 122 tests), production build
cd app && npm ci && npm run typecheck && npm test && npm run build
```

Pipeline code lives in `src/toiletnav/`, CLI checks in `scripts/`, the Even Hub app
in `app/`, and the published static site (split data layers + policy pages) in `site/`.

## Translations

UI languages: `en`, `ko`, `ja` are complete first; `de`, `fr`, `es`, `it`, `zh` fall back to
`en` when strings are missing. Glasses fonts count CJK characters at about half the width of
Latin; keep rows within the text budget (999 UTF-8 bytes for detail strings). Do not add emoji.
