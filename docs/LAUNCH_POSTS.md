# Launch post drafts (English)

Short drafts for the first public announcement. **Do not post yet** — the public owner, Pages URL and the Even Hub beta
build must exist first. Replace `Cheumbu`, `toilet-nav`, `<beta-link>` and the date from this staging tree; after
`scripts/configure_owner.py` those placeholders become real URLs.

Verified numbers used below (data version `2026.12.27.1`):

| Fact | Value |
|---|---|
| OSM countries queried | 216 |
| ODbL layer (`odbl/`) | **533,313** facilities · 446 packs · 13.4 MB gzip · 212 regions (© OpenStreetMap contributors, ODbL 1.0) |
| Seoul layer (`public-seoul/`, separate) | **4,579** facilities · 5 packs · 0.16 MB gzip (KOGL Type 1) — never merged into the ODbL database |
| Korean main roads (`roads/kr/`) | 283,713 ways · 122,093 km · 87 bundles · **3.36 MB** gzip (DP 20 m, 0.05° tiles) |
| App tests | `vitest` **86/86** (11 files) incl. integration against the real `site/` packs; `tsc` + `vite build` clean |
| Languages | 8 declared (`en, de, fr, es, it, zh, ja, ko`); **en, ko, ja complete**, others fall back to en |
| Opening hours coverage | ~5.4% worldwide, 7.6% in Korea — everything else shows “Hours unknown” |
| Cost | $0 — GitHub Pages + jsDelivr fallback, GitHub Actions, OpenFreeMap; no server, no DB, no accounts |

---

## 1. Even Realities official Discord (short)

> **Toilet Nav — nearest public toilets on G2 (free, open source, no account)**
>
> I built a small companion app for G2: the phone finds nearby public toilets and the glasses show a short list
> (`120m · Open · Free`), distance/direction, and a tiny north-up road sketch. No account, no ads, and location stays
> on the phone — never sent to a server.
>
> Data: 533k+ OpenStreetMap-based facilities in 216 countries (ODbL) + a separate Seoul layer (4.5k, KOGL Type 1);
> 283k Korean main roads in 3.36 MB of lazy-loaded bundles; 8 languages declared, en/ko/ja complete.
>
> It is a beta build right now and I would love feedback from G2 owners — especially the sketch image, the 5-minute
> lock screen behaviour, and the location bridge on Android.
> Beta: `<beta-link>` · Code (MIT): https://github.com/Cheumbu/toilet-nav · Privacy: https://cheumbu.github.io/toilet-nav/privacy.html
>
> Honest limits: opening hours are only known for ~5% of toilets worldwide (the rest show “Hours unknown”), there is no
> real-time occupancy data, and the sketch is a sketch — not turn-by-turn navigation.

## 2. r/EvenRealities (Reddit)

**Title:** Toilet Nav — free open-source public toilet finder for G2 (list, direction, tiny road sketch)

**Body:**

Hi r/EvenRealities,

I made a companion app for G2 called **Toilet Nav**. Phone computes, glasses display: the glasses show the nearest
public toilets (up to 6 rows), opening status, distance/direction, and a 288×144 road sketch. Root double-tap exits.

- **No account, no ads, no analytics.** Location is used in the phone's memory only and never sent to or stored on a
  server. The app talks to three static origins: the data host, a jsDelivr fallback, and OpenFreeMap for the phone map.
- **Open data:** 533,313 facilities from OpenStreetMap (`amenity=toilets`, 216 countries queried) in the ODbL layer,
  plus a **separate** Seoul layer of 4,579 facilities (KOGL Type 1 — kept in its own files, never merged). Korean main
  roads (283,713 ways, 122,093 km) ship as 87 lazy-loaded bundles, 3.36 MB gzipped.
- **8 languages declared** (en, de, fr, es, it, zh, ja, ko); English, Korean and Japanese are complete, the others fall
  back to English.
- **Open source, $0 to run:** GitHub Pages + Actions, no server or database. Code MIT; data ODbL 1.0 / KOGL Type 1.

Honest limitations: opening hours are known for only ~5.4% of facilities worldwide (7.6% in Korea) — the rest say
“Hours unknown”; there is no real-time occupancy or fault data; road sketches exist for Korea only (elsewhere it falls
back to a point sketch); the sketch is not turn-by-turn navigation.

It's in beta, and I would really appreciate testers with a G2:
beta `<beta-link>` · source https://github.com/Cheumbu/toilet-nav · privacy https://cheumbu.github.io/toilet-nav/privacy.html

Feedback especially welcome on: sketch readability on the glasses, the lock-screen 5-minute test, and whether the
Android location bridge behaves on your phone.

## 3. Show HN

**Title:** Show HN: Toilet Nav – nearest public toilets on Even Realities G2 glasses, open data

**Body:**

Hi HN — I've been building a free, open-source companion app for Even Realities G2 smart glasses. The glasses have no
GPS, so the phone does all the work and the glasses only render: a 6-row nearest list (distance, opening status from
`opening_hours`, free/wheelchair/changing-table tags), a detail screen, and a 288×144 4-bit road sketch drawn north-up
with a heading arrow (clearly labelled "Sketch · not navigation").

What is in the box:

- **Data:** 533,313 public toilets across 212 region packs (446 gzip packs, 13.4 MB) from OpenStreetMap's
  `amenity=toilets` (216 countries queried) plus Korean public datasets with no usage restrictions — all under ODbL 1.0.
  A separate Seoul layer (4,579 facilities, KOGL Type 1) lives in its own files and manifest and is never merged into the
  ODbL database; the app only groups the same toilet in memory when displaying.
- **Road sketches:** 283,713 Korean main-road ways (122,093 km), Douglas-Peucker at 20 m, encoded as 1e-5° integer deltas
  into 0.05° tiles inside 0.5° bundles — 87 bundles, 3.36 MB gzipped, fetched lazily one bundle per tile.
- **App:** Vite + TypeScript, Even Hub SDK bridge, MapLibre GL JS + OpenFreeMap on the phone with a sketch fallback.
  8 languages declared, en/ko/ja complete. 86/86 vitest tests including integration tests against the real published
  packs; Python pipeline tests cover opening-hours parsing, geo/merge rules, layer separation and road encoding.
- **Cost/privacy:** no server, no database, no account, no analytics. Static packs on GitHub Pages, jsDelivr fallback,
  GitHub Actions deploy. Location stays in phone memory; the privacy page lists every permission and every origin.

Honest limitations I care about being upfront on: opening hours are known for only ~5.4% of facilities worldwide
(7.6% in Korea) and the rest show "Hours unknown"; no real-time occupancy data exists; distances are straight-line; the
road sketch is Korea-only and is not navigation.

It's in beta for G2 owners now: `<beta-link>`. Source is MIT (data licensed separately: ODbL 1.0 / KOGL Type 1) at
https://github.com/Cheumbu/toilet-nav. I'd love feedback on the data model, the pack format, and what a global road-sketch
tier would need to look like.

---

## Posting notes

- Post order used by the project plan: GitHub repository public → Even Discord → Even Hub beta → public listing →
  Reddit → Show HN. Only post once each link is live and returns 200.
- Never include personal data (e-mail address, phone number, home area) or private agent/internal names in posts.
- Keep the numbers as measured; if data is rebuilt, update the version and the counts from
  `site/*/manifest.json` and `reports/roads_kr_report.json` before posting.
- HN asks for a link post: submit the site URL (`https://cheumbu.github.io/toilet-nav/`) with the title above and paste the
  body as the first comment.
