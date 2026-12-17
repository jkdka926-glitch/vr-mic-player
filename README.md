# VR Mic Player

Play music, sound effects, memes, and video audio from your phone or computer
through your Meta Quest headset on your local Wi-Fi.

Version **1.1.0** adds a redesigned headset interface, a desktop controller
studio with a left sidebar, direct PC-to-headset connection settings, and local
Wi-Fi headset discovery.

- **Headset app (VR):** a dark, modern Android panel with five screens — Home,
  Soundboard, Music, Connections, and Settings. It has an embedded HTTP +
  WebSocket server, QR pairing, local-network discovery, a low-latency audio
  monitor, volume and mute, and a foreground service.
- **PC controller website:** a desktop-first dashboard with a left sidebar:
  Dashboard, Soundboard, Music Library, Playlists, Video Audio, and Connection
  Settings. It handles uploads, soundboard pads, playlists, video audio,
  volume, mute, and local PC monitoring.
- **Direct PC → VR link:** a phone scans the headset QR code. On a PC, open the
  controller page and use **Connection Settings** to scan Wi-Fi for the headset
  or enter its address and pairing code. The page then connects directly to the
  headset app.
- **Optional Node relay:** hosts the PC controller page, provides discovery,
  and is the PCVR monitor-only path for virtual audio cables. It never shows a
  fake “VR connected” state.

## Read this first: the microphone limit

**A normal app on a standalone Meta Quest cannot make other apps hear its audio
as the microphone.** Meta Horizon OS has no public API for application audio
injection, and Android does not let an ordinary app create a system microphone.
Meta's own developer feedback tracker lists this as an open request.

Playing sound through the Quest speakers while the game microphone listens does
**not** count as microphone integration, and this app does not do that.

| Setup | What other players hear | Status |
| --- | --- | --- |
| Standalone Quest APK | **You hear clips in the headset as a local monitor. The game microphone is not changed.** | Supported and built in |
| PCVR + controller monitor output + virtual audio cable | **Clips can reach the game microphone through the cable.** | Built in; needs VB-CABLE/VoiceMeeter and a PC; not tested in a real game here |
| Standalone Quest + hardware mixer (for example Voicemod VMKey) | **Possibly, through a wired microphone path.** | Vendor-supported; not tested here |
| Rooted or modified Quest + privileged audio injector | **Maybe, per app.** | Experimental; not included; not tested |

Full findings, sources, and step-by-step alternatives:
**[docs/MICROPHONE_ROUTING.md](docs/MICROPHONE_ROUTING.md)**.

## What changed in 1.1.0

### VR interface (Android)

- Five-screen navigation: **Home**, **Soundboard**, **Music**, **Connections**,
  **Settings** — built for a 2D VR panel with large controls and rounded cards.
- **Home dashboard:** logo and app name, pairing code and QR, a large
  **Connect / Stop pairing** button, disconnect action, connected device card,
  current playback card with progress, volume slider and large Mute button, and
  an honest microphone status card.
- **Soundboard screen:** pads synced from the controller, large color pads,
  search, categories (**All**, **Favorites**, **Built-in**, **My sounds**),
  long-press favorites, and Stop all.
- **Music screen:** track title, play/pause, stop, previous, next, loop, and
  live position/duration synced from the controller.
- **Connections screen:** pairing session state, controller link, QR code,
  network address, controller steps, and local discovery info.
- **Settings screen:** server port, new pairing code, audio info, app version.
- Wi-Fi address refreshes every 5 seconds, so the link and QR follow address
  changes.
- UDP discovery responder on port **41234** answers the PC controller. It
  returns the device name and port only — never the pairing code.

### PC controller website

- Professional desktop layout with a fixed dark sidebar and six views.
- **Dashboard:** headset link card with Connect / Disconnect, now-playing card,
  play/pause/stop/previous/next/loop/seek, volume and mute, recently played,
  and quick soundboard pads.
- **Soundboard:** edit pads, rename, choose an icon, choose one of 8 button
  colors, assign a built-in sound or an uploaded audio file, add or delete pads.
- **Music Library:** audio uploads (MP3, WAV, OGG, M4A/AAC, FLAC) by picker or
  drag and drop; play or add to playlist.
- **Playlists:** ordered queue with auto-advance, wrap-around, remove, clear.
- **Video Audio:** separate view for MP4/WebM/MOV/MKV uploads; only the audio
  track is used and streamed.
