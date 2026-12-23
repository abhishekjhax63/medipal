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
| Node API + PostgreSQL schema | **281 tests passing, 0 failing** |
| Native Android companion (§4) | **Source complete, NOT compiled** — no Android toolchain here |
| §11 Digital Health Locker, §12 Family Safety Dashboard | **Implemented**, tested |
| Medi Voice — global AI voice assistant (§1–§10 of the voice spec) | **Implemented**, tested; see §11 of this report |
| GitHub deployment | **Committed + pushed** (feature branch + backup branch) |
| Vercel deployment | **Production promoted** to the V2.0 + Medi Voice build, **including the `/api/*` backend** (§11) |
| Vercel API (`server/` hosted as a serverless function) | **Live and verified** — Medi Voice, AI Doctor and facility search answer in production (§11.4) |

Nothing in this report is asserted unless it was observed. Where a step could not
be completed, it is listed under **Known limitations** with the exact reason.

---

## 2. Deliverables

### 2.1 Repository & commit

| Item | Value |
| --- | --- |
| Remote | `https://github.com/abhishekjhax63/medipal.git` |
| Commit (this work) | `5e211b24031fc2855927a69307db2accf5a9d7e0` |
| Latest code commits (this work) | `db61de2` — API hosted on Vercel · `9536e69` — multi-segment `/api` rewrite committed |
| API-hosting commit | `db61de2` — *Host the API on Vercel by reusing the one router instead of reimplementing it* (11 files, +483 / −366) |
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
| **Production (stable alias)** | `https://medipal-chi.vercel.app` | Serves the `db61de2` deployment |
| Deployment URL (immutable) | `https://medipal-lpxki7dqu-docunexus.vercel.app` | The promoted deployment, **curl-verified** incl. `/api/*` |
| Branch preview | `https://medipal-git-refurbishment-v20-docunexus.vercel.app` | Live — rebuilt from `refurbishment-v2.0` |
| Vercel project | `docunexus/medipal` (`prj_rgMrq1PpVnVIRHLWALmXVM5UgZhg`) | Linked via `vercel link` |
| GitHub branch | `https://github.com/abhishekjhax63/medipal/tree/refurbishment-v2.0` | Live |
| Public tracking link format | `https://<your-domain>/track/:token` | Implemented; base URL is set by `EMERGENCY_TRACKING_BASE_URL` |

The GitHub ↔ Vercel integration is active, so each push to `refurbishment-v2.0`
rebuilds the preview automatically. Deployment Protection (Vercel Authentication)
was turned **off** on the project so the URLs are publicly reachable.

Production was promoted on 2026-12-23 with `vercel --prod`. Two production
deployments were made in this increment: the first (`medipal-44tnfyhcz-…`)
served the frontend and a single-segment `/api/*`, and the second
(`medipal-lpxki7dqu-…`) added the multi-segment rewrite (`9536e69`, on top of the
API-hosting commit `db61de2`) that makes the whole API reachable. The live
production URL and the `/api/*` surface were then curl-verified (§11.4).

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
| 19 | GitHub + Vercel deploy, preserve repo, backup branch | Done — GitHub pushed and Vercel live, **frontend and `/api/*` backend** |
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

1. **The Vercel deployment hosts the API, but no database is attached.** As of
   `db61de2` the whole `/api/*` surface is served on Vercel by a serverless
   function (`api/[...path].mjs`) that reuses the same router as the local server,
   so Medi Voice, the AI Doctor and OpenStreetMap facility search all answer in
   production (§11.4). What is *not* attached is a `DATABASE_URL`: the supplied
   Vercel token cannot provision a Marketplace Postgres (it is project/team
   scoped — `vercel integration list` returns *"Team not found."*). Every route
   that needs the database therefore reports `not_configured` (`GET
   /api/blood/sources` returns **503 `DB_NOT_CONFIGURED`**) rather than 404ing or
   inventing data. Setting `DATABASE_URL` on the project is the one remaining step
   to light up the DB-backed modules (Blood, Ambulance, E-UPCHAR, Emergency,
   Locker, Family).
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
`X-Robots-Tag: noindex` on private routes. The `/api/*` surface is deployed too,
as a serverless function: `api/[...path].mjs` wraps the same `handleApi` router
that `server/index.mjs` uses, so the hosted and local deployments cannot drift.
Two `vercel.json` details are load-bearing and should not be removed:

