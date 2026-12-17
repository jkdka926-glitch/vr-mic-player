# VR Mic Player

Play music, sound effects, memes, and video audio from your phone or computer
through your Meta Quest headset on your local Wi-Fi.

- **Headset app:** an Android APK with an embedded web server, QR pairing, a
  low-latency audio monitor, volume, mute, and settings. It runs a foreground
  service so streaming can continue while you play.
- **Controller:** a dark, modern web app that runs in the browser on your phone,
  tablet, or computer. It handles uploads, a soundboard, playlists, video audio,
  volume, mute, and local monitoring.
- **Optional Node relay:** serves the same controller for development, tests, and
  the PCVR virtual-cable microphone route.

## Read this first: the microphone limit

**A normal app on a standalone Meta Quest cannot make other apps hear its audio
as the microphone.** Meta Horizon OS has no public API for application audio
injection, and Android does not let an ordinary app create a system microphone.
Meta's own developer feedback tracker lists this as an open feature request.

So this project is honest about what it does:

| Setup | What other players hear | Status |
| --- | --- | --- |
| Standalone Quest APK | **You hear the clips in the headset as a local monitor. The game microphone is not changed.** | Supported and built in |
| PCVR + controller monitor output + virtual audio cable | **The clips can reach the game microphone through the cable.** | Built in; needs VB-CABLE/VoiceMeeter and a PC; not tested in a real game here |
| Standalone Quest + hardware mixer (for example Voicemod VMKey) | **Possibly, through a wired microphone path.** | Vendor-supported; not tested here |
| Rooted or modified Quest + privileged audio injector | **Maybe, per app.** | Experimental; not included; not tested |

This app does **not** play audio through the speakers and re-capture it with the
microphone. That causes echo, feedback, and bad quality.

Full findings, sources, and step-by-step alternatives:
**[docs/MICROPHONE_ROUTING.md](docs/MICROPHONE_ROUTING.md)**.

## Features

### Controller (phone or computer)

- Opens from a QR code or a short URL with the pairing code already filled in
- Six-character pairing code; automatic reconnect after Wi-Fi drops
- Dark responsive layout with large **Play** and **Pause** buttons
- Upload by file picker or drag and drop (up to 300 MB per file)
- MP3, WAV, OGG, M4A/AAC, FLAC input; common video files use their audio track
- Main player with play, pause, stop, previous/next, seek, loop, and duration
- Soundboard with 8 original built-in pads; rename, re-icon, reassign, add, and
  delete pads; assign your own uploaded audio to any pad
- Playlist with add, remove, clear, auto-advance, and wrap-around
- Volume slider, instant mute, and a low-latency stream monitor
- Local monitor toggle with output device selection (Chrome/Edge on localhost or
  HTTPS) for PCVR virtual cables
- Uploads survive reloads in IndexedDB; pads/playlist/settings in localStorage
- Stream is 48 kHz stereo 16-bit PCM in 20 ms packets over WebSocket

### Headset app (Android / Meta Quest)

- Android 10+ (minSdk 29), built against Android 14/15 SDKs for Meta Horizon OS
- Embedded HTTP + WebSocket server; **no computer is needed** in standalone mode
- Large pairing code and QR code, copy-link button, connection status
- Start/Stop sharing, new pairing code, port setting, Wi-Fi address display
- Volume slider and Mute/Unmute for the monitor
- Current track and packet statistics
- Foreground `mediaPlayback` service with a live notification
- Clear on-screen notice that microphone injection is not available

## How it works

```
 Standalone Quest mode
 ┌──────────────────────────────┐         same Wi-Fi         ┌─────────────────────────────┐
 │ Phone / computer browser     │  HTTP controller + QR      │ Meta Quest (Android app)    │
 │  files → Web Audio mix       │ ─────────────────────────▶ │  Ktor HTTP + WebSocket      │
 │  soundboard + main player    │ ◀───────────────────────── │  pairing, PCM receiver      │
 │  AudioWorklet/ScriptProcessor│  WS JSON commands + PCM    │  AudioTrack low-latency     │
 └──────────────────────────────┘                            │  monitor (headset speakers) │
                                                             └─────────────────────────────┘

 PCVR virtual-microphone mode (optional)
 Browser on PC at http://localhost:8765 → Monitor output → virtual audio cable
 → PC game microphone (CABLE Input → CABLE Output, or VoiceMeeter)
```

The headset app serves the controller files from the repository's `web/`
folder. The browser mixes all playing media, converts the mix to 20 ms stereo
PCM packets, and sends them with small JSON control messages over one WebSocket.
The headset writes packets to a streaming `AudioTrack` with a 40 ms target
buffer and drops late packets instead of adding delay.

