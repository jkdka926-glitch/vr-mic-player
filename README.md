# VR Mic Player

Play music, sound effects, memes, and video audio from your phone or computer
through your Meta Quest headset on your local Wi-Fi.

Version **1.2.2** adds keyboard shortcuts. With a physical or Bluetooth
keyboard connected to the headset, keys **1–9** and **0** play the first ten
soundboard pads while VR Mic Player is open. On the PC controller page, the
same number keys play those pads when you are not typing in a field. Each
bound pad shows a small key badge.

Version **1.2.1** fixed the headset server “Failed” state. The embedded server
uses plain Android sockets instead of Ktor, so it starts as soon as its port
binds and has no desktop-only Java API dependency. If the chosen port is busy,
the app automatically tries the next 9 ports. The Home screen shows the full
website URL, headset IP, port, connection code, QR code, and a Refresh info
button. The headset and PC interfaces use a clean dark studio theme, and pad
labels adapt so text never stacks vertically.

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

## What changed in 1.2.2

### Keyboard shortcuts

- **Headset:** while VR Mic Player is the active window, keys **1–9** play pads
  1–9 and key **0** plays pad 10 (top-row digits or numeric keypad). This uses a
  physical keyboard connected to the Quest by USB or Bluetooth, or the keyboard
  on a PC when the app is shown there. Key presses are ignored while a text
  field (search or port) has focus.
- **PC controller page:** keys **1–9** and **0** play the first ten pads. Key
  presses are ignored while typing in an input, while the routing guide or pad
  editor is open, or while **Edit pads** is on.
- Pads show a small key badge (1–9, 0) on the headset Soundboard and on the PC
  Soundboard and quick pads. The Soundboard hint text names the keys.
- The keybind logic lives in `PadKeybinds` in `VrPad.kt` with a new JVM test.
- **Not tested on real headset hardware:** sending key events from a physical
  keyboard to the Android app on a Quest was not run here. The PC page key
  shortcut was checked in headless Edge.

## What changed in 1.2.1

### Server start fix

- The embedded server was rebuilt on standard `java.net` sockets: a small HTTP
  + WebSocket server replaces Ktor 2.3.12. The APK no longer contains Ktor,
  SLF4J, or calls to desktop-only `java.lang.management` APIs. The debug APK
  shrank from 19.6 MB to 13.7 MB.
- Server start now succeeds as soon as the listening socket binds. The old
  in-app loopback health gate could turn a running server into “Connection
  failed”; `Refresh info` still checks `/api/health`.
- If the selected port is busy, the app automatically tries the next 9 ports
  (for example 8766–8774) and shows the real port it chose.
- The server keeps the same website, `/api/health`, and `/ws` protocol, with
  the same pairing codes, close codes (4001, 4002, 4003), JSON messages, and
  binary PCM packets.
- Added JVM tests that start the real Kotlin server and check HTTP assets,
  wrong-code rejection, pairing, ping/pong, audio relay, status, soundboard
  pads, headset commands, controller replacement, fragmented frames, and close.
- The real PC page was also checked in headless Edge against the Kotlin server:
  the wrong code fails, and the correct code connects and shows the dashboard.

**The Android runtime behavior of the server on a Quest is still NOT TESTED
here** (no headset or emulator). The server code is now plain sockets and
passed JVM + browser tests.

## What changed in 1.2.0

### Connection reliability

- The headset server now reports six real states: **Initializing**, **Starting
  server**, **Waiting for connection**, **Connected**, **Disconnected**, and
  **Connection failed**. A start can no longer stay on “Starting” forever.
- Server start runs on worker threads with a 7 second bind timeout, a 2.5 second
  loopback health check (`/api/health`), and a 12 second watchdog. Failures show
  the exact cause, such as port 8765 already in use.
- Fixed UDP discovery binding its socket on the Android main thread (Android
  blocks network socket setup there, so discovery could silently fail). Socket
  setup and receiving now run only on the discovery worker thread.
- Wi-Fi IP detection now checks network interfaces, `ConnectivityManager`
  `LinkProperties`, and the Wi-Fi service in that order. The address refreshes
  every 3 seconds and on network changes. `Refresh info` re-checks the address
  and health check and restarts the server if needed.
