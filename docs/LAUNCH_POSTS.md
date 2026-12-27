# Launch post drafts (English)

Short drafts for the first public announcement. **Do not post yet** — the Even Hub beta build must exist and `<beta-link>` must
be replaced with the real store/beta link first. The repository, Pages site and data tag `data-2026.12.27.3` are live.

Verified numbers used below (data version `2026.12.27.3`, app v0.5.0, worldwide 212 regions):

| Fact | Value |
|---|---|
| OSM country areas queried | 216 → 212 region codes |
| ODbL layer (`odbl/`) | **533,304** facilities · 446 packs · 13.38 MB gzip · 212 regions (© OpenStreetMap contributors, ODbL 1.0) |
| Seoul layer (`public-seoul/`, separate) | **4,579** facilities · 5 packs · 0.16 MB gzip (KOGL Type 1) — never merged into the ODbL database |
| Korea display set | **11,095** places (6,574 Korean ODbL + 4,579 Seoul − 58 grouped in memory on display) |
| Korean main roads (`roads/kr/`) | 283,713 ways · 122,093 km · 87 bundles · **3.36 MB** gzip (DP 20 m, 0.05° tiles) |
| Opening hours coverage | **4.63%** ODbL worldwide · **20.0%** Korean ODbL · **94.0%** Seoul · **50.2%** Korea display set — the rest show “Hours unknown” |
| Nameless facilities | **93.6%** worldwide (43.9% in the Korea display set) |
| Languages | `en`, `ko`, `ja` (glasses UI + store) |
| Scope | **Worldwide 212 regions** (v0.5.0) — global spatial index (0.25° cells → packs); Korea adds the Seoul layer and a main-road sketch |
| Cost | $0 — GitHub Pages + jsDelivr fallback, GitHub Actions; no server, no DB, no accounts, no map API |

---

## 1. Even Realities official Discord (short)

> **Toilet Nav — nearest public toilets on G2 (free, open source, no account, worldwide 212 regions)**
>
> I built a small companion app for G2: the phone finds nearby public toilets and the glasses show a short list
> (`120m · Hours-based open · Free`), distance/direction, and a tiny north-up road sketch. No account, no ads, and exact
> location stays on the phone — never sent to a server.
>
> Data: 533k OpenStreetMap-based facilities worldwide (ODbL) + a separate Seoul layer (4.6k, KOGL Type 1) with opening
> hours; 283k Korean main roads in 3.36 MB of lazy-loaded bundles. The data passes a coordinate/timezone gate
> (9 source-typo records excluded in this build). Languages: English, Korean, Japanese.
>
> This build searches **212 regions worldwide** through a small global spatial index (0.25° cells → packs); Korea adds the Seoul
> detail layer and a main-road sketch. I would love feedback
> from G2 owners in Korea — especially the sketch image, the 5-minute lock-screen behaviour, and the location bridge on Android.
> Beta: `<beta-link>` · Code (MIT): https://github.com/Cheumbu/toilet-nav · Privacy: https://cheumbu.github.io/toilet-nav/privacy.html
>
> Honest limits: opening hours are known for 4.63% of toilets worldwide (50.2% of the Korea display set) — the rest show
> “Hours unknown”; status is hours-based, not a live check; no real-time occupancy data; the sketch is a sketch, not navigation.

## 2. r/EvenRealities (Reddit)

**Title:** Toilet Nav — free open-source public toilet finder for G2 (worldwide: list, direction, tiny sketch)

**Body:**

Hi r/EvenRealities,

I made a companion app for G2 called **Toilet Nav**. Phone computes, glasses display: the glasses show the nearest
public toilets (up to 6 rows), hours-based opening status, distance/direction, and a 288×144 road sketch. Double-tap exits
from every screen.

- **No account, no ads, no analytics.** Exact location is used in the phone's memory only and never sent to or stored on a
  server. The app talks to two static origins only: GitHub Pages and a jsDelivr fallback.
- **Open data:** 533,304 facilities in the ODbL layer (OpenStreetMap `amenity=toilets`, 216 country areas queried), plus a
  **separate** Seoul layer of 4,579 facilities (KOGL Type 1 — its own files, never merged). Korean main roads (283,713 ways,
  122,093 km) ship as 87 lazy-loaded bundles, 3.36 MB gzipped. The Korea display set is 11,095 places.