- `"functions": { "api/**/*.mjs": { "maxDuration": 60 } }` — the ceiling for the
  AI/voice routes, which stream.
- the rewrite `{ "source": "/api/:path*", "destination": "/api/[...path]" }` —
  without it Vercel compiles `[...path].mjs` as a **single** path segment and
  every multi-segment `/api/*` path (e.g. `/api/voice/info`) 404s.

Set `GEMINI_API_KEY` (type *sensitive*) and `AI_MODEL` for all environments, and
`DATABASE_URL` for the DB-backed modules; in production there is no `.env.server`,
so readiness comes purely from the project's environment variables. Point the
deployment at the API origin and set `EMERGENCY_TRACKING_BASE_URL` to the public
origin.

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

---

## 11. Medi Voice — global AI voice assistant (implemented 2026-12-23)

A later increment on top of V2.0, specified by the *MEDIPAL — Global AI Voice
Assistant & AI Doctor Voice Upgrade* brief (§1–§10 of that document). It is
addressed to that brief's section numbers below. MEDIPAL's name, logo, theme,
tagline, database, existing features and deployment configuration are unchanged.

| Item | Value |
| --- | --- |
| Implementation commit | `4c0f75b` — *Add Medi Voice: Gemini-powered global voice assistant and AI Doctor voice mode* |
| Follow-up commit | `31de5e4` — *Keep local secret env files off Vercel build machines* (adds `.vercelignore`) |
| API-hosting commit | `db61de2` — *Host the API on Vercel by reusing the one router instead of reimplementing it* |
| Multi-segment rewrite commit | `9536e69` — *Commit the Vercel rewrite that makes multi-segment /api routes reachable* |
| Branch | `refurbishment-v2.0` (pushed) |
| New tests | **77**, in 3 files; suite total now **281 passing, 0 failing** |
| Production | `https://medipal-lpxki7dqu-docunexus.vercel.app` (alias `https://medipal-chi.vercel.app`) — API live |

### 11.1 What was built

- **§1 Global assistant.** `<VoiceAssistant />` is mounted in `App.tsx` outside
  the animated route container, so the floating microphone button is present on
  every page and never unmounts mid-conversation. Tap-to-talk, live transcripts,
  text-input fallback, follow-ups, and an interrupt control.
- **§2 Provider integration.** `server/voice.mjs` calls the provider server-side
  with the key from the environment and streams the reply as Server-Sent Events
  with a 120 s shared deadline and a 15 s keep-alive heartbeat. `GEMINI_API_KEY`
  is read only by `server/`, never reaches the browser, and `GET /api/voice/info`
  returns a manifest that deliberately contains **no** provider, model, endpoint
  or key (asserted by a test).
  - **Deliberate, documented deviation:** the call uses Gemini's documented
    **OpenAI-compatible surface** rather than the native SDK, and the server
    reports `liveAudio: false`. The brief's "Gemini Live API where supported" is
    therefore reported as *not* supported here instead of being claimed.
- **§3 Action execution, not a chatbot.** The Voice Action Registry is split on
  purpose: **the server owns the tool schemas** (`server/voice/tools.mjs`) and the
  **client owns the handlers** (`src/voice/registry.ts`). `/api/voice/turn`
  returns the requested tool call and stops; the client executes it against the
  real router/context and posts the result back as a `tool` message. All 20 named
  tools exist: `navigate_to_page`, `open_emergency_sos`,
  `start_emergency_monitoring`, `stop_emergency_monitoring`,
  `find_nearby_hospitals`, `search_blood_donors`, `search_blood_banks`,
  `create_blood_request`, `search_diagnostic_tests`, `find_doctors`,
  `open_ai_doctor`, `open_medical_reports`, `share_emergency_location`,
  `manage_emergency_contacts`, `request_appointment`, `change_language`,
  `read_notifications`, `open_family_dashboard`, `go_back`, `go_home`.
  `navigate_to_page.path` is a closed `enum`, so the model cannot navigate off
  the sanctioned routes; `find_nearby_hospitals` and the blood tools call the
  real facility/blood APIs and render whatever the backend actually returns.