- Home shows the full website URL, QR code, headset IP, port, connection code,
  copy button, refresh button, and current connection state in one panel.
- Starting from a stopped or failed state is one tap. Disconnected and Failed
  are separate states instead of looking like a running server.

### Interface

- Refined dark theme with flat graphite panels, one blue accent, smaller corner
  radii, no decorative gradients or glow cards, and consistent spacing.
- All buttons, headings, status badges, tabs, and pad labels use single-line
  horizontal text with ellipsis or auto-size. No letter stacking.
- Pad grid uses adaptive columns (2 to 6) based on panel width, with one-line
  auto-sizing pad labels.
- Music transport rows scroll horizontally instead of squeezing labels.
- The PC website uses the same restrained colors and flat cards, with flattened
  pad colors, smaller radii, and no background glow shapes.

### Testing

- Added `StreamHubTest` (6 JVM tests) for the state machine and URL rules.
- Android JVM tests: 13/13. Node tests: 13/13. Browser checks: 67 + 24.
- Android lint: 0 errors. The new APK was built but not launched on a real
  Quest in this workspace; see the verification table below.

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
 │  uploads → Web Audio mix     │   WS JSON + PCM      │  Built-in HTTP + WebSocket  │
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
as `v1.2.2` is pushed. The release APK is **debug-signed**, which is fine for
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
   adb install -r VRMicPlayer-v1.2.2.apk
   ```
3. Open **VR Mic Player** from the App Library.

The app is a standard Android 2D app shown in a VR panel. It is not an
immersive OpenXR app. A foreground service keeps the stream alive when you open
a game; whether Horizon OS keeps it alive under memory pressure depends on the
headset and was not tested here.

## Use the app and controller

### 1. Headset: Home

1. Keep the headset and controller device on the same Wi-Fi.
2. Open VR Mic Player. The connection server starts automatically. The status
   moves through **Initializing** → **Starting server** → **Waiting for
   connection**. If it cannot start, it shows **Connection failed** with the
   exact reason.
3. The **Connect your device** panel shows:
   - the full website URL, for example `http://192.168.1.50:8765/?code=ABC234`;
   - the headset IP address and port as separate values;
   - the six-character connection code;
   - a QR code that opens the same link;
   - **Refresh info** to re-check Wi-Fi and restart the server if needed.
4. If the address says **No Wi-Fi address**, connect the headset to Wi-Fi and
   tap **Refresh info**. If it says **Connection failed**, read the error card,
   tap **Try again**, or change the port in **Settings**.
5. When a controller joins, the state changes to **Connected**, and the
   connected device card shows the controller name.