- **Connection Settings:** headset address, pairing code, Scan Wi-Fi, found
  headset list, Connect / Disconnect, clear errors, PC monitor toggle and output
  device, and microphone routing guide.
- A mini player stays visible on non-dashboard views. Recently played pads and
  tracks can be replayed with one click.
- PC pages no longer pretend to be connected to a VR headset. The old
  `?code=`-only PC link is now explicit monitor-only mode (`?standalone=1`).

### Connection fixes

- The PC page was tied to `location.host`, so it could only connect to the
  relay that served it. It now opens a WebSocket to the chosen headset address
  and port, while still connecting same-origin when served by the headset app.
- Added PC-side Wi-Fi discovery (`GET /api/discover` on the Node relay), manual
  address entry, and saved last-used headset address.
- `/api/health` now reports `embedded: true/false` and `discoveryPort`, so the
  page knows whether it runs inside the headset app or on a PC.
- Wrong codes show a clear error. Unreachable targets show a retrying state
  with the target address. Disconnects by the headset are not retried forever.
- Wi-Fi IP changes update the headset link and QR code.
- Pairing codes, WebSocket close codes, binary PCM framing, and automatic
  reconnect behavior are preserved.

## Features

### Controller (phone or computer)

- Opens from the headset QR link (code filled in) or from the PC controller
  page with **Connection Settings**
- Six-character pairing code; automatic reconnect after Wi-Fi drops
- Sidebar navigation: Dashboard, Soundboard, Music Library, Playlists, Video
  Audio, Connection Settings
- Upload by file picker or drag and drop (up to 300 MB per file)
- MP3, WAV, OGG, M4A/AAC, FLAC audio; common video files use their audio track
- Main player with play, pause, stop, previous/next, seek, loop, and duration
- Mini player on non-dashboard views
- Soundboard with 8 original built-in pads; custom name, icon, color, and
  assigned sound; add and delete pads; synced to the headset
- Recently played list for quick replay
- Playlist with add, remove, clear, auto-advance, and wrap-around
- Volume slider, instant mute, and a low-latency stream monitor
- PC monitor toggle with output device selection (Chrome/Edge on localhost or
  HTTPS) for PCVR virtual cables
- Uploads survive reloads in IndexedDB; pads/playlist/settings in localStorage
- Stream is 48 kHz stereo 16-bit PCM in 20 ms packets over WebSocket

### Headset app (Android / Meta Quest)

- Android 10+ (minSdk 29), built against Android 14/15 SDKs for Meta Horizon OS
- Embedded HTTP + WebSocket server; no computer is needed in standalone mode
- Five-screen VR panel: Home, Soundboard, Music, Connections, Settings
- Home: large pairing code, QR, connect/stop pairing, connected device, current
  playback, volume, big mute button, microphone status
- Soundboard: synced controller pads, search, categories, favorites, Stop all
- Music: remote transport controls with live progress and loop state
- Connections: code, link, QR, network address, device state, steps
- Settings: port, new pairing code, audio info, about
- Foreground `mediaPlayback` service with a live notification
- UDP discovery responder (port 41234), Wi-Fi address refresh, pad cache
- Clear on-screen notice that microphone injection is not available

## How it works

```
 Phone controller (same Wi-Fi, served by headset)
 ┌──────────────────────────────┐   HTTP page + QR     ┌─────────────────────────────┐
 │ Phone browser                │ ───────────────────▶ │ Meta Quest (Android app)    │
 │  uploads → Web Audio mix     │   WS JSON + PCM      │  Ktor HTTP + WebSocket      │
 │  soundboard + main player    │ ◀─────────────────── │  pairing, PCM receiver      │
 └──────────────────────────────┘                      │  AudioTrack local monitor   │
                                                       └─────────────────────────────┘
 PC controller (new path)
 ┌──────────────────────────────┐   UDP discovery 41234  ┌─────────────────────────────┐
 │ PC browser at localhost:8765 │ ─────────────────────▶ │ Meta Quest (Android app)    │
 │  served by Node PC relay     │ ◀──────────────────── │  UDP responder + WS server  │
 │  Connection Settings target  │   WS JSON + PCM direct │  plays on headset monitor   │
 └──────────────────────────────┘                        └─────────────────────────────┘

 PCVR virtual-microphone mode (optional)
 PC browser monitor output → virtual audio cable → PC game microphone
```