- **§4 Multi-step commands.** One user turn may chain up to 3 tool rounds,
  carrying conversation history (capped at 24 messages) so a follow-up such as
  "MRI kahan hota hai" still knows the location from the previous turn. Anything
  in `SENSITIVE_TOOLS` is held behind an on-screen confirmation.
- **§5 Emergencies.** `src/voice/emergencyIntent.ts` matches clear emergency
  phrases in English, Hindi and Hinglish **on the device, before any network
  call**, so it works with the provider unreachable or unconfigured. The SOS
  screen cannot be opened into a silent alert: it only ever opens the existing
  confirmation countdown, and the reply text never claims a dispatch.
- **§6 AI Doctor.** The existing module was upgraded, not duplicated: a *Start
  Voice Consultation* button opens a full-screen `VoiceConsultation` layer with
  live transcripts, mute/unmute, an end control and a conversation summary. The
  `open_ai_doctor` tool deep-links with `?topic=`, which opens the consultation
  pointed at the subject the user asked about. The AI Doctor's existing
  non-diagnosis and "not a licensed doctor" rules are inherited unchanged.
- **§7 UI.** White / soft-pink / deep-red theme preserved. Animated orb,
  glassmorphism panel, liquid waveform driven by **real** microphone amplitude,
  a mobile bottom sheet, and nine states (ready, listening, understanding,
  processing, executing, speaking, permission_required, offline, error) driven by
  actual microphone/stream/speech events — not by a timer.
- **§8 Wake word.** Web: active-session recognition only, reported as
  `wakeWord: "tap_to_talk"`; the app does **not** claim a browser can hear a wake
  word while closed or while the phone is locked. Android: `MediVoiceWake.kt`,
  foreground-only and toggle-gated, released on backgrounding, using the platform
  recogniser, with a just-in-time `RECORD_AUDIO` request.
- **§9 Privacy.** Explicit microphone consent; authenticated, user-scoped tool
  execution via the app's own context; server-side validation
  (`normaliseVoiceMessages` rejects a payload with no user turn, drops orphan and
  unknown tool results, and re-encodes malformed arguments to `{}`); rate limiting
  (40 turns / 5 min); conversation deletion; **no raw audio is stored or
  transmitted**; only the current path, language and area label are sent as
  context. Pasted instructions are treated as a user turn only, so injected text
  cannot by itself trigger an action — every action still runs through the
  registry's own validation and confirmation gate.
- **Android `RECORD_AUDIO`** is requested only when the user switches the wake
  word on; every other feature works with it denied.

### 11.2 Tested voice commands (automated)

`tests/unit/voice-emergency.test.mjs` — matched as emergencies, in all three
languages: *"help me"*, *"emergency help"*, *"call an ambulance"*, *"I met with
an accident"*, *"mujhe madad chahiye"*, *"ambulance chahiye"*, *"mera accident ho
gaya"*, *"seene mein dard, ambulance bulao"*, *"emergency contacts ko alert
karo"*, *"खून बह रहा है"*, *"मदद चाहिए तुरंत"*. `"I am feeling unwell"` stays
quiet on its own but fires with *"…, please help me now"*.

Deliberately **not** treated as emergencies: *"Hospital dikhao"*, *"Find a
doctor"*, *"Mujhe O negative blood chahiye"*, *"MRI kahan hota hai"*, *"Blood bank
kahan hai"*, *"Help me find a hospital"*, *"help me book an appointment"*, and
empty/whitespace input.

