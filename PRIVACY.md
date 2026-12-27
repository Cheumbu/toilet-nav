# Privacy Policy — Toilet Nav (Even Realities G2 companion app)

- Effective date: 2026-12-27 · This version: 2026-12-27 (v0.5.0, data `2026.12.27.3`)
- App: Toilet Nav (공공 화장실 내비) — an unofficial, non-commercial open-source
  companion app for Even Realities G2 smart glasses. Not affiliated with or
  endorsed by Even Realities, any government body, HeiGIT / openrouteservice or SK open API.
- Contact: open an issue at https://github.com/Cheumbu/toilet-nav/issues

## 1. Summary

- **No account, no login.**
- **Default mode (no API key): your location never leaves the device.** Coordinates are processed in
  the phone's memory to sort nearby public toilets, compute direction and draw the sketch. Exact
  coordinates are **not sent to and not stored on any server**. What does leave the phone is only the
  static file request: the data host receives your IP address and the requested file path (first the global
  index file `odbl/geoindex.<hash>.json.gz`, then a regional pack file, which identifies a 0.25° grid cell and a
  region code such as `kr`, not your exact position). **No route API is called (0 requests).**
- **Optional walking directions (BYOK — bring your own key, off by default).** Only if you open the
  phone routing settings, save **your own** API key for one of the two supported routing providers and
  then start a walking route on the glasses (long-press on the move screen), the app sends the
  **start and destination coordinates directly to that provider** from your phone to compute the
  walking route. The developer operates **no server** and never receives your key or coordinates.
- **Your API key stays on this device only.** It is stored in the Even Hub host local storage
  (`bridge.setLocalStorage`, app-private on-device storage), is shown only masked (`ey...****`), is
  never written to logs or diagnostics (global `REDACTED` masking), and can be deleted at any time with
  **Delete key** (the value is overwritten immediately). No key backup or sync feature exists.
- **No ads, no analytics, no tracking SDKs, no selling of data.**
- The app only makes HTTPS requests to the hosts declared in `app.json` and listed below. Like any
  internet request, those hosts receive your IP address, user agent and timestamp.

## 2. Data processed on your device

| Data | Purpose | Where it stays |
|---|---|---|
| Location (GPS/network) | Sort nearby toilets by distance, compute direction, draw the sketch and the arrival hint; and while you walk a route, project your position onto the route (local calculation only — no per-second API call) | Phone memory during the session only — not stored, not transmitted to the developer |
| Location while the app is open | Updated while you move (distance filter) so the list and sketch follow you | Memory only |
| Downloaded toilet / road packs | Offline lists, nearby search, glasses road sketch | App cache on your device (IndexedDB, capped at 20 MB with LRU eviction); you can clear app data at any time |
| Routing settings (opt-in, BYOK): chosen provider (`ors` or `tmap`), the API key you pasted, the one-time coordinate-transfer consent flag | Save your choice so walking directions work after a restart; send requests with your own key | Even Hub host local storage on this device only (`tn.routing.v1.*` keys); never sent to the developer; delete with **Delete key** or by uninstalling the app |
| Daily call counter `{date, count}` (no coordinates, no key) | Enforce the app's own daily cap of 50 route calls | Same on-device storage; resets when the local date changes |
| Computed walking route (polyline, steps, distance, time) | Show the route line, next-turn arrow and remaining distance on the glasses | Memory only for the current session (cached at most 5 minutes; never saved into the static data packs) |

There are no unit toggles, manual region pickers or layer toggles. The language follows the phone's
system language (English, Korean or Japanese). The **only** settings stored are the optional routing
settings described above; nothing is stored until you choose to enable walking directions.

## 3. Network requests and third parties (all origins)

The app fetches static files and, only when you explicitly start a walking route with your own key,
calls the routing provider you selected. These providers necessarily receive your IP address, user
agent, time and the request content described below. We do not operate a server that collects any of
this information.

| Host (origin) | Purpose | Data sent | Provider / location | Their policy |
|---|---|---|---|---|
| `https://cheumbu.github.io` | Toilet packs, manifests, region indexes, road packs, this privacy page and the attribution page (GitHub Pages) | IP address, user agent, requested file path (region code such as `kr`, not your exact position) | GitHub, Inc. — United States | GitHub Privacy Statement |
| `https://cdn.jsdelivr.net` (fallback mirror) | The same static dataset files when GitHub Pages is unavailable | Same as above | jsDelivr (Volentio JSD Limited, United Kingdom; CDN via Cloudflare/Fastly) | jsDelivr Terms & Privacy Policy |
| `https://api.heigit.org` (only if you choose **ORS / HeiGIT** and have saved your own key) | Walking route calculation (`openrouteservice` foot-walking, GeoJSON) | **Start and destination coordinates** (lon/lat), requested route options, and your API key in the `Authorization` header | HeiGIT gGmbH (Heidelberg Institute for Geoinformation Technology) — Germany (EU) | HeiGIT account / openrouteservice terms and privacy policy |
| `https://apis.openapi.sk.com` (only if you choose **TMAP** and have saved your own key) | Walking route calculation (TMAP pedestrian route) | **Start and destination coordinates** (lon/lat), requested route options, and your API key in the `appKey` header | SK open API (SK Telecom) — Republic of Korea | SK open API terms and privacy policy |