The headset app serves the controller files from the repository's `web/`
folder. The browser mixes all playing media, converts the mix to 20 ms stereo
PCM packets, and sends them with JSON control messages over one WebSocket.
The headset writes packets to a streaming `AudioTrack` with a 40 ms target
buffer and drops late packets instead of adding delay.

The PC controller page also sends headset commands back to the browser:
trigger pad, play/pause/resume, stop, previous, next, loop, and stop all. The
controller syncs its pad list, track title, transport state, loop state, and
playback position/duration to the headset.

Protocol details: **[docs/PROTOCOL.md](docs/PROTOCOL.md)**.

## Install on a Meta Quest

Use a release APK from the GitHub **Releases** page, or the debug APK built
from source. Releases are produced by the `Android APK` workflow when a tag such
as `v1.1.0` is pushed. The release APK is **debug-signed**, which is fine for
sideloading but is not a Meta Horizon Store submission.

**SideQuest is not required.**

Option 1 — on the headset:

1. Open the Meta Quest Browser and download the APK from the Release page.
2. Open the headset **Files** app → **Downloads**.
3. Select the APK → **Package Installer** → **Install**. If your headset
   version does not show Package Installer, use a file manager app from the
   Meta Horizon Store (for example VR Android File Manager or AnExplorer), or
   use Option 2.
4. Open **VR Mic Player** from the App Library (sideloaded 2D apps may be under
   **Unknown Sources**).

Option 2 — with ADB (no SideQuest):

1. Turn on **Developer Mode** in the Meta Horizon phone app, connect the headset
   by USB-C, and accept **Allow USB debugging** in the headset.
2. Install Android platform-tools and run:
   ```bash
   adb devices
   adb install -r VRMicPlayer-v1.1.0.apk
   ```
3. Open **VR Mic Player** from the App Library.

The app is a standard Android 2D app shown in a VR panel. It is not an
immersive OpenXR app. A foreground service keeps the stream alive when you open
a game; whether Horizon OS keeps it alive under memory pressure depends on the
headset and was not tested here.

## Use the app and controller

### 1. Headset: Home

1. Keep the headset and controller device on the same Wi-Fi.
2. On **Home**, press **Connect** if pairing is stopped. The app shows a
   six-character code, a QR code, and a link like
   `http://192.168.1.50:8765/?code=ABC234`.
3. When a controller joins, the status changes to **Controller connected**, and
   the headset link card shows the controller name.

### 2. Phone

Scan the QR code with the phone camera, or open the link in Chrome/Edge. The
code is already in the URL. The page connects to the headset directly. If no
code is in the URL, the page opens **Connection Settings** for the code.

### 3. PC

Start the PC controller host once:

```bash
npm install
npm start
```

The terminal prints the PC controller page: `http://localhost:8765/`. Open it in
Chrome or Edge. The page opens **Connection Settings** and scans Wi-Fi for the
headset (or press **Scan Wi-Fi**).

- If a headset appears under **Find a headset on Wi-Fi**, press **Use**, type
  the 6-character code from the headset screen, and press **Connect to headset**.
- If discovery finds nothing (some networks block broadcasts), type the headset
  address shown on the headset (for example `192.168.1.50` or
  `192.168.1.50:8765`) and the pairing code, then press **Connect to headset**.
- If Windows Firewall asks, allow Node.js on private networks.

The PC page opens a WebSocket directly to the headset app; the PC relay is only
hosting the page and discovery endpoint. After pairing, the PC page switches to
the **Dashboard**, and the headset shows the connected controller.

### 4. Play audio

- **Dashboard:** now-playing and transport controls, volume, mute, recent
  sounds, quick pads, and the headset link card.
- **Soundboard:** tap a pad to play it on the headset and monitor. **Edit pads**
  opens the pad editor for label, optional icon, 8 colors, and assigned sound.
  Changes sync to the headset immediately.
- **Music Library:** drop or choose audio files. Files stay in that browser on
  that device. Press **Play** on a row, or **+ Playlist**.
- **Playlists:** order and play queued tracks; playback advances automatically
  and wraps at the end.
- **Video Audio:** drop or choose a video. Only the audio track is extracted and
  streamed; video frames are not shown.
- **Connection Settings:** target headset, pairing code, scan, connect,
  disconnect, errors, PC monitor toggle, output device, and routing guide.
- **Monitor on this PC:** plays the same mix in the browser. For PCVR, pick a
  virtual cable input from the output dropdown. On a plain `http://LAN-IP` page
  the browser does not expose output devices; that is a browser secure-context
  rule. Use the PC page on `http://localhost:8765/` for PCVR.