`tests/unit/voice-registry.test.mjs` pins the client vocabulary to the server's
tool schemas (names, order, routes, blood groups, sensitive set) so the two can
never drift, and asserts that navigation cannot escape the app.

`tests/integration/voice-routes.test.mjs` exercises the HTTP surface with no
provider configured (the state of a fresh deployment): `configured: false`,
`VOICE_NOT_CONFIGURED` returned **before** any SSE frame, no provider/model/key
leak, and the client told that emergency commands still work.

**Not machine-tested here (no browser, microphone or phone in this environment):**
live Hindi/Hinglish speech recognition accuracy, the visual states, the Android
wake word, and iOS/Android in-browser behaviour. These are listed in §11.5.

### 11.3 How to run the assistant

Already configured in this workspace (`.env.server` holds `GEMINI_API_KEY` and
`AI_MODEL=gemini-flash-lite-latest`). On a fresh machine:

```bash
cp .env.server.example .env.server
# set GEMINI_API_KEY=<your key from https://aistudio.google.com/apikey>
npm run dev            # web :5173 + API :8787; GET /api/health shows voiceAssistant
```

`GET /api/health` reports `voiceAssistant: "live"` once `GEMINI_API_KEY` (or
`AI_BASE_URL` + `AI_API_KEY`) is set, and `"not_configured"` otherwise. With no
key the assistant says so and still handles emergency commands.

### 11.4 Deployment & environment

**Provider: switched to Gemini on 2026-12-23 and verified live.**

`server/env.mjs` gives `AI_BASE_URL` priority over `GEMINI_API_KEY`, so adding a
key alone would have changed *nothing*: the previous third-party gateway
(`https://api.bluesminds.com/v1`) was still winning. `.env.server` was therefore
changed to activate Gemini, with the old gateway kept as commented lines for a
one-step rollback.

Everything below was measured against the supplied key, not assumed:

| Check | Result |
| --- | --- |
| Key accepted by `GET /v1beta/openai/models` | 200 |
| **Model choice** | Several `flash` ids are thinking models here: `gemini-3.5-flash` **26.5 s**, `gemini-3.6-flash` **12.4 s**, and both returned `finish_reason:"length"` with **no tool call** — which would silently break voice actions. `gemini-flash-lite-latest` answered in **6.3 s** with a correct tool call, so it is now the default (`GEMINI_DEFAULT_MODEL` and `.env.server.example` were updated to match). |
| Streaming text | `Namaste, aap kaun ho?` → Hinglish deltas, then a `done` frame |
| Streaming tool call | *"Mujhe Patna mein O negative blood chahiye"* → `search_blood_donors({"area":"Patna","bloodGroup":"O-"})` — exactly the brief's §3 example |
| Image input | Red 1×1 PNG described as `"Red"`, so `AI_SUPPORTS_IMAGES=true` still holds |
| `GET /api/health` | `ai: "live"`, `voiceAssistant: "live"` |
| `GET /api/voice/info` | `configured: true`, all 20 tools |
| `POST /api/ai/chat` (AI Doctor) | streams Hinglish |
| Key in the client bundle | **absent** — `dist/` was scanned for the key, the key prefix, the endpoint and `GEMINI_API_KEY`; none appear |

**Vercel.** `GEMINI_API_KEY` (type `sensitive` — never readable, not even by
`vercel env pull`) and `AI_MODEL` are set for **production, preview and
development**. Until `db61de2` these were inert, because a Vite build produced
static files only and every `/api/*` path 404'd. The API is now **hosted on
Vercel** as well, so the key is live in production.

How it is hosted, in three moves:

1. **One router, two hosts.** The entire `/api/*` surface was extracted from
   `server/index.mjs` into `server/app.mjs` as `handleApi(request, response,
   url)`. `server/index.mjs` now *only* binds a port and serves `dist/`; a new
   `api/[...path].mjs` is the Vercel entry point — no listener, no static files,
   no background scheduler, `maxDuration: 60`. Both hosts call the same router,
   so a hosted and a local deployment cannot drift. Any unrouted path returns an
   explicit `404 {"error":"Unknown API route."}`; nothing is invented.
