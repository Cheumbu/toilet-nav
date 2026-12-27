# Privacy Policy — Toilet Nav (Even Realities G2 companion app)

- Effective date: 2026-12-27 · This version: 2026-12-27 (v0.2.0, data `2026.12.27.2`)
- App: Toilet Nav (공공 화장실 내비) — an unofficial, non-commercial open-source
  companion app for Even Realities G2 smart glasses. Not affiliated with or
  endorsed by Even Realities or any government body.
- Contact: open an issue at https://github.com/Cheumbu/toilet-nav/issues

## 1. Summary

- **No account, no login.**
- **Your location is used on the device only.** Coordinates are processed in
  the phone's memory to sort nearby public toilets, compute direction and draw
  the sketch. Exact coordinates are **not sent to and not stored on any
  server**. What does leave the phone is only the static file request: the
  data host receives your IP address and the requested file path (a regional
  pack file, which identifies a region code such as `kr`, not your exact
  position).
- **No ads, no analytics, no tracking SDKs, no selling of data.**
- The app only makes HTTPS requests to the hosts declared in `app.json` and
  listed below. Like any internet request, those hosts receive your IP
  address, user agent and timestamp.

## 2. Data processed on your device

| Data | Purpose | Where it stays |
|---|---|---|
| Location (GPS/network) | Sort nearby toilets by distance, compute direction, draw the sketch and the arrival hint; used only while the app is in use and you granted the location permission | Phone memory during the session only — not stored, not transmitted to the developer |
| Location while the app is open | Updated while you move (distance filter) so the list and sketch follow you | Memory only |
| Downloaded toilet / road packs | Offline lists, nearby search, glasses road sketch | App cache on your device (IndexedDB, capped at 20 MB with LRU eviction); you can clear app data at any time |
| Cached data after the first download | Offline use when the network is unavailable | Same on-device cache |

The app stores **no settings in `localStorage`** and has no settings, unit
toggle, manual region picker or layer toggle. The language follows the phone's
system language (English, Korean or Japanese).

## 3. Network requests and third parties (all origins)

The app fetches static files directly from the following hosts. These
providers necessarily receive your IP address, user agent, time and the
requested file path (the regional pack name includes a region code such as
`kr`; the Seoul layer is requested only when your location is in Korea). We do
not operate a server that collects this information.

| Host (origin) | Purpose | Provider / location | Their policy |
|---|---|---|---|
| `https://cheumbu.github.io` | Toilet packs, manifests, region indexes, road packs, this privacy page and the attribution page (GitHub Pages) | GitHub, Inc. — United States | GitHub Privacy Statement |
| `https://cdn.jsdelivr.net` (fallback mirror) | The same static dataset files when GitHub Pages is unavailable | jsDelivr (Volentio JSD Limited, United Kingdom; CDN via Cloudflare/Fastly) | jsDelivr Terms & Privacy Policy |

- **International transfer:** these providers operate outside the Republic of
  Korea (GitHub in the United States; jsDelivr in the United Kingdom with
  global CDNs). Requests to them may be processed abroad.
- **Not requested by the v0.2.0 G2 build:** no map tile provider. The phone
  map companion (OpenFreeMap / MapLibre) is kept as a separate web build and is
  not included in the G2 app package; it is not described as a feature of this
  build.
- No other external hosts are contacted. The glasses receive display data only,
  over the Bluetooth connection with your phone.

## 4. Permissions and what happens if you deny them

- **Location (foreground use):** required for automatic "nearest first"
  sorting, distance and direction. If you deny or revoke it, the app shows
  “Location unavailable” and offers a retry; it does not fall back to a
  default city.
- **Network:** required to download dataset packs.
- We do not request contacts, camera, microphone or background location.

These are the only two permissions declared in the app manifest (`app.json`):
`location` and `network`.

## 5. Retention and deletion

- We (the project) keep **no user data** on any server. There is no server-side
  account, location history or usage log.
- Location is discarded when the session ends.
- Cached packs stay on your device until you clear the app's storage or
  uninstall the app.
- Logs kept by third-party hosts (GitHub, jsDelivr) are governed by their own
  policies and retention periods.

## 6. Your rights

- You can delete the cached packs in the app's storage settings or by
  uninstalling the app.
- You can revoke the location permission in your phone settings at any time.
- For questions or requests about this policy: open an issue at
  https://github.com/Cheumbu/toilet-nav/issues.

## 7. Children

The app has no accounts, no ads and no analytics. It does not collect personal
information from anyone, including children. Location is processed only on the
device.

## 8. Changes

We may update this policy; the new version will be published at this URL with
a new effective date. Material changes will be noted in the app's release
notes.

## 9. Data sources, licenses and disclaimers

- Map data and public toilet data are provided "as is". Opening hours are
  shown as “hours-based” status derived from published schedules and may be
  incomplete or wrong; real-time occupancy, closures or faults are not known.
- See `ATTRIBUTION.md` and `LICENSE-DATA.md` for data sources and licenses
  (OpenStreetMap ODbL 1.0, Korean public datasets, Seoul KOGL Type 1 separate
  layer).
- This page is provided for transparency and is not legal advice.