- **Reconnect:** if Wi-Fi drops, the page retries automatically and resends
  state. If the headset disconnects or changes the code, the page stops and
  shows the error instead of faking a connection.

### 5. Headset screens

- **Soundboard:** pads come from the connected controller. Tap to play,
  long-press to favorite, use search and categories, or press **Stop all**.
  Editing names, colors, icons, and sounds happens on the controller.
- **Music:** play/pause, stop, previous, next, loop, and progress. These send
  commands to the controller; the audio still comes back through the stream.
- **Connections:** live pairing state, disconnect, code, link, QR, and help.
- **Settings:** change the server port, make a new pairing code, read audio
  details. A new code disconnects the current controller and invalidates old
  links.

## Optional Node relay and PCVR monitor-only mode

The Node relay serves the controller page on your PC and provides
`/api/discover` for finding the Android app. The PC page can control the Android
app directly after you connect it in **Connection Settings**.

The Node relay also has an explicit **monitor-only** mode for the PCVR virtual
microphone route. It plays audio in the PC browser and does not control a
headset. Open the link printed by `npm start`:

```
http://localhost:8765/?standalone=1&code=...
```

This mode shows “Connected to the local PC relay… not a VR headset.” It is not
a VR connection. Use it when you only need the PC monitor output to feed a
virtual audio cable.

```bash
npm start                       # PC controller page on port 8765
npm start -- --port 8766        # another port
npm start -- --code ABC234      # fixed local relay code
```

The PC relay code is independent of the headset app's pairing code. Never
expose port 8765 or UDP 41234 to the internet.

