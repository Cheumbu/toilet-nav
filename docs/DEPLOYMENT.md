# Deployment guide

Current state (2026-12-28): the repository `https://github.com/Cheumbu/toilet-nav` and the Pages site
`https://cheumbu.github.io/toilet-nav/` are public, data tags `data-2026.12.27.1` (first staging),
`data-2026.12.27.2` (audit-fix data), `data-2026.12.27.3` (global spatial index) and `data-2026.12.27.4` (overseas offline road packs
`roads/regions/`) exist, and the Even Hub project `com.cheumbu.toiletnav` has private builds v0.2.0 – v0.6.0 and v0.6.1 · v0.6.2 · v0.6.3 · v0.6.4 · v0.6.5 · v0.7.0 · v0.7.1 · v0.8.0 · v0.8.1 · v0.8.2, and **v0.9.1 promoted to Beta** (z14 detail sketch + MoveInteractionModel; previous Beta v0.9.0 phone compass fusion — plan A, opt-in default OFF), and **v0.9.2 promoted to Beta** (v0.9.1 audit P1 patch — detail state contract, partial tile coverage, 6 MiB layer cap, direction card geometry, off-route banner, route menu escape, privacy alignment), and **v0.9.3 promoted to Beta** (tap view-switch immediacy — urgent sketch on the 300 ms floor with a dedicated 2-burst budget, 5 s fallback · one-shot Fast text tier bypass for the toggle render), and **v0.9.4 promoted to Beta** (standalone launch guide — `위치 잡는 중…` → auto-retry 3 s × 5 → `폰에서 앱을 한 번 열어 주세요` / permission card · last-location fallback `마지막 위치 기준` list with badge + 3 s background reacquire, memory only), and **v0.9.5 promoted to Beta** (version bump only — same v0.9.4 app republished with a plain-language Even Hub Change log), and **v0.9.6 promoted to Beta** (passed-route 25 m tail — `SKETCH_PASSED_TAIL_M = 25` · `trimPassedTail` haversine metre cut from the current position backwards · interpolated cut point · ≤ 25 m keeps the start · 0 m → no line · `route.ahead` and passed style 7 · 2 px unchanged), and **v1.0.0 Beta package built locally** (`build/toilet-nav-v1.0.0.ehpk` · 207,813 bytes · 14-item integrated live-navigation patch with `DEFAULT_FEATURE_FLAGS` rollback flags · 70 files / 1,133 vitest tests · no new permission/SDK/origin — Even Hub console upload and Beta promotion are a pending manual step), and **v1.1.0 Beta package built locally** (`build/toilet-nav-v1.1.0.ehpk` · 216,751 bytes · sha256 `ad3984e089d2058ede58462a1f14977ab3af77ba33f4dcfe47460c595620d93e` · pocket navigation + speed-adaptive guidance engine with P0/P1 `DEFAULT_FEATURE_FLAGS` rollback flags · 72 files / 1,198 vitest tests · no new permission/SDK/origin — Even Hub console upload and Beta promotion are a pending manual step), and **v1.1.1 Beta hotfix package built locally** (`build/toilet-nav-v1.1.1.ehpk` · compass auto-OFF fix — `userOptIn` separated from sensor state, transient 2 s timeout → retryable `stale` with bounded retries 2,000 → 5,000 ms (max 2), terminal only for true capability absence, honest status line + diagnostic counters in 5 languages · 73 files / 1,231 vitest tests · no new permission/SDK/origin/storage — Even Hub console upload and Beta promotion are a pending manual step), and **v1.1.2 Beta package built locally** (`build/toilet-nav-v1.1.2.ehpk` · 220,242 bytes · sha256 `fe2b63f507dc73c4f7a0c728f2bd56038c7572d0782786300e0ff1ea83a14dc2` · E-70 camera anchor hybrid + phone `self` fix — first frame centered on self, stepped 0.6 → 0.7 forward anchor only on real sketch transmits after reliable movement 2 s · 3 m · 0.6 m/s, short stop keeps 0.7, ≥15 s stop/arrival → center, self rotation pivot, anchor-ratio minimum span 150–600 m, phone map self center + self marker + 5-language Fit route button, rollback flag `routeCameraAnchorV1` · 76 files / 1,269 vitest tests · no new permission/SDK/origin/storage — Even Hub console upload and Beta promotion are a pending manual step), and **v1.1.3 Beta package built locally** (`build/toilet-nav-v1.1.3.ehpk` · 222,449 bytes · sha256 `71085fdb71e7ebbaa1499114e0a18080182484b66b35c3dcc407fef9e4ff4ec6` — v1.1.2 usability-audit P1 fixes F-01~F-08: pocket-mode re-entry button · one-time compass recovery notice · z14 detail coverage reuse across span changes · off-screen next-turn edge chevron below the banner · hidden-gap dt reset + stop-noise tolerance · phone map WC destination marker + map-pinned 44 px Show-both button · real compass `denied` state · cached road lines kept during a wider-span fetch · 77 files / 1,308 vitest tests · no new permission/SDK/origin/host · Even Hub console upload and Beta promotion are a pending manual step) (no Public submission; the `Privacy and terms` public phone number stays blank by the owner's decision).
Latest local Beta package: v1.4.2 (`build/toilet-nav-v1.4.2.ehpk`, 266,388 bytes, sha256 `7446d08eec9a10ad7fde953d0fa7948f3b18455aba8f330b63a955b41b4bad34`) — rebuild-failure recovery · list stabilisation · diagnostic counters (4-person meeting 2027-01-02 · masters `rebuildRecoveryV1` + `listStabilityV1` + `diagCountersV1` with `renderBackoffV1` · `renderWatchdogV1` · `staleLayoutStableV1`): committedScreen kept on failure + diff-base-only invalidation · input by visible screen (facility ID · menu snapshot) · transition rollback with pending intent · exponential backoff 300→4,800 ms (6 attempts · 20 s budget) + drain gate · 5 s rebuild watchdog (detection only) · list distance quantisation 1/5/10 m · adaptive threshold 15–30 m · 2 s min interval · 10 s max hold · 15 m stable sort · 500 ms tap hold · unified stale list layout (0 rebuilds) · `renderHealth` detail block · 87 files / 1,546 tests ×2 · v1.4.1 260,585 bytes → +5,803 B (+2.2%); previous v1.4.1 (260,585 bytes) — integrated stability patch: (`build/toilet-nav-v1.4.1.ehpk`, 260,585 bytes, sha256 `9ca22f7611d2bd6fe5d0d95f9113c15f6392262499e0822258be7173fca554df`) — integrated stability patch (4-person bug audit 2027-01-02 · master `inputReliabilityV3` + 15 per-item rollback flags): exit state machine (request 4 s / dialog watchdog 10 s, 4·5·7 split) · atomic `CommittedScreen` + facility-ID list tap · transition lock (B8) · root gesture policy v3 + explicit `앱 종료` menu + v3 hints · per-action locks + screen-epoch 200 ms TTL queue (B1/C10) · 350 ms double-tap guard (B2) · frame-cache isolation (`tripFrameIsolationV2`/`sketchSessionScopeV1`, B4/B9) · Korean label glyphs 109 → 1,314 (Hangul 14 → 1,219, +1,205, hex-packed, NFC, fallback counters) · map readiness 0–1.5 s / 1.5–5 s / >5 s `도로 지도 없음` + road failure TTL 20 s (B3/C11) · actual-frame badge (B5) · departure reanchor (B6) · `ttcSec > 0` guard (B10) · glyph completeness test (B11) — v1.4.0 241,698 bytes → +18,887 B (+7.8%); previous v1.4.0 (241,698 bytes) — FlowDepth Adaptive 2.0 candidate A (k=0.50 · ty=8 · block V≥0.80 · walk blocks 3/3 · occlusion 0 px · ribbon far min 3 px · night ty=8 pin topY=6 clamp · PRECISION entry turn ≤20 m/TTC ≤8 s · alley ≥12 held 3 s · fast walk 2 s · 8 s dwell + 5 s grace kept · first-screen INITIALIZING `지도 준비 중…` · short mode badge `2.5D`/`평면` · phone toggle `적응형 입체 지도` · rollback flags flowDepthV2 + flowDepthTiltV2/flowDepthBlockV2/flowDepthPrecisionEntryV2/flowDepthInitialReadyV2/flowDepthModeBadgeV2); previous v1.3.3 (240,086 bytes) — Pocket Mode readability (black background `#000000` kept · status text `#8a8a8a` · banner `#c0c0c0` · button border `#666666` · button text `#b8b8b8`); previous v1.3.2 (240,037 bytes) — flicker reduction P0 5 items; previous v1.3.1 (237,611 bytes) — off-route banner fix; previous v1.3.0 (237,717 bytes); Even Hub console upload/promotion is still a manual step.

Everything below is the sequence used to publish and the steps left for a person.

## 0. Prerequisites

| Item | Version / note |
|---|---|
| Git | any recent version |
| Node.js | 22 (20.17+ also works for Vite 5) |
| Python | 3.12 (pipeline tests only need the standard library) |
| Even Hub CLI | `@evenrealities/evenhub-cli` (0.3.1 tested) — only for `.ehpk` packaging/upload |
| Accounts | GitHub user or organisation (the "owner") · Even Realities Hub account |

Nothing here costs money: GitHub public repositories, GitHub Pages and GitHub Actions are free for public projects;
OpenFreeMap is free and keyless.

## 1. Substitute the placeholders (one command) — already applied

The repository contains four placeholders: `Cheumbu`, `toilet-nav`, the data tag (`data-2026.12.27.4`) and the package id
`com.cheumbu.toiletnav`. They are already substituted on `main`; the command is kept for forks and re-runs.

```bash
# preview: validates arguments, lists every replacement, writes nothing
python3 scripts/configure_owner.py --owner Cheumbu --repo toilet-nav \
    --package-id <com.your.bundle.id> --data-tag data-2026.12.27.4 --dry-run

# apply
python3 scripts/configure_owner.py --owner Cheumbu --repo toilet-nav \
    --package-id <com.your.bundle.id> --data-tag data-2026.12.27.4

# verify: 0 placeholders remain
python3 scripts/configure_owner.py --check
```

- The package id must be a real Even Hub id (`com.<you>.<app>`, lowercase). `com.example.*` is refused unless
  `--allow-example-package-id` is passed for a local test build.
- After applying, re-run the checks (step 2) and commit the changes.

## 2. Re-verify locally

```bash
python3 -m unittest discover -s tests -v
python3 scripts/verify_layer_separation.py --dist site
python3 scripts/audit_public_repo.py

cd app && npm ci && npm run typecheck && npm test && npm run build && cd ..
bash scripts/build_ehpk.sh          # build/toilet-nav-<version>.ehpk (git-ignored)
```

Confirm `app/tests/app-config.test.ts` passes with the new owner/package id (it derives expected URLs from `src/config.ts`).

## 3. Create the public repository and push

Create an **empty** public repository `Cheumbu/toilet-nav` on GitHub (no README, no .gitignore, no license), then:

```bash
git remote add origin https://github.com/Cheumbu/toilet-nav.git
git push -u origin main
```

The staged repository already has a clean single-commit history with a neutral author
(`Toilet Nav contributors`); do not import any other history.

## 4. GitHub Pages

1. Repository → **Settings → Pages → Build and deployment → Source: GitHub Actions**.
2. Push to `main` (or run **Actions → Deploy GitHub Pages → Run workflow**).
   `.github/workflows/deploy-pages.yml` uploads `site/` with `actions/upload-pages-artifact` and deploys with
   `actions/deploy-pages`.
3. Check:
   - `https://cheumbu.github.io/toilet-nav/` — landing page
   - `https://cheumbu.github.io/toilet-nav/privacy.html` — privacy policy (needed for the Even Hub listing)
   - `https://cheumbu.github.io/toilet-nav/attribution.html` — data licenses
   - `https://cheumbu.github.io/toilet-nav/odbl/manifest.json`, `/public-seoul/manifest.json`, `/roads/kr/manifest.json`
   - Response header `Access-Control-Allow-Origin: *` (GitHub Pages sends it) — required by the Even Hub WebView.
4. `ci.yml` runs on every push/PR: Python tests, layer-separation check, repo audit, app type-check/tests/build.

Notes:
- A custom Actions workflow is used on purpose: the built-in Jekyll Pages pipeline is limited to 10 builds per hour,
  while an uploaded artifact (a few MB) deploys quickly. Re-deploys happen only when `site/**` changes.
- Pages caches files for 10 minutes (`max-age=600`); pack file names embed a content hash, so updates never collide.
- Site size is ~17.4 MB (odbl 13.8 MB, public-seoul 0.17 MB, roads 3.4 MB) against the 1 GB Pages site limit.

## 5. jsDelivr fallback mirror (optional but recommended)

The app falls back to `https://cdn.jsdelivr.net/gh/Cheumbu/toilet-nav@data-2026.12.27.4/…` when GitHub Pages fails.
jsDelivr serves the repository content at the tag path, so the tag's **root** must be the contents of `site/`
(`odbl/`, `public-seoul/`, `roads/`), not `site/…`. Create an orphan tag whose tree is the `site` subtree:

```bash
TAG=data-2026.12.27.4
git tag -a "$TAG" -m "Data $TAG" "$(git commit-tree "$(git rev-parse main:site)" -m "Data $TAG")"
git push origin "$TAG"
```

**Never overwrite a published data tag** (`data-2026.12.27.1` stays immutable; jsDelivr caches it for a year).
Publish new data as a new tag (`data-2026.12.27.4`, …) and update `DATA_TAG` in `app/src/config.ts`
(`scripts/configure_owner.py --data-tag <tag>`) before rebuilding the app.

Check `https://cdn.jsdelivr.net/gh/Cheumbu/toilet-nav@data-2026.12.27.4/odbl/manifest.json` and `…@data-2026.12.27.4/roads/regions/manifest.json` (HTTP 200, `access-control-allow-origin: *`; `data-2026.12.27.1`, `…2` and `…3` keep serving their data). The global spatial index is `odbl/geoindex.<sha12>.json.gz` (file name in `manifest.geoindex.file`) and is rebuilt with `python3 scripts/gen_geoindex.py --version <data version>`.
The same tag is a convenient archive of the exact published data. If `DATA_TAG` in `app/src/config.ts` differs, re-run
`configure_owner.py --data-tag <tag>` and rebuild the app.

## 6. Even Hub package and Beta build

```bash
# install the CLI once (or use npx @evenrealities/evenhub-cli)
npm install -g @evenrealities/evenhub-cli
bash scripts/build_ehpk.sh        # npm ci + npm run build (G2 build, no MapLibre) + evenhub pack app.json dist --sdk-ver 0.0.16
```

The script puts the package in `build/toilet-nav-v<version>.ehpk` (0.2.0 → `build/toilet-nav-v0.2.0.ehpk`) and prints the CLI
output. It does **not** contact any server (`--sdk-ver 0.0.16` uses the CLI's bundled SDK map; `--check` is not used).

Upload and promote (one-time, by a person):

1. Sign in at `https://hub.evenrealities.com/hub` → **Upload package** → choose the `.ehpk` → app name, tagline, icon
   → **Create project** (or `evenhub login` then `evenhub create build/toilet-nav-v0.2.0.ehpk`).
2. The first build lands as a **Private** build. On the project's **Builds** tab click the `Private` tag → `Beta` →
   **Promote to Beta** (or `evenhub promote <version> --to beta`). Each app has one beta slot; promoting replaces it.
3. **Testing group** tab → invite testers → they must accept the invitation and show `Active` before installing.
4. Public review/publishing happens in the portal; released public builds are immutable (fix-forward).
5. On the phone: Even Realities App → Even Hub → Private/Beta builds → install → open the app → grant location → test.

## 7. Pre-release checklist (confirm before pressing publish)

- [x] `Cheumbu` chosen and `configure_owner.py --check` reports 0 placeholders.
- [x] Seoul KOGL notice: years, departments, dataset names and URLs confirmed on the original pages (2026-12-27) and
      applied to `ATTRIBUTION.md`, `site/attribution.html`, `src/toiletnav/layers.py` and `public-seoul/manifest.json`
      (`2026.12.27.2`).
- [x] Data `2026.12.27.2` published: 9 source-typo coordinates excluded by the coordinate gate, `kr` bbox clean.
- [ ] Pages is live, `privacy.html` and `attribution.html` return 200, manifests return 200 with CORS `*` (both Pages and the
      `data-2026.12.27.3` and `data-2026.12.27.4` jsDelivr tags).
- [ ] Even Hub checklist items in [`EVEN_HUB_SUBMISSION_CHECKLIST.md`](EVEN_HUB_SUBMISSION_CHECKLIST.md) all pass on a
      real G2 device (lock screen 5 minutes, root double-tap exit, permission denial path, sketch image).
- [ ] `ci.yml` is green on the pushed `main`.

## 8. What is deliberately NOT used

- No Cloudflare R2 / Workers / D1 / Cron — static hosting is enough at this size and keeps the project at $0.
- No paid map APIs (Google, Kakao, Naver); no Refuge Restrooms (unknown license).
- No server-side accounts, analytics or location storage.