2. **A multi-segment rewrite was required.** Vercel's `api/` builder compiles
   `[...path].mjs` into a **single-segment** route (`^/api/([^/]+)/?$`) and 404s
   anything deeper — `/api/health` worked while `/api/voice/info` did not. This
   was diagnosed by reading the generated `.vercel/output/config.json` from a
   local `vercel build --prod`, then fixed with the explicit rewrite
   `{ "source": "/api/:path*", "destination": "/api/[...path]" }`, committed as
   `9536e69`.
3. **Rate limiting survived the proxy.** Behind Vercel every request's
   `request.socket` is the proxy, which collapsed all visitors into one
   rate-limit bucket. A new `clientIp(request)` helper (`server/http.mjs`)
   prefers `x-forwarded-for` / `x-real-ip`, and every route module
   (`voice`, `ambulance`, `family`, `locker`, `emergency`, `blood/live-routes`)
   now keys its limiter on it. Forwarded headers are trusted *only* for
   throttling, never for an authorization decision.

**Verified against the live production deployment** (`https://medipal-lpxki7dqu-docunexus.vercel.app`,
`db61de2`):

| Check | Result |
| --- | --- |
| `GET /api/health` | `200` — `ai: "live"`, `voiceAssistant: "live"`, `facilityDirectory: "live"`, DB-backed entries `not_configured` |
| `GET /api/voice/info` | `200` — `configured: true`, all 20 tools, no key/model/endpoint leaked |
| `GET /api/ai/capabilities` | `200` — `{text:true, images:false, videoFrames:false}` |
| `POST /api/voice/turn` — *"Mujhe Patna mein O negative blood chahiye"* | `200` SSE: `{"type":"done","toolCalls":[{"name":"search_blood_donors","arguments":"{\"area\":\"Patna\",\"bloodGroup\":\"O-\"}"}],"elapsedMs":3282}` — a **real Gemini function call in ~3.3 s**, exactly the brief's §3 example |
| `GET /api/facilities/search?q=Patna&limit=3` | `200` — genuine OpenStreetMap results (`origin.formatted = "Patna, Patna Rural, Patna, Bihar, India"`, `source: "Nominatim (OpenStreetMap)"`) |
| `GET /api/blood/sources` | `503` `DB_NOT_CONFIGURED` — honest, because no `DATABASE_URL` is set on the project |
| `GET /api/definitely-not-real` | `404 {"error":"Unknown API route."}` |
| `GET /` | `200` HTML — the app shell |

So in production today: **Medi Voice, the AI Doctor, and hospital/facility search
are fully live**; the database-backed modules report `not_configured` rather than
pretending. The frontend routes `/`, `/ai-doctor`, `/blood-bank` and `/sos`
return `200`, and the served bundle contains the Medi Voice code (`Start Voice
Consultation`, `open_emergency_sos`, `mujhe madad chahiye`).

### 11.5 Remaining limitations for this increment

1. **The DB-backed modules have no database on Vercel.** The AI assistant itself
   is live (the API is hosted, §11.4). What is missing in production is a
   `DATABASE_URL`: the supplied Vercel token is project/team scoped and cannot
   provision a Marketplace Postgres, so Blood, Ambulance, E-UPCHAR, Emergency,
   Locker and Family routes report `not_configured`/`503` there. Setting
   `DATABASE_URL` is the one remaining step to light them up.
2. **`liveAudio: false`.** Real-time bidirectional audio is not implemented; the
   browser's own speech recognition and synthesis are the audio path, and the
   server reports this honestly rather than claiming Live API support. Note the
   key *does* have Live models available (`gemini-3.8-live`, `gemini-live-1`,
   `gemini-live-duplex-1`), so this is a build-not-done, not a key limitation.
