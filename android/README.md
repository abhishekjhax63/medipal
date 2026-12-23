# MEDIPAL · Smart Emergency SOS — native Android companion

A native Kotlin Android app that ports the "Smart Emergency SOS" detection
heuristic from the web PWA (`src/services/emergency/detection.ts`) and talks to
the existing MEDIPAL emergency endpoint (`server/emergency.mjs`).

This directory is **fully self-contained**. It shares no Gradle state with the
rest of the repository and can be built on its own.

## Honesty contract (read this first)

This app **records an emergency and notifies the contacts you have chosen**. It:

- is **NOT** an emergency dispatch service and **cannot summon** police, an
  ambulance or a hospital;
- **never auto-dials**. The `112` / `108` buttons open your dialer pre-filled via
  an `ACTION_DIAL` `tel:` intent — only your own tap can place a call;
- **never claims** that a phone call was placed, that help was dispatched, or that
  a sensor event is a confirmed accident. A shake or an impact is only ever a
  **suspected** / **possible** event;
- shows a **30-second countdown** and requires confirmation. Tapping "I'M SAFE"
  cancels and sends nothing. If the countdown reaches zero it proceeds to record
  the emergency (matching the web client, where a non-cancelled countdown
  proceeds);
- when the server is unreachable, the emergency is **queued locally and reported
  as "NOT sent"** — never rendered as success. Only an HTTP 2xx reply from the
  server is treated as recorded.

## What it does

- **Monitoring** (`EmergencyMonitorService`) — a foreground service that samples
  the accelerometer (and gyroscope) and feeds the readings into the ported
  detector. It runs under a persistent "Emergency monitoring is ON" notification.
- **Detection** (`MotionDetector.kt`) — a faithful port of the web
  `ShakeDetector` and `AccidentDetector`:
  - *Shake*: a threshold on dynamic acceleration magnitude, plus several
    alternating-direction jolts inside a rolling window, plus a cooldown.
  - *Accident*: a risk score (0..1) built from an impact term, a preceding
    free-fall and an orientation change. The score is a **heuristic estimate, not
    an accuracy figure**, and a value above the threshold is still only
    `suspected`.
- **Countdown / confirmation** (`EmergencyAlertActivity`) — the full-screen
  "POTENTIAL EMERGENCY DETECTED" screen with "I'M SAFE" and "SEND SOS NOW".
- **Emergency API** (`EmergencyApi.kt`) — `POST /api/emergency/incidents` with
  `{ ownerRef, trigger, platform: "android", riskScore, location }`, using only
  `HttpURLConnection`. Allowed `trigger` values: `manual_button`, `shake_suspected`,
  `accident_suspected`, `demo`.
- **Optional wake word** (`MediVoiceWake.kt` + `MediVoiceEmergency.kt`) — say
  **"Hey MEDIPAL"** and then an emergency phrase ("help me", "mujhe madad
  chahiye", "ambulance chahiye", "mera accident ho gaya") to open the same
  countdown screen, tagged as a `manual_button` trigger. Everything here is
  deliberately conservative:
  - It listens **only while the main screen is open and the switch is on**. The
    microphone is released the instant the app leaves the foreground
    (`pause()` in `onStop`), so it **cannot listen in the background and cannot
    run while the phone is locked**.
  - It uses the platform's own `SpeechRecognizer` — no third-party wake-word
    engine and no bundled model. Depending on the device that recogniser may run
    on-device or against the recognition service the user configured. MEDIPAL
    **never receives, records or stores audio**.
  - It **never acts on its own**. It reports what it heard and the activity
    decides. A detected emergency only opens the confirmation countdown; nothing
    is sent until the user confirms.
  - Phrase matching (`MediVoiceEmergency.kt`) is a port of the web
    `src/voice/emergencyIntent.ts` matcher and runs **entirely on the device with
    no network call**, so "Mujhe madad chahiye" works even with the AI provider
    unreachable.
  - `RECORD_AUDIO` is requested **just in time**, only when the user switches the
    wake word on — never by the general "Grant permissions" button. Every other
    feature works with it denied. (There is no browser equivalent: the web app
    reports `voiceCapabilities.wakeWord = "tap_to_talk"` and does not claim a
    browser can hear a wake word while closed.)

## Required toolchain

- **JDK 17 or newer** (the project targets Java/Kotlin 17).
- **Android SDK** with **Platform 34** and **Build-Tools 34.0.x** installed.
  Provide its location via `local.properties`:
  ```properties
  sdk.dir=/absolute/path/to/Android/sdk
  ```
  or the `ANDROID_HOME` / `ANDROID_SDK_ROOT` environment variable.
- **Gradle 8.7** (or use the wrapper once generated, see below).

### Generating the Gradle wrapper

Only `gradle/wrapper/gradle-wrapper.properties` is committed — the wrapper JAR
and the `gradlew` script are binaries and are intentionally not committed. There
is no `gradle` binary in this project's environment, so to get `./gradlew`, run
this once on a machine that has a Gradle 8.7 install:

```bash
cd android
gradle wrapper --gradle-version 8.7
```

After that, `./gradlew` works from the `android/` directory.

## Build commands

```bash
# from the android/ directory
./gradlew :app:assembleDebug          # debug APK
# output: app/build/outputs/apk/debug/app-debug.apk

./gradlew :app:testDebugUnitTest      # run the detector unit tests
```

If you have a system Gradle instead of the wrapper:

```bash
gradle :app:assembleDebug
```

## Permissions rationale

| Permission | Why | When |
| --- | --- | --- |
| `ACTIVITY_RECOGNITION` | Declared/requested per spec for motion/activity context. Sampling the raw accelerometer does **not** strictly require it. | Runtime on API 29+ |
| `POST_NOTIFICATIONS` | Show the monitoring notification and the countdown. | Runtime on API 33+ |
| `FOREGROUND_SERVICE`, `FOREGROUND_SERVICE_HEALTH` | Keep monitoring alive with the screen off. The service is declared `foregroundServiceType="health"`. | Manifest |
| `WAKE_LOCK` | Keep the CPU awake through a countdown. | Manifest |
| `ACCESS_FINE_LOCATION`, `ACCESS_COARSE_LOCATION` | Optional. Only read, when granted, to attach a last-known fix to a confirmed emergency. A denial never blocks SOS. | Runtime, optional |
| `RECORD_AUDIO` | Optional, wake word only. Requested just in time when the user switches "Hey MEDIPAL" on; released on backgrounding or switch-off. No audio is recorded or stored. | Runtime, optional |

## Configuration

The MEDIPAL server base URL is a build config field in
`app/build.gradle.kts`:

```kotlin
buildConfigField("String", "MEDIPAL_BASE_URL", "\"https://medipal.example.com\"")
```

Point it at your deployment before building. The client appends
`/api/emergency/incidents`.

## Ownership / identity

An `ownerRef` is generated once per install (`android-<uuid>`) and stored in
`SharedPreferences`, scoping every emergency to the same account without a login.
Unsent emergencies are persisted in a local queue so they can be retried.