Protocol details: **[docs/PROTOCOL.md](docs/PROTOCOL.md)**.

## Install on a Meta Quest

You need a release APK from the GitHub **Releases** page, or the debug APK built
from source. Releases are produced by the `Android APK` workflow when a tag such
as `v1.0.0` is pushed. The release APK is **debug-signed**, which is fine for
sideloading but is not a Meta Horizon Store submission.

1. Turn on **Developer Mode** for your headset in the Meta Horizon phone app
   (Menu → Devices → your headset → Developer Mode).
2. Connect the headset to a computer by USB-C. Put on the headset and accept the
   **Allow USB debugging** prompt.
3. Install the APK with Android platform-tools:
   ```bash
   adb devices
   adb install -r VRMicPlayer-v1.0.0.apk
   ```
   SideQuest or another ADB installer works too.
4. In the headset, open **App Library**, find **VR Mic Player** (sideloaded 2D
   apps may be under **Unknown Sources**), and launch it.
5. Make sure the headset and your phone/computer are on the same Wi-Fi network.
   The app shows a six-character code, a link such as
   `http://192.168.1.50:8765/?code=ABC234`, and a QR code.
6. Scan the QR code with your phone camera, or open the link. On a computer you
   can also open the link and type the code into the pairing dialog.
7. The status changes to **Connected**. Tap a soundboard pad or press **Play**.
   You hear the audio in the headset.

The app is a standard Android 2D app shown in a VR panel. It is not an immersive
OpenXR app. A foreground service keeps the stream alive when you open a game;
whether Horizon OS keeps it alive under memory pressure depends on the headset
and was not tested here. Keep the panel open if the service is stopped.

## Use the controller

- **Pair:** open the QR link, or press **Pair** and enter the 6-character code.
- **Upload:** drop audio/video files on the upload box or click it. Files are
  decoded by the browser. Chrome/Edge support MP3, WAV, OGG, M4A, and common
  MP4/WebM video audio. Firefox/Safari may reject M4A or some video codecs.
- **Play a file:** press **Play** on its library row. The now-playing panel and
  the large Play/Pause/Stop controls work on that file.
- **Video:** add a video file, then press **Play**. The hidden video element
  supplies only its audio track; video frames are not shown or streamed.
- **Soundboard:** tap a pad for an instant one-shot. Press **Edit pads** to
  rename, change the icon, assign a built-in sound or an upload, or add/delete
  pads. Custom pads keep working after reloads.
- **Playlist:** press **+ Playlist** on library rows. Playback from the playlist
  advances automatically and wraps at the end. The loop button repeats the
  current track.
- **Volume / Mute:** apply to the headset monitor and local monitor. The values
  are sent to the headset immediately.
- **Monitor on this device:** plays the same mix in the browser. For PCVR, open
  the Node relay on `http://localhost:8765` in Chrome/Edge and pick a virtual
  cable input under the toggle. On a plain `http://LAN-IP` page the browser does
  not expose output devices; this is a browser secure-context rule.
- **Reconnect:** if Wi-Fi drops, the page retries automatically and resends its
  state. If the headset stops sharing or changes the code, the page waits for you
  to pair again.

## Optional: run the Node relay (development, tests, PCVR monitor)

The Node relay serves the same controller from your computer. It is a separate
controller host and test relay. It does **not** send audio to the Android app,
and its pairing code is independent of the headset app's code.

```bash
npm install
npm start                       # http://localhost:8765, random code, printed links
npm start -- --port 8766        # another port
npm start -- --code ABC234      # fixed code (6 letters/digits)
```

Open the printed `http://localhost:8765/?code=...` link, or open
`http://localhost:8765/` and type the code printed in the terminal. The phone on
the same Wi-Fi can use the printed LAN URL.