3. **Android wake word is unverified.** `MediVoiceWake.kt` and
   `MediVoiceEmergency.kt` are complete source but were **never compiled** — no
   Gradle or Android SDK here (§9, limitation 2).
4. **High-risk phrases are still keyword-matched** by the local fallback. It is a
   deliberately conservative matcher (a weak phrase needs an urgency word or a
   second weak phrase), but it is not a classifier.
5. **Conversation history is in memory only.** Closing the tab clears it; nothing
   is persisted, and no transcript is stored server-side.
6. **`npm audit` on the Vercel build reported 5 advisories** (1 moderate, 2 high,
   2 critical) in the dependency tree. Not investigated in this increment.

---

## 12. Final production increment (spec §1–§18, "Final Production-Ready")

This section maps to the later, wider brief *MEDIPAL — Final Production-Ready
Healthcare Platform*. It reports only what was done and verified in this
increment; where a step needed a credential this environment does not hold, it is
stated plainly rather than claimed.

### 12.1 Commit & repository

| Item | Value |
| --- | --- |
| Commit (this increment) | `277381e` — *Complete the final feature set and ship a smaller, installable bundle* |
| Branch | `refurbishment-v2.0` — **pushed** to `origin` (`b6ca0a4..277381e`) |
| Remote | `https://github.com/abhishekjhax63/medipal.git` |
| Diff | 30 files, +6,911 / −93 |
| Effect on Vercel | Each push to `refurbishment-v2.0` triggers an automatic preview rebuild via the GitHub ↔ Vercel integration |

### 12.2 What this increment added

| Change | Spec | Evidence |
| --- | --- | --- |
| Smart Hospital & Bed Finder — public finder + operator console with real OSM facilities and verified provider bed reports (honest "call to confirm") | §3, §6 | routes `/hospital-beds`, `/hospital-beds/console`; `server/beds.mjs`; tests |
| AI Scanner — one page, four tools (medicine, prescription, report, skin) over the real camera/upload + Gemini multimodal, refusing to render an extraction when the model is unreachable | §6 | route `/scan`; `server/scan.mjs`; `tests/integration/healthcare-routes.test.mjs` |
| Emergency Health ID — private profile + scoped, expiring, revocable share links | §6 (Locker/ID) | routes `/health-id`, `/health-id/:token`; `server/health-id.mjs`; tests |
| Search radius options **2 / 5 / 10 / 25 / 50 km** and **automatic radius widening** when nothing is found nearby, informing the user at each step | §3 | `RADIUS_OPTIONS_KM`; `FacilityFinder` widening loop |
| Medi Voice handlers for the three new modules, restoring server↔client parity | §7 | `src/voice/registry.ts`; `voice-registry.test.mjs` green |
| Route-level code splitting + a conservative service worker (PWA install, offline shell, never caches `/api/*`) | §9, §14 | `src/App.tsx`, `public/sw.js`, `src/main.tsx` |

**Initial JavaScript reduced from 1,559.87 kB (415.93 kB gzip) to 486.66 kB
(146.85 kB gzip)** — ≈69 % smaller first load on a slow mobile connection. The
heavy 3D `AIScene` (984.55 kB) is now a separate chunk fetched only on the AI
Doctor route.

### 12.3 Status of the 12 core features

| # | Feature | Status |
| --- | --- | --- |
| 01 | Smart Emergency SOS | **Implemented** — one-tap + hold, sensor detection (web + Android source), 30 s countdown, offline queue, honest delivery states |
| 02 | Blood Bank | **Preserved** — live facility search + request workflow; live stock needs an authorized provider |
| 03 | Smart Hospital & Bed Finder | **Implemented this increment** — real OSM facilities; bed counts only from a verified provider, else "call to confirm" |
| 04 | AI Doctor | **Implemented** — Gemini text + voice consultation, non-diagnostic |
| 05 | AI Medicine Scanner | **Implemented this increment** |
| 06 | AI Prescription Scanner | **Implemented this increment** (structured extraction + uncertainty, no invention) |
| 07 | AI Medical Report Decoder | **Implemented this increment** (preserves original values / ranges) |
| 08 | AI Skin Health Assistant | **Implemented this increment** (non-diagnostic observations + urgent-care guidance) |
| 09 | Diagnostic & Test Finder | **Implemented** via the E-UPCHAR directory (real data, no invented tests) |
| 10 | Doctor Near You | **Implemented this increment** — real facilities; no fabricated rosters or ratings |
| 11 | Digital Health Locker & Emergency Health ID | **Implemented this increment** |
| 12 | Family Safety & Emergency Tracking | **Implemented** — consent-based linking + expiring tracking links |

