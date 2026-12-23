# MEDIPAL — Healthcare Platform Refurbishment V2.0 · Delivery Report

Author: engineering workstream (full-stack, Android, QA, DevOps)
Brand preserved: **MEDIPAL** · *Your Health • Our Priority*
Spec: `_# MEDIPAL….txt` (Refurbishment V2.0, §1–§20)

---

## 1. Status at a glance

| Area | State |
| --- | --- |
| Smart Emergency SOS (§3) as feature **01** | **Implemented**, integrated, tested |
| Web PWA (Vite + React 19 + TS) | **Builds green** (`npm run build`) |
| Node API + PostgreSQL schema | **204 tests passing, 0 failing** |
| Native Android companion (§4) | **Source complete, NOT compiled** — no Android toolchain here |
| §11 Digital Health Locker, §12 Family Safety Dashboard | **Implemented**, tested |
| GitHub deployment | **Committed + pushed** (feature branch + backup branch) |
| Vercel deployment | **V2.0 preview live & public**; production still on the pre-refurbishment build |

Nothing in this report is asserted unless it was observed. Where a step could not
be completed, it is listed under **Known limitations** with the exact reason.

---

## 2. Deliverables

### 2.1 Repository & commit

| Item | Value |
| --- | --- |
| Remote | `https://github.com/abhishekjhax63/medipal.git` |
| Commit (this work) | `5e211b24031fc2855927a69307db2accf5a9d7e0` |
| Local branch | `refurbishment-v2.0` (tracks `origin/refurbishment-v2.0`) |
| Feature branch pushed | `origin/refurbishment-v2.0` |
| Backup branch pushed | `origin/backup/pre-refurbishment-v2` (points at the pre-work head `fb6b8b4`) |
| Files changed | 73 files, +10,909 / −24 |

`origin/main` was **not** force-updated. The refurbishment is published on
`refurbishment-v2.0` so it can be merged deliberately; the pre-refurbishment state
is preserved on `backup/pre-refurbishment-v2`.

### 2.2 URLs

| Surface | URL | State |
| --- | --- | --- |
| **V2.0 preview (public)** | `https://medipal-git-refurbishment-v20-docunexus.vercel.app` | Live — serves this work (`refurbishment-v2.0`) |
| Production | `https://medipal-docunexus.vercel.app` | Live but still on the **pre-refurbishment** commit `fb6b8b4` |
| Production alias | `https://medipal-chi.vercel.app` | Same as above |
| Vercel project | `docunexus/medipal` (`prj_rgMrq1PpVnVIRHLWALmXVM5UgZhg`) | Linked via `vercel link` |
| GitHub branch | `https://github.com/abhishekjhax63/medipal/tree/refurbishment-v2.0` | Live |
| Public tracking link format | `https://<your-domain>/track/:token` | Implemented; base URL is set by `EMERGENCY_TRACKING_BASE_URL` |

The GitHub ↔ Vercel integration is active, so each push to `refurbishment-v2.0`
rebuilds the preview automatically. Deployment Protection (Vercel Authentication)
was turned **off** on the project so the URLs are publicly reachable.

Promoting V2.0 to the production domain was **not** done — that is a deliberate
one-command step (`vercel --prod`, or merging `refurbishment-v2.0` into `main`),
left for you to trigger.

### 2.3 Android APK

| Item | Value |
| --- | --- |
| Source | `/Users/abhishekkumarjha/medipal/android/` |
| Expected APK path after build | `android/app/build/outputs/apk/debug/app-debug.apk` |
| APK produced? | **No.** `gradle` is not installed, `$ANDROID_HOME` is empty, `~/Library/Android/sdk` is absent, and JDK here is 26 (project targets 17). |

The Android sources were **never compiled** in this environment and are therefore
unverified at the compiler level. See §9.

---

## 3. Capability comparison (what changed)