- **Worldwide (v0.5.0):** a global spatial index (0.25° cells → pack list, built from the actual pack tiles) finds nearby packs at any
  coordinate, including both sides of a border; Korea keeps the Seoul layer and the main-road sketch, elsewhere the sketch is a dot map
  (`No road sketch · straight guide`), ORS routes work worldwide and TMAP is Korea only.
- **Honest labels:** wheelchair “limited” is shown as limited use; `access=customers` is customer-only; `private`/`no` are
  excluded; hours are “hours-based open/closed”, never “open right now”; no auto long-distance fallback within 1.5 km.
- **3 languages:** English, Korean, Japanese.
- **Open source, $0 to run:** GitHub Pages + Actions, no server or database. Code MIT; data ODbL 1.0 / KOGL Type 1.

Honest limitations: opening hours are known for 4.63% of facilities worldwide (20.0% Korean ODbL layer, 94.0% Seoul layer,
50.2% Korea display set); 93.6% of facilities have no name; no real-time occupancy or fault data; road sketches exist for Korea
only; the sketch is not turn-by-turn navigation.

It's in beta and I would really appreciate G2 testers in Korea:
beta `<beta-link>` · source https://github.com/Cheumbu/toilet-nav · privacy https://cheumbu.github.io/toilet-nav/privacy.html

Feedback especially welcome on: sketch readability on the glasses, the lock-screen 5-minute test, and how the Android
location bridge behaves on your phone.

## 3. Show HN

**Title:** Show HN: Toilet Nav – nearest public toilets on Even Realities G2 glasses, open data

**Body:**

Hi HN — I've been building a free, open-source companion app for Even Realities G2 smart glasses. The glasses have no
GPS, so the phone does all the work and the glasses only render: a 6-row nearest list (distance, hours-based status from
`opening_hours`, free/wheelchair/changing-table tags), a detail screen, and a 288×144 4-bit road sketch drawn north-up
with a direction arrow (clearly labelled "Sketch · not navigation").

What is in the box:

- **Data:** 533,304 public toilets across 212 region codes (446 gzip packs, 13.38 MB) from OpenStreetMap's
  `amenity=toilets` (216 country areas queried) plus Korean public datasets with no usage restrictions — all under ODbL 1.0.
  A separate Seoul layer (4,579 facilities, KOGL Type 1) lives in its own files and manifest and is never merged into the
  ODbL database; the app only groups the same toilet in memory when displaying. Data version 2026.12.27.3 (packs unchanged from
  2026.12.27.2) excludes 9 source
  records with impossible coordinates (source CSV typos) via a new coordinate/timezone gate.
- **Road sketches:** 283,713 Korean main-road ways (122,093 km), Douglas-Peucker at 20 m, encoded as 1e-5° integer deltas
  into 0.05° tiles inside 0.5° bundles — 87 bundles, 3.36 MB gzipped, fetched lazily one bundle per tile.
- **App:** Vite + TypeScript, Even Hub SDK bridge; the G2 package carries no map library. G2 build v0.5.0 searches 212 regions
  worldwide through the global spatial index (`odbl/geoindex.<sha12>.json.gz`); in Korea it searches 11,095 places with the road sketch.
  Languages: English, Korean, Japanese.
- **Cost/privacy:** no server, no database, no account, no analytics. Static packs on GitHub Pages, jsDelivr fallback,
  GitHub Actions deploy. Exact location stays in phone memory; the privacy page lists every permission and every origin.

Honest limitations I care about being upfront on: opening hours are known for 4.63% of facilities worldwide (20.0% Korean
ODbL layer, 94.0% Seoul layer, 50.2% Korea display set) and the rest show "Hours unknown"; 93.6% of facilities are nameless;
no real-time occupancy data exists; distances are straight-line; the road sketch is Korea-only and is not navigation.

It's in beta for G2 owners in Korea: `<beta-link>`. Source is MIT (data licensed separately: ODbL 1.0 / KOGL Type 1) at
https://github.com/Cheumbu/toilet-nav. I'd love feedback on the data model, the pack format, and what a global spatial index
would need to look like.

---

## Posting notes

- Post order used by the project plan: GitHub repository public → Even Discord → Even Hub beta → public listing →
  Reddit → Show HN. Only post once each link is live and returns 200.
- Never include personal data (e-mail address, phone number, home area) or private agent/internal names in posts.
- Keep the numbers as measured; if data is rebuilt, update the version and the counts from `site/*/manifest.json` and
  `reports/roads_kr_report.json` before posting.
- HN asks for a link post: submit the site URL (`https://cheumbu.github.io/toilet-nav/`) with the title above and paste the
  body as the first comment.