- **International transfer:** the static-data hosts operate outside the Republic of Korea (GitHub in
  the United States; jsDelivr in the United Kingdom with global CDNs). If you choose **ORS / HeiGIT**,
  your start and destination coordinates and API key are sent to **Germany (EU)**. If you choose
  **TMAP**, they are sent to the **Republic of Korea**. Requests are processed abroad as described.
- **No developer server:** the app has no backend. Your key and coordinates travel only from your
  phone directly to your chosen provider.
- **Not requested by this build:** no map tile provider. The phone-map companion (OpenFreeMap /
  MapLibre) is kept as a separate web build and is not included in the G2 app package.
- **Route API requests happen only on your explicit action:** you must (1) paste your own key and
  tick the one-time coordinate-transfer consent in the phone settings, and (2) long-press the move
  screen to request a route (or press **Test key**, which uses fixed public coordinates near Seoul
  City Hall and does not send your location). Location updates (about 1 per second) are used for
  local route tracking only and never trigger API calls. There is no automatic retry and no
  automatic switch to the other provider.
- **Your provider's terms:** the key is your own account key. The app never bundles or shares a
  developer key. openrouteservice / HeiGIT asks applications to let each user use their own key and
  not to create keys on the user's behalf; the app therefore links to the provider's sign-up page.
  Route responses are shown only in the session and are never merged into the static data packs.
  Attribution: © OpenStreetMap contributors (ODbL) · ORS / HeiGIT · TMAP (SK open API).
- No other external hosts are contacted. The glasses receive display data only, over the Bluetooth
  connection with your phone.

## 4. Permissions and what happens if you deny them

- **Location (foreground use):** required for automatic "nearest first" sorting, distance and
  direction — and, if you enable walking directions, to compute the route start and project your
  position on the route. The manifest description states this conditionally: coordinates are sent to
  your chosen routing provider **only** when you enable BYOK walking directions with your own key
  and start a route. If you deny or revoke location, the app shows “Location unavailable” and offers
  a retry; it does not fall back to a default city.
- **Network:** required to download dataset packs and, only if you enable walking directions, to call
  your chosen routing provider.
- We do not request contacts, camera, microphone or background location.

These are the only two permissions declared in the app manifest (`app.json`): `location` and
`network`. The network whitelist lists only the four origins above.

## 5. Retention and deletion

- We (the project) keep **no user data** on any server. There is no server-side account, location
  history or usage log.
- Location is discarded when the session ends.
- **Your API key** stays in the Even Hub host local storage on your device until you tap **Delete
  key** (immediate overwrite with an empty value) or uninstall the app. The daily counter is a plain
  `{date, count}` record and contains no coordinates or key.
- Computed routes are kept in memory only (at most 5 minutes) and are discarded when the session ends.
- Cached packs stay on your device until you clear the app's storage or uninstall the app.
- Logs kept by third-party hosts (GitHub, jsDelivr, and — only if you use walking directions — your
  chosen routing provider) are governed by their own policies and retention periods.

## 6. Your rights

- You can delete the saved API key with **Delete key** on the phone routing settings screen.
- You can delete the cached packs in the app's storage settings or by uninstalling the app.
- You can revoke the location permission in your phone settings at any time.
- For questions or requests about this policy: open an issue at
  https://github.com/Cheumbu/toilet-nav/issues.

## 7. Children

The app has no accounts, no ads and no analytics. It does not collect personal information from
anyone, including children. Location is processed only on the device by default; optional walking
directions require an adult to obtain and enter their own provider API key.

## 8. Changes

We may update this policy; the new version will be published at this URL with a new effective date.
Material changes will be noted in the app's release notes (v0.4.0 added optional BYOK walking
directions and updated this policy accordingly).

## 9. Data sources, licenses and disclaimers

- Map data and public toilet data are provided "as is". Opening hours are shown as “hours-based”
  status derived from published schedules and may be incomplete or wrong; real-time occupancy,
  closures or faults are not known.
- Walking routes come from your chosen third-party provider (ORS / HeiGIT or TMAP) under that
  provider's terms; they are not stored or redistributed by this app. Distance, direction and
  arrival hints never claim you are at the entrance.
- See `ATTRIBUTION.md` and `LICENSE-DATA.md` for data sources and licenses (OpenStreetMap ODbL 1.0,
  Korean public datasets, Seoul KOGL Type 1 separate layer).
- This page is provided for transparency and is not legal advice.
