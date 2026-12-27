# Privacy Policy — Toilet Nav (Even Realities G2 companion app)

- Effective date: 2026-12-27 · Version 0.1.0
- App: Toilet Nav (공공 화장실 내비) — an unofficial, non-commercial open-source
  companion app for Even Realities G2 smart glasses. Not affiliated with or
  endorsed by Even Realities or any government body.
- Contact: open an issue at https://github.com/Cheumbu/toilet-nav/issues

## 1. Summary

- **No account, no login.**
- **Your location is used on the device only.** Coordinates are processed in
  the phone's memory to sort nearby public toilets. They are **not sent to or
  stored on any developer server**.
- **No ads, no analytics, no tracking SDKs, no selling of data.**
- The app only makes HTTPS requests to the hosts declared in `app.json` (listed
  below). Like any internet request, those hosts receive your IP address, user
  agent and timestamp.

## 2. Data we process on your device

| Data | Purpose | Where it stays |
|---|---|---|
| Location (GPS/network) | Sort nearby toilets by distance, compute direction; available only while the app is in use and you granted the location permission | Phone memory during the session only; not stored, not transmitted to the developer |
| App settings (language, unit, last region, layer toggles) | Remember your preferences | `localStorage` on your device |
| Downloaded map/toilet packs | Offline lists, nearby search, glasses sketch map | App cache on your device (e.g. IndexedDB, capped size, e.g. 20 MB for roads); you can clear app data at any time |
| Location permission | See Section 4 if you deny it | — |

## 3. Network requests and third parties

The app fetches static files and map data directly from the following hosts.
These providers necessarily receive your IP address, user agent, time, and the
requested file/tile path (for map tiles and regional packs this can indicate
the approximate area you are viewing). We do not operate a server to collect
this information.

| Host (origin) | Purpose | Provider / location | Their policy |
|---|---|---|---|
| `https://cheumbu.github.io` | Toilet dataset packs, manifests, indexes, privacy & attribution pages | GitHub, Inc. (GitHub Pages) — IP addresses of visitors are logged for security purposes | GitHub Privacy Statement |
| `https://cdn.jsdelivr.net` (optional fallback mirror) | Same static dataset files | jsDelivr (Volentio JSD Limited, UK; CDN via Cloudflare/Fastly) | jsDelivr Terms & Privacy Policy |
| `https://tiles.openfreemap.org` | Vector map style, tiles, glyphs, sprites for the phone map | OpenFreeMap (Hungary / EU) | OpenFreeMap terms & privacy notice |

- **International transfer:** these providers operate outside the Republic of
  Korea (e.g. GitHub in the United States; OpenFreeMap in Hungary; jsDelivr in
  the United Kingdom with global CDNs). Requests to them may be processed
  abroad.
- No other external hosts are contacted. The glasses receive only display data
  over the Bluetooth connection with your phone.
- If the phone map (OpenFreeMap) is unavailable, the app falls back to
  locally generated sketches and lists; no alternative map provider is
  contacted.

## 4. Permissions and what happens if you deny them

- **Location (foreground use):** required for automatic "nearest first"
  sorting, distance/direction, and the glasses sketch map. If you deny or
  revoke it, automatic sorting is disabled, but you can still choose a region
  manually and browse/search within it.
- **Network:** required to download dataset packs and the phone map.
- We do not request contacts, camera, microphone, or background location.

## 5. Retention and deletion

- We (the project) keep **no user data** on any server. There is no server-side
  account, location history, or usage log.
- Location is discarded when the session ends.
- Settings and cached packs stay on your device until you clear the app's
  storage or uninstall the app.
- Logs kept by third-party hosts (GitHub, jsDelivr, OpenFreeMap) are governed
  by their own policies and retention periods.

## 6. Your rights

- You can view, change or delete local settings/cache in the app's storage
  settings or by uninstalling the app.
- You can revoke the location permission in Android/iOS settings at any time.
- For questions or requests about this policy: open an issue at https://github.com/Cheumbu/toilet-nav/issues.

## 7. Children

The app has no accounts and does not knowingly collect personal data from
anyone, including children. Location processing happens only on the device.

## 8. Changes

We may update this policy; the new version will be published at this URL with
a new effective date. Material changes will be noted in the app's release
notes.

## 9. Data sources, licenses and disclaimers

- Map data and public toilet data are provided "as is". Opening hours are
  based on published schedules and may be incomplete or wrong; real-time
  occupancy, closures or faults are not known.
- See `ATTRIBUTION.md` and `LICENSE-DATA.md` for data sources and licenses
  (OpenStreetMap ODbL 1.0, Korean public datasets, Seoul KOGL Type 1 separate
  layer).
- This policy is a draft to be reviewed before public release; it is not legal
  advice.