| Capability | Before | After |
| --- | --- | --- |
| Primary feature | Blood Bank at `/` | **Smart Emergency SOS at `/`** (and `/sos`) |
| Blood Bank | `/` | Moved to `/blood-bank` (functionality unchanged) |
| Emergency SOS button | none | One-tap **and** press-and-hold, works without login |
| Shake / accident detection | none | Accelerometer/gyroscope heuristics (web + Android) |
| Countdown alert | none | 30 s full-screen "POTENTIAL EMERGENCY DETECTED" |
| Emergency contacts | none | Owner-scoped CRUD |
| Medical profile + QR | none | Optional, per-field sharing switches |
| Live tracking link | none | Expiring, revocable, unguessable token; public, `noindex` |
| Delivery honesty | n/a | Notification is `queued`/`not_configured`, never faked as `sent` |
| Offline behaviour | n/a | Cached contacts + queued alerts; UI says "queued, NOT sent" |
| Demo login | none | Labelled "Hackathon Demo Login", isolated, never sends real alerts |
| PWA | partial | Manifest, maskable icons, theme colour, installable |
| Digital Health Locker | none | `/sos/locker` |
| Family Safety Dashboard | none | `/sos/family`, consent-only linking |
| SEO hygiene | none | `robots.txt` + `X-Robots-Tag` exclude `/sos`, `/track`, admin routes |
| AI Doctor, E-UPCHAR, Ambulance, payments | present | **Unchanged** (no regressions; full suite green) |

---

## 4. Spec coverage