For the PCVR microphone path, see
[Option A in the microphone guide](docs/MICROPHONE_ROUTING.md#option-a-pcvr-with-a-virtual-audio-cable-recommended-when-a-pc-is-available).

## Verification status

Tested in this workspace on 17 December 2026. Nothing here was tested on a
physical Meta Quest, on a real LAN, or in a real multiplayer game.

| Check | Result | What was actually verified |
| --- | --- | --- |
| Node tests (`npm test`) | **PASS — 13/13** | 4 protocol tests, 6 relay tests, 3 discovery tests |
| Browser end-to-end (`npm run test:e2e`) | **PASS — 67 checks** | Main controller flow in headless Microsoft Edge on Windows with real generated media |
| PC → headset browser test (`tests/e2e-remote.test.js`) | **PASS — 24 checks** | PC page served by one relay connects to a separate headset relay, streams audio, receives headset commands, disconnects and reconnects |
| Android unit tests (`./gradlew testDebugUnitTest`) | **PASS — 7/7** | 3 pairing/PCM tests + 4 pad/discovery protocol tests |
| Android debug APK (`./gradlew assembleDebug`) | **PASS — BUILD SUCCESSFUL** | 19,580,198-byte APK; v2 debug signature verified; `com.vrmicplayer.app` 1.1.0 (versionCode 2); compileSdk 35, targetSdk 34, minSdk 29; web assets and 8 WAV pads packaged |
| Android lint (`./gradlew lintDebug`) | **PASS — 0 errors** | Warnings only (hardcoded text, unused resources, dependencies, style hints) |
| Virtual headset in browser | **PASS (simulated)** | Relay sink received valid PCM and status; same protocol as the Kotlin server |
| Launch of 1.1.0 APK on a real Quest | **NOT TESTED HERE** | v1.0.0 was installed by the user; this new APK was not installed or launched in this workspace |
| 1.1.0 VR screens on a real headset | **NOT TESTED HERE** | Android UI compiled and packaged; not viewed in a headset. Web UI screenshots were viewed |
| Real headset audio / LAN delay | **NOT TESTED HERE** | No headset on this workspace; no latency number is claimed |
| PCVR virtual-cable microphone in a game | **NOT TESTED HERE** | Output selector worked in headless Edge; no cable or game used |
| Standalone game microphone | **NOT SUPPORTED** | Blocked by Horizon OS permissions; see the microphone guide |

Full evidence and a manual test plan for a real headset:
**[docs/TESTING.md](docs/TESTING.md)**.

### What the browser tests checked

`tests/e2e.test.js` (67 checks) starts the relay as a virtual headset sink,
opens the controller in a real browser, uploads generated media, and inspects
every PCM packet that reaches the sink:

- monitor-only URL mode does not claim to be a VR headset; sidebar has six
  sections; view switching works
- **WAV, MP3, OGG, M4A, WebM video audio, MP4 video audio**: each plays,
  produces real non-silent PCM (peaks about 16500–17800 of 32767), advances the
  seek bar, sends status, and becomes silent after Pause
- music library vs video audio filtering; mini player on non-dashboard views
- playlist add/auto-advance/loop/next
- volume and mute commands; monitor toggle, output device list and selection
- soundboard built-in pad, pad rename, custom pad with icon + color + uploaded
  OGG playback, recently played, quick pads
- dropped socket → automatic reconnect → audio resumes
- reload → uploads, playlist, pads restored → restored MP3 plays
- 390 × 844 touch viewport: no horizontal overflow, large play/pause fit, pad
  tap streams audio
- no uncaught page errors

`tests/e2e-remote.test.js` (24 checks) covers the new PC-to-headset path:

- PC page served by its own relay opens Connection Settings with no fake
  connection; `/api/discover` endpoint responds
- wrong code produces a clear error and stays on Connection Settings
- correct address + code connects to a separate headset relay, shows Remote
  Quest 3, and syncs the 8 soundboard pads
- an uploaded WAV streams real PCM to the separate headset sink; track title,
  duration, and position sync
- headset pause, resume, loop on/off, stop, and pad-trigger commands control
  the PC player and return audio
- disconnect and reconnect from the PC page; bare-page reload does not fake a
  connection; saved address is offered again
- no uncaught page errors

CI runs Chromium, which may skip M4A/MP4 if its build lacks those codecs; the
test prints skipped codecs instead of faking them.

## Android build

The Android build ran with JDK 17.0.21, Gradle 8.9, Android SDK Platform 35, and
Build-Tools 35.0.0:

```
./gradlew --no-daemon assembleDebug testDebugUnitTest lintDebug
BUILD SUCCESSFUL
PairingTest: tests="3" failures="0" errors="0"
VrPadTest:   tests="4" failures="0" errors="0"
```

Checks on the APK itself:

- `apksigner verify` passed with APK Signature Scheme v2 and the
  `CN=Android Debug` certificate.
- `aapt2 dump badging` reports package `com.vrmicplayer.app`, versionName
  `1.1.0`, versionCode `2`, compileSdk 35, targetSdk 34, minSdk 29, label
  `VR Mic Player`. Permissions: internet, network/Wi-Fi state, change Wi-Fi
  multicast state (for discovery), foreground service, notifications.
- The APK contains `assets/index.html`, `styles.css`, all five JavaScript
  modules, and all eight `sounds/*.wav` pads.
- Lint result: [docs/TESTING.md](docs/TESTING.md#lint-result).
- A local copy is at `dist/VRMicPlayer-1.1.0-debug.apk` for sideloading.
  `dist/` is ignored by git; use GitHub Releases to distribute it.

**The 1.1.0 APK was not launched on a Quest in this workspace.** It compiled and
packaged, but the new Kotlin screens and discovery responder did not run on
Android here. The separate Android UI was not visually reviewed on a headset.
The PC website was reviewed with headless browser screenshots.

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
- A browser for the E2E tests: Microsoft Edge on Windows, or Playwright Chromium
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

### Main dependencies

| Part | Technology |
| --- | --- |
| Android | Kotlin 2.0.21, Android Gradle Plugin 8.7.3, compileSdk 35, targetSdk 34, minSdk 29, Material Components 1.12.0, AndroidX Core/AppCompat/Lifecycle, Coroutines 1.9.0 |
| Embedded server | Ktor 2.3.12 (Core, CIO engine, WebSockets) |
| QR code | ZXing core 3.5.3 |
| Discovery | UDP broadcast/unicast on port 41234 (Android `DatagramSocket`, Node `node:dgram`) |
| Controller | Vanilla HTML, CSS, JavaScript modules, Web Audio API, AudioWorklet with ScriptProcessor fallback, IndexedDB, localStorage, WebSocket |
| Relay and tests | Node.js, `ws`, `node:dgram`, built-in test runner, Playwright, `ffmpeg-static` |

## GitHub Actions and releases

`.github/workflows/android.yml` runs on pushes to `main`, pull requests, manual
dispatches, and tags `v*`:

1. JDK 17 + Gradle cache
2. `./gradlew testDebugUnitTest assembleDebug`
3. Uploads `VRMicPlayer-debug-apk` as a workflow artifact
4. On a `v*` tag, attaches `VRMicPlayer-<tag>.apk` to a GitHub Release

To publish this release after pushing:

```bash
git tag v1.1.0
git push origin v1.1.0
```

The workflow needs `contents: write` permission, which is set in the file.

`.github/workflows/web.yml` runs `npm test` and the browser E2E tests (main and
PC-to-headset) in Chromium on pushes and pull requests.

## Project structure

```
.
├─ android/                         Android app (Kotlin)
│  ├─ app/src/main/java/com/vrmicplayer/app/
│  │  ├─ MainActivity.kt            Five-screen VR panel, soundboard, music, QR, settings
│  │  ├─ StreamService.kt           Foreground service, Wi-Fi address refresh, notifications
│  │  ├─ RelayServer.kt             Embedded Ktor HTTP + WebSocket relay, headset commands
│  │  ├─ DiscoveryResponder.kt      UDP responder for PC controller discovery
│  │  ├─ VrPad.kt                   Pad sync codec + discovery reply protocol
│  │  ├─ PcmPlayer.kt               AudioTrack low-latency monitor
│  │  ├─ StreamHub.kt               Shared UI state
│  │  ├─ Pairing.kt                 Pairing code + PCM packet rules
│  │  └─ QrCode.kt                  QR bitmap generator
│  ├─ app/src/main/res/layout/      activity_main + screen_home/soundboard/music/connections/settings
│  └─ app/src/test/                 JVM unit tests (PairingTest, VrPadTest)
├─ web/                             Controller (served by the APK and PC relay)
│  ├─ index.html, styles.css        Sidebar studio shell + views
│  ├─ js/app.js                     Navigation, pairing, target connection, uploads, pads, playlists
│  ├─ js/audio-engine.js            Web Audio mix + 20 ms PCM capture
│  ├─ js/pcm-worklet.js             AudioWorklet capture path
│  ├─ js/protocol.js                Shared protocol helpers
│  ├─ js/db.js                      IndexedDB upload storage
│  └─ sounds/                       Original CC0 built-in pads (generated WAV)
├─ server/                          Node PC controller host + standalone relay + discovery
├─ tests/                           relay, protocol, discovery, e2e, e2e-remote tests
├─ scripts/                         Built-in sound and test media generators
├─ docs/                            Protocol, microphone routing, troubleshooting, testing
├─ .github/workflows/               Android APK and web test workflows
└─ CHECKLIST.md                     Build checklist
```

## Known limits

- **Standalone microphone injection is not possible in a normal Quest APK.**
  This is a platform restriction, not a bug that more code can fix.
- The 1.1.0 APK is debug-signed. A Play/Horizon Store release would need your
  own release keystore and store review.
- The controller page and audio use unencrypted HTTP/WebSocket on the local
  network. Discovery returns the headset name and port only, not the code, but
  any device on the same LAN can query discovery. Do not expose port 8765 or UDP
  41234 to the internet; the pairing code is not designed for hostile networks.
- Some Wi-Fi networks block UDP broadcasts (client isolation or guest Wi-Fi).
  The PC page then finds no headset automatically; enter the headset address
  shown on screen by hand.
- The PC page must be on the same network that can reach the headset's LAN IP.
  If a VPN or guest network blocks it, the page shows “Connection lost —
  retrying”.
- Only one controller is active at a time. A second controller with the right
  code replaces the first.
- The headset Soundboard needs a controller connection to play pads. Pads are
  cached for display across app restarts, but audio is mixed by the browser.
- Upload limit is 300 MB per file; browser codec support controls which files
  decode.
- AudioWorklet is available on `localhost`/HTTPS; the embedded headset page on a
  LAN IP and the PC page on `localhost` use the ScriptProcessor fallback there
  or the worklet where supported. Both paths produce the same 48 kHz packets.
- This has not been tried in a real multiplayer game. Do not expect the
  standalone game microphone to carry the audio.

## Troubleshooting

See **[docs/TROUBLESHOOTING.md](docs/TROUBLESHOOTING.md)** for pairing, Wi-Fi,
PC discovery, firewall, audio, format, PCVR cable, background service, and build
issues.

## License

MIT. See [LICENSE](LICENSE). Built-in soundboard WAV files are original
synthesized sounds generated by `scripts/generate-sounds.js` and are released
under the same MIT license. Third-party names (Meta Quest, VB-CABLE, VoiceMeeter,
Voicemod) are trademarks of their owners and are not affiliated with this
project.