Use this relay when you want the **PCVR virtual microphone** route. See
[Option A in the microphone guide](docs/MICROPHONE_ROUTING.md#option-a-pcvr-with-a-virtual-audio-cable-recommended-when-a-pc-is-available).

## Verification status

Tested in this workspace on 17 December 2026. Nothing here was tested on a
physical Meta Quest or in a real multiplayer game.

| Check | Result | What was actually verified |
| --- | --- | --- |
| Relay and protocol tests (`npm test`) | **PASS — 10/10** | Static files, health endpoint, no code leak, path traversal block, wrong-code and wrong-role close `4003`, welcome and state, PCM forwarded byte-for-byte, malformed binary ignored, commands/ping-pong, controller replacement close `4001`, reconnect after drop, headset disconnect close `4002` |
| Browser end-to-end (`npm run test:e2e`) | **PASS — 57 checks** | Edge 159 headless on Windows, real generated files; see details below |
| Android unit tests (`./gradlew testDebugUnitTest`) | **PASS — 3/3** | Pairing-code alphabet, normalization/constant-time match, PCM packet size and sequence parsing |
| Android debug APK (`./gradlew assembleDebug`) | **PASS — BUILD SUCCESSFUL** | 19,459,357-byte APK; v2 debug signature verified; `com.vrmicplayer.app` 1.0.0; compileSdk 35, targetSdk 34, minSdk 29; controller HTML/CSS/JS and all 8 WAV pads are packaged in `assets/` |
| Launch on a real Quest | **NOT TESTED** | No headset is connected to this workspace |
| Audible monitor output on a Quest | **NOT TESTED** | Headless browser tests inspect PCM packets, not a speaker |
| Real multiplayer game microphone (standalone) | **NOT SUPPORTED / NOT TESTED** | Blocked by Horizon OS permissions; see the microphone guide |
| PCVR virtual-cable microphone in a game | **NOT TESTED** | The browser output selector was exercised, but no game or virtual cable was used |

Full evidence and a manual test plan for a real headset:
**[docs/TESTING.md](docs/TESTING.md)**.

### What the browser test checked

`tests/e2e.test.js` starts the relay, opens the controller in a real browser,
uploads generated media, and inspects every PCM packet that reaches the relay.
The 57 passing checks include:

- connection with the code, headset name, modal handling, default 8 pads
- **WAV, MP3, OGG, M4A, WebM video audio, and MP4 video audio**: each file was
  played, produced real non-silent PCM (peaks about 16500–17800 of 32767 in the
  48 kHz stereo packets), advanced the seek bar, sent transport status, and
  produced silence after Pause
- playlist add, automatic advance, loop repeat after more than twice the track
  duration, and Next
- volume command reaches the relay; mute/unmute commands reach the relay
- monitor toggle, output device list and selection (2 outputs in headless Edge)
- built-in pad playback, pad rename, custom pad assigned to an uploaded OGG,
  custom pad playback
- dropped socket → automatic reconnect → audio resumes
- page reload → uploads, playlist, and pads restored → restored MP3 plays
- 390 × 844 touch viewport: no horizontal overflow, large play/pause fit, and a
  pad tap streams audio from the phone layout
- no uncaught page errors

Limits of that test: it is headless and virtual. It proves the browser decodes
the files and sends correct PCM, and it exercises the control protocol. It does
not prove that a Quest speaker makes sound or that a game microphone receives
anything. CI runs Chromium, which may skip M4A/MP4 if the browser build lacks
those codecs; the test prints skipped codecs instead of faking them.

`npm test` separately checks the protocol and relay, including malformed frames
and two-controller replacement.

## Android build

The Android build ran with JDK 17.0.21, Gradle 8.9, Android SDK Platform 35, and
Build-Tools 35.0.0:

```
./gradlew --no-daemon assembleDebug testDebugUnitTest
BUILD SUCCESSFUL
PairingTest: tests="3" skipped="0" failures="0" errors="0"
```

Checks on the APK itself:

- `apksigner verify` passed with APK Signature Scheme v2 and the
  `CN=Android Debug` certificate. `adb install -r` accepts a v2-signed APK.
- `aapt2 dump badging` reports package `com.vrmicplayer.app`, versionName
  `1.0.0`, compileSdk 35, targetSdk 34, label `VR Mic Player`, and only the
  expected permissions.
- The APK contains `assets/index.html`, `styles.css`, all five JavaScript
  modules, and all eight `sounds/*.wav` pads.
- Lint result: [docs/TESTING.md](docs/TESTING.md#lint-result).
- A copy of the built APK is at `dist/VRMicPlayer-1.0.0-debug.apk` for local
  sideloading. `dist/` is ignored by git; use GitHub Releases to distribute it.

**The APK was not launched on a Quest here.** It compiled and packaged, but the
Kotlin server and player did not run on Android in this workspace. See
[docs/TESTING.md](docs/TESTING.md) for what was and was not tested.

APK output:

```
android/app/build/outputs/apk/debug/app-debug.apk
```

The `web/` folder is packaged as the app's assets directly (`assets.srcDirs` in
`android/app/build.gradle.kts`). No copy step is needed.

### Requirements

- Node.js 20+ (tested with 24) and npm
- JDK 17 for Gradle (tested with Temurin 17.0.21)
- Android SDK Platform 35 and Build-Tools 35.0.0, with `ANDROID_HOME` set or
  `android/local.properties` written as `sdk.dir=...`
- Gradle 8.9 through the included wrapper
- A browser for the E2E test: Microsoft Edge on Windows, or Playwright Chromium
  after `npx playwright install chromium`
- `ffmpeg-static` (installed by npm) generates test media only

### Commands

```bash
npm install
npm test
npm run test:e2e
cd android
./gradlew testDebugUnitTest assembleDebug
```

Release build (still debug-signed; the workflow attaches the debug APK because
it installs without secrets):

```bash
./gradlew assembleRelease
```

### Main dependencies

| Part | Technology |
| --- | --- |
| Android | Kotlin 2.0.21, Android Gradle Plugin 8.7.3, compileSdk 35, targetSdk 34, minSdk 29, Material Components 1.12.0, AndroidX Core/AppCompat/Lifecycle, Coroutines 1.9.0 |
| Embedded server | Ktor 2.3.12 (Core, CIO engine, WebSockets) |
| QR code | ZXing core 3.5.3 |
| Controller | Vanilla HTML, CSS, JavaScript modules, Web Audio API, AudioWorklet with ScriptProcessor fallback, IndexedDB, localStorage, WebSocket |
| Relay and tests | Node.js, `ws`, built-in test runner, Playwright, `ffmpeg-static` |

## GitHub Actions and releases

`.github/workflows/android.yml` runs on pushes to `main`, pull requests, manual
dispatches, and tags `v*`:

1. JDK 17 + Gradle cache
2. `./gradlew testDebugUnitTest assembleDebug`
3. Uploads `VRMicPlayer-debug-apk` as a workflow artifact
4. On a `v*` tag, attaches `VRMicPlayer-<tag>.apk` to a GitHub Release

To publish a release after pushing the repository to GitHub:

```bash
git tag v1.0.0
git push origin v1.0.0
```

The workflow needs `contents: write` permission, which is set in the file.

`.github/workflows/web.yml` runs `npm test` and the Chromium browser test on
pushes and pull requests.

## Project structure

```
.
├─ android/                         Android app (Kotlin)
│  ├─ app/src/main/java/com/vrmicplayer/app/
│  │  ├─ MainActivity.kt            VR panel UI, QR code, controls, settings
│  │  ├─ StreamService.kt           Foreground service, Wi-Fi address, notifications
│  │  ├─ RelayServer.kt             Embedded Ktor HTTP + WebSocket relay
│  │  ├─ PcmPlayer.kt               AudioTrack low-latency monitor
│  │  ├─ StreamHub.kt               Shared UI state
│  │  ├─ Pairing.kt                 Pairing code + PCM packet rules
│  │  └─ QrCode.kt                  QR bitmap generator
│  ├─ app/src/main/res/layout/      Dark 2D panel layout
│  └─ app/src/test/                 JVM unit tests
├─ web/                             Controller (served by the APK and Node relay)
│  ├─ index.html, styles.css
│  ├─ js/app.js                     UI, pairing, uploads, library, playlist, pads
│  ├─ js/audio-engine.js            Web Audio mix + 20 ms PCM capture
│  ├─ js/pcm-worklet.js             AudioWorklet capture path
│  ├─ js/protocol.js                Shared protocol helpers
│  ├─ js/db.js                      IndexedDB upload storage
│  └─ sounds/                       Original CC0 built-in pads (generated WAV)
├─ server/                          Node relay + optional controller host
├─ tests/                           Relay, protocol, and browser E2E tests
├─ scripts/                         Built-in sound and test media generators
├─ docs/                            Protocol, microphone routing, troubleshooting
├─ .github/workflows/               Android APK and web test workflows
└─ CHECKLIST.md                     Live build checklist
```

## Known limits

- **Standalone microphone injection is not possible in a normal Quest APK.**
  This is a platform restriction, not a bug that more code can fix.
- The APK is debug-signed. A Play/Horizon Store release would need your own
  release keystore and store review.
- The controller is served over unencrypted HTTP on the local network by the
  headset app, like most LAN pairing tools. Pairing needs the six-character
  code. Do not expose port 8765 to the internet. The code is not designed for
  hostile networks.
- Only one controller is active at a time. A second controller with the right
  code replaces the first.
- Upload limit is 300 MB per file; browser codec support controls which files
  decode.
- AudioWorklet is available on `localhost`/HTTPS; the embedded headset page on a
  LAN IP uses the compatible ScriptProcessor path.
- This has not been tried in a real multiplayer game. Do not expect the
  standalone game microphone to carry the audio.

## Troubleshooting

See **[docs/TROUBLESHOOTING.md](docs/TROUBLESHOOTING.md)** for pairing, Wi-Fi,
audio, format, PCVR cable, background service, and build issues.

## License

MIT. See [LICENSE](LICENSE). Built-in soundboard WAV files are original
synthesized sounds generated by `scripts/generate-sounds.js` and are released
under the same MIT license. Third-party names (Meta Quest, VB-CABLE, VoiceMeeter,
Voicemod) are trademarks of their owners and are not affiliated with this
project.