6. If Windows and the headset are on different networks, the page cannot reach
   the headset directly. See [Troubleshooting](docs/TROUBLESHOOTING.md#pc-and-headset-are-on-different-networks).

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
- **Soundboard:** tap a pad, or press keys **1–9** and **0** to play the first
  ten pads. **Edit pads**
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

- **Soundboard:** pads come from the connected controller. Tap to play, or use
  a connected physical keyboard: keys **1–9** and **0** play the first ten pads.
  Long-press to favorite, use search and categories, or press **Stop all**.
  Editing names, colors, icons, and sounds happens on the controller.
- **Music:** play/pause, stop, previous, next, loop, and progress. These send
  commands to the controller; the audio still comes back through the stream.
- **Connections:** live connection state, start/stop/retry, disconnect, code,
  website URL, QR, network details, PC steps, and a note about different
  networks.
- **Settings:** change the server port (use this if port 8765 is busy), make a
  new pairing code, read audio details. A new code disconnects the current
  controller and invalidates old links.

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

Tested in this workspace on 18 December 2026. Nothing here was tested on a
physical Meta Quest, on a real LAN, or in a real multiplayer game.

| Check | Result | What was actually verified |
| --- | --- | --- |
| Node tests (`npm test`) | **PASS — 13/13** | 4 protocol tests, 6 relay tests, 3 discovery tests |
| Browser end-to-end (`npm run test:e2e`) | **PASS — 67 checks** | Main controller flow in headless Microsoft Edge on Windows with real generated media |
| PC → headset browser test (`tests/e2e-remote.test.js`) | **PASS — 24 checks** | PC page served by one relay connects to a separate headset relay, streams audio, receives headset commands, disconnects and reconnects |
| Android unit tests (`./gradlew testDebugUnitTest`) | **PASS — 18/18** | 3 pairing/PCM tests + 5 pad/keybind/discovery tests + 6 connection state/URL tests + 4 embedded server tests |
| Kotlin server browser check | **PASS (desktop JVM + Edge)** | The real PC page loaded from the new Kotlin server, rejected a wrong code, connected with the right code, and showed the dashboard (ran in 1.2.1; server code unchanged in 1.2.2) |
| PC pad keybind check | **PASS (headless Edge)** | Quick pads showed key badges 1–8; pressing **1** produced real PCM audio (peak 10866/32767); pressing **2** inside a text input did not play a pad; no page errors |
| Android debug APK (`./gradlew assembleDebug`) | **PASS — BUILD SUCCESSFUL** | 13,648,564-byte APK; debug-signed; `com.vrmicplayer.app` 1.2.2 (versionCode 5); compileSdk 35, targetSdk 34, minSdk 29; web assets and 8 WAV pads packaged |
| Android lint (`./gradlew lintDebug`) | **PASS — 0 errors** | Non-blocking warnings only (hardcoded layout text, unused old resources, dependency updates, style hints) |
| Virtual headset in browser | **PASS (simulated)** | Relay sink received valid PCM and status; same protocol as the Kotlin server |
| Web UI visual check | **VIEWED (headless)** | Desktop Dashboard, Connection Settings, Soundboard, and 390 × 844 mobile Dashboard screenshots were reviewed for the 1.2.0 theme; the 1.2.1 change only edits the version label |
| Launch of 1.2.2 APK on a real Quest | **NOT TESTED HERE** | No headset or Android emulator here; compiled, signed, packaged, and badging/asset checks passed only |
| 1.2.2 VR screens on a real headset | **NOT TESTED HERE** | Android layouts compiled; the new key badge and hint were not viewed on a headset |
| Headset keybinds with a real keyboard | **NOT TESTED HERE** | `PadKeybinds` mapping passed a JVM test; `dispatchKeyEvent` on a Quest with a physical or Bluetooth keyboard was not run here |
| Real server auto-start and Wi-Fi recovery on Quest | **NOT TESTED HERE** | The socket server passed JVM tests and a desktop browser test; the real Android service, `ServerSocket`, and `ConnectivityManager` on Horizon OS did not run here |
| Real headset audio / LAN delay | **NOT TESTED HERE** | No headset on this workspace; no latency number is claimed |
| PCVR virtual-cable microphone in a game | **NOT TESTED HERE** | Output selector worked in headless Edge; no cable or game used |
| Standalone game microphone | **NOT SUPPORTED** | Blocked by Horizon OS permissions; see the microphone guide |

Full evidence and a manual test plan for a real headset:
**[docs/TESTING.md](docs/TESTING.md)**.

### What the Android JVM tests checked

`PairingTest` (3), `VrPadTest` (5), `StreamHubTest` (6), and `RelayServerTest`
(4):

- pairing code alphabet, normalization, constant-time match
- PCM packet sizes and big-endian sequence number
- discovery request/reply parsing, malformed reply rejection, pad sanitizing
  and encode/decode round trip
- pad keybinds: top-row digits 1–9 and 0, numeric keypad 0–9, and rejection of
  other keys (letters, space)
- pad keybinds: top-row digits 1–9 and 0, numeric keypad 0–9, and rejection of
  other keys (letters, space)
- **connection state machine:** all six phases and their labels; real URL only
  while Waiting or Connected; no fake address while Initializing, Starting,
  Failed, or without Wi-Fi; Failed always clears the starting flag and has an
  error; controller connect/disconnect moves Connected ↔ Waiting; audio warning
  does not replace the server phase
- **embedded server:** serves `/api/health` and static assets with correct
  content types and headers, rejects path traversal and non-GET requests,
  rejects a wrong pairing code with close code 4003, sends the welcome message,
  pairs a controller, answers ping with pong, relays binary PCM packets, syncs
  volume/status/soundboard pads, sends headset commands, replaces an old
  controller with close code 4001, handles fragmented text frames, ping/pong,
  and a clean close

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
PairingTest:     tests="3" failures="0" errors="0"
VrPadTest:       tests="4" failures="0" errors="0"
StreamHubTest:   tests="6" failures="0" errors="0"
RelayServerTest: tests="4" failures="0" errors="0"
```

Checks on the APK itself:

- `apksigner verify` passed with APK Signature Scheme v2 and the
  `CN=Android Debug` certificate.
- `aapt2 dump badging` reports package `com.vrmicplayer.app`, versionName
  `1.2.2`, versionCode `5`, compileSdk 35, targetSdk 34, minSdk 29, label
  `VR Mic Player`. Permissions: internet, network/Wi-Fi state, change Wi-Fi
  multicast state (for discovery), foreground service, notifications.
- The APK contains `assets/index.html`, `styles.css`, all five JavaScript
  modules, and all eight `sounds/*.wav` pads. The APK is 13,648,564 bytes.
- The server now binds a standard `ServerSocket` on a worker thread and starts
  accepting connections at once. There is no Ktor engine and no desktop-only
  Java API (`java.lang.management`) in the APK. A 12 second state watchdog still
  guards the UI. If the selected port is busy, the service tries the next 9
  ports before it shows an error. Discovery binds its UDP socket on a worker
  thread, not the Android main thread.
- Lint result: 0 errors, 143 non-blocking warnings. See
  [docs/TESTING.md](docs/TESTING.md#lint-result).
- A local copy is at `dist/VRMicPlayer-1.2.2-debug.apk` for sideloading.
  `dist/` is ignored by git; use GitHub Releases to distribute it.

**The 1.2.2 APK was not launched on a Quest in this workspace.** It compiled
and packaged. The socket server passed JVM tests plus a headless Edge
connection test on the desktop JVM in 1.2.1. The real Android server, discovery
responder, background service, key events, and screens did not run on Android
here.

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
| Embedded server | Built-in HTTP + WebSocket server on `java.net.ServerSocket` (no external server library) |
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
git tag v1.2.2
git push origin v1.2.2
```

The workflow needs `contents: write` permission, which is set in the file.

`.github/workflows/web.yml` runs `npm test` and the browser E2E tests (main and
PC-to-headset) in Chromium on pushes and pull requests.

## Project structure

```
.
├─ android/                         Android app (Kotlin)
│  ├─ app/src/main/java/com/vrmicplayer/app/
│  │  ├─ MainActivity.kt            Five-screen VR panel, soundboard, music, keyboard shortcuts, QR, settings
│  │  ├─ StreamService.kt           Foreground service, Wi-Fi address refresh, notifications
│  │  ├─ RelayServer.kt             Built-in HTTP + WebSocket server on standard sockets, headset commands
│  │  ├─ DiscoveryResponder.kt      UDP responder for PC controller discovery
│  │  ├─ VrPad.kt                   Pad sync codec + discovery reply protocol
│  │  ├─ PcmPlayer.kt               AudioTrack low-latency monitor
│  │  ├─ StreamHub.kt               Phases, shared UI state, real URL rules
│  │  ├─ Pairing.kt                 Pairing code + PCM packet rules
│  │  └─ QrCode.kt                  QR bitmap generator
│  ├─ app/src/main/res/layout/      activity_main + screen_home/soundboard/music/connections/settings
│  └─ app/src/test/                 JVM unit tests (PairingTest, VrPadTest, StreamHubTest)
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
- The 1.2.2 APK is debug-signed. A Play/Horizon Store release would need your
  own release keystore and store review.
- The PC and headset must be on the same reachable local network for direct
  control. If they are on different Wi-Fi networks, subnets, or a VPN, use the
  same Wi-Fi or a phone hotspot. For PCVR, use Link/Air Link/USB and the PC
  controller's monitor output with a virtual audio cable instead of expecting
  this page to cross networks. Port forwarding is not supported because the
  local protocol is unencrypted and the pairing code is short.
- The controller page and audio use unencrypted HTTP/WebSocket on the local
  network. Discovery returns the headset name and port only, not the code, but
  any device on the same LAN can query discovery. Do not expose port 8765 or UDP
  41234 to the internet; the pairing code is not designed for hostile networks.
- Some Wi-Fi networks block UDP broadcasts (client isolation or guest Wi-Fi).
  The PC page then finds no headset automatically; enter the headset IP shown on
  the Home or Connections screen, plus the code, by hand.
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