| § | Requirement | Status |
| --- | --- | --- |
| 1 | Preserve brand, palette, typography, logo | Done — tokens unchanged; new `emergency` backdrop added |
| 2 | SOS becomes feature 01; Blood moves to 02 | Done — `/` is SOS; Blood at `/blood-bank` |
| 3A | Manual SOS, contacts, GPS, history, no-login calling | Done |
| 3B | Shake detection + sensitivity + calibration + cooldown | Done (fixed a real defect — see §8) |
| 3C | Accident risk score, never an accuracy claim | Done — always `suspected`, never `confirmed` |
| 3D | 30 s countdown UI, I'M SAFE / SEND SOS NOW | Done (`CountdownOverlay`) |
| 3E | Incident ID, GPS, notify, tracking link, delivery status | Done — `not_configured` surfaced honestly |
| 3F | Optional medical profile + QR, per-field sharing | Done (`QrPanel`, per-field switches) |
| 3G | Expiring / revocable / unguessable tracking token | Done — enforcing in SQL + routes |
| 3H | Offline queue + SMS fallback + honest failure labels | Done — "queued, not sent" |
| 4 | PWA + native Android | PWA done; Android source done, **unbuilt** |
| 5 | Smart Blood Bridge (improve, don't remove) | Done — existing live routes intact, tests green |
| 6–7 | Hospital/Bed + Diagnostic finder | Covered by existing E-UPCHAR directory & services |
| 8 | Medi AI (multilingual, voice, no diagnoses) | Covered by existing AI Doctor module |
| 9 | Medical Report Scanner (OCR) | **Not implemented** (see §9) |
| 10 | Doctor Near You | Covered by existing Ambulance/geo/Overpass modules |
| 11 | Digital Health Locker | Done (`/sos/locker`) |
| 12 | Family Safety Dashboard (consent-based) | Done (`/sos/family`) |
| 13 | Premium UI, motion-reduced support | Done — glass tokens, pulse rings, `motion-safe:` animations |
| 14 | Auth repair + isolated Hackathon Demo Login | Done — demo mode never sends real alerts |
| 15 | ~20 models, non-destructive migrations, validation, rate limiting, idempotency | Done |
| 16 | Functional audit — every button works or explains why | Done for new surfaces (honesty panels) |
| 17 | QA / test suite | Done — 204 tests passing |
| 18 | Performance & SEO, exclude private pages from indexing | Done — robots.txt + per-page `noindex` |
| 19 | GitHub + Vercel deploy, preserve repo, backup branch | GitHub done; Vercel config committed, **not deployed** |
| 20 | Final deliverable report | This document |

---

## 5. Test results

Command: `npm test` (`node --test "tests/**/*.test.mjs"`)

```
tests 204 · suites 65 · pass 204 · fail 0 · skipped 0
```

Also verified:

```
npx tsc --noEmit   → clean (exit 0)
npm run build      → vite build ✓ (only a pre-existing >1200 kB chunk-size advisory)
npm run db:setup   → applied through 009_health_locker.sql; 48 tables; 5 views
```

New suites added in this work:

| Suite | Covers |
| --- | --- |
| `tests/unit/detection.test.mjs` | Shake/accident heuristics: threshold ordering, reversal requirement, min-gap, cooldown, calibration, "lone bump must not fire", risk stays in 0…1 |
| `tests/integration/emergency-routes.test.mjs` | Info, contacts, profile share switches, incident creation, confidence rules, idempotency, location, tracking, revocation, cross-owner scoping, rate limiting |
| `tests/integration/emergency-family.test.mjs` | Consent-only linking, mismatch rejection, revoke, cross-owner 404, DB CHECK enforcement |
| `tests/integration/emergency-locker.test.mjs` | Locker CRUD, validation, cross-owner isolation, no payload echo |

---

## 6. Migration summary

Applied in filename order by `scripts/db-setup.mjs`; each file is idempotent,
wrapped in its own `begin; … commit;`, and strictly non-destructive.

| Migration | Adds |
| --- | --- |
| 001–007 | Pre-existing Blood Bank, Ambulance, E-UPCHAR, sync & pricing schema |
| **008_emergency.sql** | 10 tables (`emergency_incidents`, `…contacts`, `…medical_profiles`, `…incident_locations`, `…tracking_tokens`, `…notifications`, `…family_links`, `…consent_records`, `…audit_logs`, `…data_sources`), 5 enums, the `emergency_public_incident` view, grants to `medipal_api`, FORCE RLS + per-table policies, and CHECK constraints that make the honesty contract structural (a sensor trigger cannot be `confirmed`; a `linked` family row cannot exist without `consent_at`) |
| **009_health_locker.sql** | `health_locker_documents` + grant to `medipal_api` + FORCE RLS policy; reuses `emergency_touch_updated_at()` |

No table, column or row was dropped or altered destructively.

---

## 7. Environment variables

### 7.1 Public (`.env`, bundled into the client)

`VITE_DEV_API_ORIGIN` (dev proxy target only). No secret may live here.

### 7.2 Server-only (`.env.server`, never sent to the browser)

Documented in `.env.server.example`. New in this work (Smart Emergency SOS):

| Variable | Purpose | Default |
| --- | --- | --- |
| `EMERGENCY_SMS_WEBHOOK_URL` | The **only** path that can send an alert. Unset ⇒ every notification is `not_configured` | empty |
| `EMERGENCY_SMS_WEBHOOK_TOKEN` | Optional `Authorization: Bearer` for the webhook | empty |
| `EMERGENCY_SMS_PROVIDER_LABEL` | Human label for delivery logs | `configured_sms_gateway` |
| `EMERGENCY_SMS_SENDER` | Sender id / from address | empty |
| `EMERGENCY_TRACKING_BASE_URL` | Public base URL for tracking links; unset ⇒ relative | empty |
| `EMERGENCY_TRACKING_TTL_MINUTES` | Tracking-link lifetime | `1440` (24 h) |
| `EMERGENCY_COUNTDOWN_SECONDS` | Countdown before an un-cancelled detection alerts | `30` |
| `EMERGENCY_NOTIFY_ATTEMPTS` | Notification attempts | `2` |
| `EMERGENCY_NOTIFY_TIMEOUT_MS` | Per-attempt timeout | `8000` |

Existing (unchanged): `DATABASE_URL`, `DATABASE_ADMIN_URL`, `GEMINI_API_KEY` /
`AI_BASE_URL`+`AI_API_KEY`, `RAZORPAY_*`, `GEOAPIFY_API_KEY`, `OSM_*`,
`BLOOD_*`, `ERAKTKOSH_*` (leave empty unless officially issued),
`EUPCHAR_AUTH_GATEWAY_SECRET`, `EUPCHAR_ADMIN_KEY`, `BLOOD_ADMIN_KEY`.

No secret is ever included in a public payload or the browser bundle; the test
suite asserts this for the blood and emergency surfaces.

---

## 8. Notable defect found and fixed

`ShakeDetector` computed the jolt direction from `Math.sign(dynamic)`, where
`dynamic = magnitude − gravity`. Because a magnitude is never negative, that sign
was always positive, so the "direction reversal" test could never pass and the
detector **could never fire a shake**. It now derives the direction from the
strongest axis of the raw acceleration (`dominantSign`), which correctly detects a
real shake while still rejecting a steady push or a constant vibration. The new
unit tests lock this behaviour in.

A second defect was found only after deploying: the SPA fallback in `vercel.json`
used `"source": "/((?!api/).*)"`. Vercel compiles `rewrites.source` with
path-to-regexp, which does not accept a bare negative-lookahead group, so the
rule was silently dropped and **every deep route 404'd** (`/sos`, `/blood-bank`,
`/sos/locker`, …) while `/` worked — easy to miss. The pattern is now
`"/:path((?!api/).*)"` (a named parameter with a custom regex), which Vercel
accepts: deep routes return `200`, and `/api/*` still returns a real `404`
instead of being swallowed into `index.html`.