### 12.4 Integration status (verified this increment only where stated)

| Area | Status |
| --- | --- |
| Live location engine | Centralised: browser Geolocation + server-side reverse geocoding; a denial falls back to manual city/district/PIN. A fixed city is **never** silently substituted. |
| Real healthcare data | OpenStreetMap (Nominatim + Overpass) — **live, no key required**. Blood stock, bed counts and diagnostic slots require an authorized provider; until one reports, the UI says "call to confirm" and shows nothing invented. |
| Gemini API | **Live** locally (`.env.server`); set on Vercel as a sensitive variable. `liveAudio: false` — audio uses the browser's own speech APIs. |
| Global Medi Voice | **Implemented** — 23 tools, closed-enum navigation, sensitive-action confirmations, on-device emergency fallback |
| AI Doctor voice | **Implemented** — full-screen consultation layer |
| Emergency SOS | **Implemented** — web now; Android companion is complete source but unbuilt |
| Database | Migrations **001–011** applied locally (`npm run db:setup`); on Vercel no `DATABASE_URL` is set, so DB-backed routes report `not_configured` |

### 12.5 Verification performed in this increment

```
npx tsc --noEmit   → clean (exit 0)
npm test           → tests 301 · pass 301 · fail 0 · skipped 0
npm run build      → vite build ✓  (main chunk 486.66 kB / 146.85 kB gzip)
npm run db:setup   → applied through 011_emergency_health_id.sql
```

Twenty of those tests are the new healthcare-route suite (`beds`, `scan`,
`health-id`), which asserts the honesty contract directly: a facility with nothing
reported is served with `confirmByPhone: true`; impossible counts are rejected; a
scan with no AI configured returns `AI_NOT_CONFIGURED` instead of an empty
extraction; a Health ID share withholds every unselected field and 410s once
revoked.

### 12.6 Deploy — what happened and what did not

- **Done:** the verified work is committed and **pushed** to `origin/refurbishment-v2.0` (§17 steps 11–12).
- **Blocked:** production **promotion** (`vercel --prod`) could not be run from this environment — the Vercel CLI reports *"Logged out."* and no `VERCEL_TOKEN` is present in the environment. The push relies on the project's GitHub integration to rebuild a **preview**; promoting it to the production alias requires a Vercel login.
- The existing production alias from the previous increment (`https://medipal-chi.vercel.app`) still serves commit `db61de2`; it will not include this increment until a promotion is run.

### 12.7 Remaining limitations for this increment

1. **No production promotion from here** (§17 step 13). Needs `vercel login` or a `VERCEL_TOKEN`; the push is done, promotion is the only outstanding step.
2. **No `DATABASE_URL` on Vercel** — DB-backed modules report `not_configured` there (unchanged from §9).
3. **Android sources still uncompiled** — no Gradle/Android SDK/JDK-17 here (§9).
4. **Physical-device mobile testing not performed** — no phone/browser in this environment; §16 device checks are unverified.
5. **UI-wide Hindi/English switching is not implemented.** Medi Voice answers and understands Hindi/Hinglish, and its language can be switched, but the page copy itself is English-only. A full i18n pass over ~40 pages was not attempted and is not claimed.
6. **Live availability feeds (blood stock, bed counts, diagnostic slots) remain provider-dependent**; without an authorized feed each module shows the honest fallback rather than fabricated numbers.