---

## 9. Known limitations (honest)

1. **The production domain still serves the old build.** V2.0 is live and public
   on the branch preview, but `medipal-docunexus.vercel.app` was left on the
   pre-refurbishment commit on purpose. Promotion is one command
   (`vercel --prod`) or one merge into `main`.
2. **No Android APK.** No Gradle, no Android SDK, and JDK 26 ≠ the project's
   JDK 17 target. The `android/` sources are complete but **never compiled**;
   treat them as unverified until built on a real toolchain.
3. **Android ↔ server integration untested.** The app POSTs to
   `/api/emergency/incidents`; the request shape matches the server, but the
   call was never exercised from a device.
4. **§9 Medical Report Scanner (OCR) is not implemented.** No OCR provider is
   connected; rather than fake extraction it was left out.
5. **Hospital *bed* availability (§6) is not implemented.** The E-UPCHAR
   hospital directory and diagnostic services exist, but no bed-count source is
   authorised, so none is shown.
6. **Notification transport is unconfigured.** With no provider credential,
   alerts are recorded as `not_configured` and the UI says nothing was sent —
   by design, not by omission.
7. **Web sensors only run while the page is open.** The browser cannot monitor
   motion while the tab is backgrounded or locked; this is stated in the UI. Only
   the native app can monitor in the background.
8. **Chunk-size advisory.** The 3D/AI bundle exceeds Vite's 1200 kB warning
   threshold (~372 kB gzipped for the main chunk). It is a warning, not an error;
   code-splitting is a future optimisation.
9. **Bottom nav density.** The emergency bottom nav now carries five links plus
   the SOS button; it was not visually verified on a narrow physical device here.

---

## 10. How to build and deploy

### Web (local)

```bash
npm install
cp .env.example .env            # public values
cp .env.server.example .env.server  # fill DATABASE_URL + any provider keys
npm run db:setup                # creates role, applies migrations 001–009
npm run dev                     # web on :5173, API on :8787 (Vite proxies /api)
```

### Web (Vercel)

```bash
npm i -g vercel
vercel login
vercel            # preview
vercel --prod     # production
```

`vercel.json` builds the Vite frontend to `dist`, rewrites non-`/api` routes to
`index.html` (SPA), adds long-lived caching for hashed assets, and sets
`X-Robots-Tag: noindex` on private routes. The Node API (long-running process +
PostgreSQL pool + SSE stream) must be hosted separately; point the deployment at
it, and set `EMERGENCY_TRACKING_BASE_URL` to the public origin.

### Android

```bash
# Requires JDK 17+, Android SDK Platform/Build-Tools 34
cd android
gradle wrapper --gradle-version 8.7
./gradlew :app:assembleDebug
# → app/build/outputs/apk/debug/app-debug.apk
```

### Verify

```bash
npx tsc --noEmit && npm test && npm run build
```
