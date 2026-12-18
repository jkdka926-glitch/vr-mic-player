# Testing

Results from this workspace on 18 December 2026, for version 1.2.2. Checks that
could not run on real hardware are marked **NOT RUN**. They are not counted as
passes.

## Automated checks that ran

| Command | Result | Evidence |
| --- | --- | --- |
| `npm test` | **PASS — 13 tests, 0 failures** | Node test runner: 4 protocol, 6 relay, 3 discovery tests |
| `node tests/e2e.test.js` | **PASS — 67 checks** | Headless Microsoft Edge on Windows, generated media, relay as virtual headset sink (re-run for 1.2.2) |
| `node tests/e2e-remote.test.js` | **PASS — 24 checks** | PC page from one relay connects to a separate headset relay, streams PCM, receives headset commands (re-run for 1.2.2) |
| PC keybind browser check | **PASS** | Headless Edge against the Node relay: quick pads showed key badges 1–8; pressing **1** produced real PCM (peak 10866/32767); pressing **2** inside a text input did not play a pad; 0 page errors |
| `./gradlew testDebugUnitTest` | **PASS — 18 tests, 0 failures** | JUnit XML: PairingTest 3, VrPadTest 5, StreamHubTest 6, RelayServerTest 4 |
| Kotlin server browser check | **PASS (ran in 1.2.1)** | Headless Edge loaded the real PC page from the new Kotlin server (desktop JVM), wrong code rejected, correct code connected and showed the dashboard; server code unchanged in 1.2.2 |
| `./gradlew assembleDebug` | **PASS — BUILD SUCCESSFUL** | APK 13,648,564 bytes; package `com.vrmicplayer.app` 1.2.2 (versionCode 5); compileSdk 35, targetSdk 34, minSdk 29 |
| APK content check | **PASS** | No `io.ktor` or `java.lang.management` classes in dex; `assets/index.html` shows Version 1.2.2 |
| `aapt2 dump badging` | **PASS** | Label `VR Mic Player`; versionName 1.2.2; versionCode 5; expected permissions |
| APK asset check | **PASS** | `assets/index.html`, `styles.css`, `js/app.js`, `js/pcm-worklet.js`, and all 8 `sounds/*.wav` are packaged |
| `./gradlew lintDebug` | **PASS — 0 errors** | 143 non-blocking warnings; see [lint result](#lint-result) |
| Web UI visual check | **VIEWED (headless)** | Screenshots of Dashboard, Connection Settings, and Soundboard at 1440 px, plus the 390 × 844 mobile Dashboard, were reviewed after the 1.2.0 theme change |
| Android UI visual check | **NOT RUN** | No headset or Android emulator here; layouts compiled and were not viewed |

The website screenshots use local monitor-only mode (`?standalone=1&code=...`).
The page honestly labels that mode as “Local PC relay (monitor only), not a VR
headset”. The new palette is graphite with one blue accent, flat cards, smaller
radii, flat pad colors, and no background glow layers.

### Lint result

`./gradlew --no-daemon lintDebug` completed with **BUILD SUCCESSFUL: 0 errors**
and **143 warnings**. Warnings are non-blocking: mostly `HardcodedText` (UI text
is kept inline in layouts), `UnusedResources` (old drawables no longer used by
the new UI), `GradleDependency` (newer library versions exist), and style hints
such as `ClickableViewAccessibility`, `Autofill`, `VectorPath`, `OldTargetApi`,
`MonochromeLauncherIcon`, `RedundantLabel`, `ObsoleteSdkInt`, and
`DisableBaselineAlignment`. None block the build or install. The full report is
at `android/app/build/reports/lint-results-debug.html`.

### What was fixed for the connection problems

0. **“Connection failed” and no website in 1.2.0:** the headset server used
   Ktor 2.3.12, which has known Android runtime problems and was the main
   suspect after both the 1.1.0 “Starting forever” state and the 1.2.0 “Failed”
   state. In 1.2.1 the embedded server is a small built-in HTTP + WebSocket
   server on `java.net.ServerSocket`. The APK no longer contains Ktor, SLF4J, or
   any `java.lang.management` call. `RelayServer.start()` now succeeds when the
   socket binds, and `StreamService` automatically tries the next 9 ports when
   the chosen port is busy. The old loopback health check could turn a running
   server into “Failed”; `Refresh info` still checks `/api/health` (with
   `Proxy.NO_PROXY`).
1. **Stuck “Starting” state (fixed in 1.2.0):** server startup used a single
   coroutine path with no hard timeout, and the UI could remain in a starting
   flag. `StreamService` now has a 12 second watchdog that moves to `FAILED`
   with a concrete error message.
2. **Discovery could not work on a real device:** `DiscoveryResponder.start()`
   bound its `DatagramSocket` on the Android main thread. Android throws
   `NetworkOnMainThreadException` for that, and the exception was swallowed.
   Socket setup, multicast lock, bind, and receive now run on the worker thread.
3. **IP detection was weak:** the old code relied on network interfaces, then a
   deprecated Wi-Fi call. It now checks sorted network interfaces (Wi-Fi first),
   then ConnectivityManager `LinkProperties`, then the Wi-Fi service. It
   refreshes every 3 seconds and when the default network changes.
4. **PC information was hidden:** Home only showed a QR code, a code, and a copy
   button. Home now shows the full website URL, separate headset IP and port,
   connection code, QR code, copy button, refresh button, and a real state.

These fixes are compiled and unit-tested at the state-machine level, but the
real Android service and sockets were **not executed on a Quest or emulator**
here.

### What the tests cover

Node tests (`tests/relay.test.js`, `tests/protocol.test.js`,
`tests/discovery.test.js`):

- code normalization, format detection, packet build/validate, time and byte
  formatting
- discovery request/reply parsing, broadcast collection against a fake UDP
  responder, empty result on timeout
- controller page, health endpoint (`embedded:false`, `discoveryPort`), asset
  MIME types, missing-code privacy, traversal blocked, POST rejected
- wrong code and wrong role get `4003` and an error message
- welcome payload, PCM forwarded byte-for-byte, malformed binary ignored
- volume/mute/status forwarding with clamping, position/duration sync,
  soundboard pad sanitizing/sync event, ping and pong
- second controller replaces the first (`4001`), old controller cannot stream,
  dropped controller reconnects and streaming resumes, last state is kept
- headset disconnect closes the controller with `4002`

Android JVM tests (`PairingTest.kt`, `VrPadTest.kt`, `StreamHubTest.kt`):

- pairing-code alphabet, normalization and constant-time match
- PCM packet sizes and big-endian sequence number
- discovery request/reply parsing, malformed reply rejection
- pad JSON sanitizing, duplicate removal, color clamp, kind normalization,
  optional emoji/label defaults, 64-pad cap, encode/decode round trip
- all six connection phases and their user-facing labels
- fake-address prevention: `shareUrl` is empty while Initializing, Starting,
  Failed, Disconnected, or Waiting without a Wi-Fi IP; it appears only after a
  successful start with an IP and code
- Failed clears the starting flag, records the error, and clears the URL; a
  failed server ignores late IP updates
- controller connect/disconnect moves Connected ↔ Waiting without losing the
  server URL
- a non-fatal audio warning does not replace the server phase

Browser main test (`tests/e2e.test.js`, 67 checks):

- PC monitor-only mode opens correctly and explicitly says it is not a VR
  headset; six sidebar sections; view switching
- WAV, MP3, OGG, M4A, WebM video audio, MP4 video audio each stream real
  non-silent PCM (peaks about 16500–17800 of 32767), advance seek, send status,
  and go silent after Pause
- separate Music Library and Video Audio lists; mini player on non-dashboard
  views; recently played and dashboard quick pads
- playlist add, auto-advance, loop repeat, Next
- volume/mute commands; monitor toggle, output selection (2 outputs listed in
  headless Edge)
- soundboard pad playback, rename, custom pad with emoji + color + uploaded OGG
- forced socket drop → automatic reconnect → audio resumes
- reload → uploads, playlist and pads restored → restored MP3 plays
- 390 × 844 touch viewport: no horizontal overflow; Play/Pause each 108 px wide
  on one row; pad tap streams audio
- no uncaught page errors

PC-to-headset test (`tests/e2e-remote.test.js`, 24 checks):

- the bare PC page opens in Connection Settings, `embedded:false`, no target,
  no fake connection; address and code fields are visible; `/api/discover`
  responds
- wrong code shows an error and stays in Connection Settings
- correct address + code connects to a separate headset relay, showing
  `Remote Quest 3` and Dashboard; the target port is the headset's port
- soundboard pads (8) sync to the headset relay
- an uploaded WAV plays and real PCM reaches the separate headset sink
- title, duration, and position sync; mini player is visible
- headset commands pause, resume, loop on/off, stop, and trigger pad; pad audio
  returns to the headset
- disconnect closes the headset connection; reconnect works with saved address
  and code; bare-page reload does not auto-connect; saved address is offered
- no uncaught page errors

The Node relays and the Android relay share the wire protocol; the Node relay is
the virtual headset in the main browser E2E tests. Audio is checked as PCM
packets, not heard through a speaker. In 1.2.1 the Kotlin server itself also
passed 4 JVM protocol tests and a headless Edge connection test on the desktop
JVM (real PC page served by the Kotlin server, wrong code rejected, right code
connected, dashboard shown).

## Not run on real hardware

There is no Meta Quest, no Android emulator, no virtual audio cable, and no
multiplayer game in this workspace. These checks are **NOT RUN**:

| Requirement | Status | Why / what was checked instead |
| --- | --- | --- |
| VR application launches (1.2.2) | **NOT RUN** | No headset or emulator. Compile, resources, manifest, and APK packaging passed. |
| Headset keybinds with a physical or Bluetooth keyboard | **NOT RUN** | `PadKeybinds` mapping passed a JVM test; key event delivery and `dispatchKeyEvent` on a Quest were not run here. |
| Service auto-starts the server on app open | **NOT RUN** | Kotlin compiled; socket server and state machine tested on JVM. Service, Android `ServerSocket`, and permissions did not run on a device. |
| Server start timeout/health check on Horizon OS | **NOT RUN** | Logic compiled; not exercised on Android. |
| Real IP appears on Home | **NOT RUN** | IP detection compiled; real Wi-Fi interfaces / ConnectivityManager not executed here. |
| QR code opens the exact website URL | **NOT RUN** | QR generation existed and compiled; not scanned from a real screen. URL logic tested on JVM. |
| VR dashboard and five screens display correctly | **NOT RUN** | New layouts compiled; not viewed on a headset. |
| No vertical text on every VR screen | **NOT RUN (static safeguards only)** | All buttons/headings use `singleLine` + ellipsize styles; pad labels are one-line auto-sized; music rows and tabs scroll horizontally; adaptive pad columns 2–6. Real rendering at all Quest window sizes was not viewed. |
| Permanent “Starting” is gone on a real device | **NOT RUN** | Watchdog, 7 s start timeout, 2.5 s health check, and JVM state tests exist; device behavior not observed. |
| Phone connects to the VR APK | **NOT RUN** | Controller passed browser tests against Node relays, not against the Kotlin server on a Quest. |
| PC page discovers a real Quest over Wi-Fi | **NOT RUN** | Discovery passed against a fake UDP responder on loopback. The fixed Android discovery thread did not run here. |
| PC page connects to the VR APK | **NOT RUN** | The exact page → separate WebSocket target flow passed with two Node relays. The Android server did not run here. |
| Audio streams with low delay on a LAN | **NOT RUN** | No headset and no LAN path measured. No latency number is claimed. |
| Volume, mute, disconnect, reconnect on real devices | **NOT RUN** | Protocol behavior passed with relays; real Wi-Fi loss and Android UI clicks were not tested. |
| 1.2.2 APK on a Quest | **NOT RUN** | A local debug copy is built at `dist/VRMicPlayer-1.2.2-debug.apk`; install and launch were not possible here. |
| PCVR virtual-cable microphone in a real game | **NOT RUN** | Output selector worked in headless Edge. No virtual cable or game was available. |
| Microphone routing in a real multiplayer game (standalone) | **NOT SUPPORTED / NOT RUN** | Blocked by Horizon OS. See [MICROPHONE_ROUTING.md](MICROPHONE_ROUTING.md). |

## Manual test plan for a real Quest

Use this list after installing `VRMicPlayer-v1.2.2.apk` from the release or
`dist/VRMicPlayer-1.2.2-debug.apk`. Mark a step only after you see or hear the
result.

### A. Launch, auto-start, and connection information

- [ ] Install the 1.2.2 APK over the old version (see README update steps).
- [ ] Open **VR Mic Player**. The new graphite UI opens on Home.
- [ ] Watch the status: **Initializing** → **Starting server** → **Waiting for
      connection**. It must reach a final state within a few seconds. If it
      fails, it must show **Connection failed** with an error card, never stay on
      “Starting”.
- [ ] Home shows the **Connect your device** panel with a full URL like
      `http://192.168.x.x:8765/?code=XXXXXX`, a headset IP, port `8765`, a
      6-character code, and a QR code.
- [ ] The URL opens in a PC browser on the same Wi-Fi and loads the PC
      controller page.
- [ ] Tap **Refresh info**. The link stays valid (or updates if the Wi-Fi IP
      changed), and a toast appears.
- [ ] Tap **Copy link**; paste it into a note or browser to confirm the copied
      URL matches the displayed URL.
- [ ] Turn off Wi-Fi on the Quest. Within a few seconds Home shows **Waiting for
      connection** with “No Wi-Fi address”; no stale URL is shown. Turn Wi-Fi
      back on and tap **Refresh info**; the real URL returns.
- [ ] Open **Settings**, read the version (`1.2.2`), and check the port field.
      Change the port to another value (for example 8766), tap **Apply port**;
      Home updates to the new port and the server restarts. Change it back to
      8765.
- [ ] Tap **New pairing code**; the displayed code and QR change, and the old
      link stops working.

### B. Screen layout and no vertical text

- [ ] Check each tab at the default window size: **Home**, **Soundboard**,
      **Music**, **Connections**, **Settings**.
- [ ] Resize the panel or move closer to change its size. Confirm no word is
      stacked letter by letter on any button, heading, tab, code, URL, status
      line, pad label, or error message.
- [ ] On Soundboard with 8 pads, confirm pads are in 2–6 columns with horizontal
      labels. Resize narrower; confirm the column count drops and labels stay on
      one line (they shrink or end with …).
- [ ] On Music, confirm transport buttons stay horizontal. If the panel is too
      narrow, the row scrolls sideways instead of stacking letters.
- [ ] Confirm long error text wraps by words inside the error panel.

### C. Pair from a phone

- [ ] Scan the QR on Home with the phone camera. It opens the URL with the code
      filled in, and shows **Connected**.
- [ ] Headset Home changes to **Connected** and shows the phone browser name.
- [ ] Tap a pad on the phone; sound plays in the headset. Tap a pad on the
      headset Soundboard; the phone plays that pad and audio returns.

### D. PC page and discovery

- [ ] On the PC, run `npm start` and open `http://localhost:8765/` in Chrome or
      Edge. The page must open **Connection Settings**, not a fake dashboard.
- [ ] Press **Scan Wi-Fi**. If the headset appears under “Find a headset on
      Wi-Fi”, press **Use** and type the code. If it does not appear, enter the
      headset IP from Home and the code by hand. Press **Connect to headset**.
- [ ] The page switches to Dashboard and the headset Home says **Connected**.
- [ ] Enter a wrong code once: confirm a clear error appears and the status is
      not connected. Then reconnect with the right code.
- [ ] Press **Disconnect** on the PC page: headset returns to **Waiting for
      connection**. Press **Connect to headset** again: confirm it reconnects.
- [ ] Reload the bare PC page. It must open Connection Settings again and offer
      the saved address; it must not show a connected VR state.

### E. Sound and controls

- [ ] Upload one MP3, WAV, OGG, M4A, and a video. Confirm audio files appear in
      Music Library and the video appears in Video Audio.
- [ ] Play each file. Confirm audio in the headset and a moving progress bar.
- [ ] Use the headset Music screen: Play/Pause, Previous, Next, Stop, Loop.
      Confirm the PC page transport and progress follow.
- [ ] Move the volume slider on either device. Confirm the other device follows.
- [ ] Press Mute on either device. Confirm silence appears on the other device
      and toggles back.
- [ ] Edit a pad (name, icon, color, sound), add a pad, and delete one. Confirm
      the headset Soundboard updates.
- [ ] On the headset Soundboard, search, switch categories, long-press a pad to
      favorite it, use Favorites, and tap Stop all.
- [ ] Add two tracks to the playlist and play the first. Confirm auto-advance.
      Turn loop on for a short track and confirm it repeats.

### F. Failure and recovery

- [ ] With audio playing, turn phone Wi-Fi off for about 2 seconds, then on.
      Confirm **Reconnecting…** then **Connected**, and audio resumes.
- [ ] Stop the server on Home (or Connections) and confirm **Disconnected** with
      no URL. Tap **Start server** and confirm it returns to **Waiting for
      connection** and a real URL.
- [ ] If you can occupy port 8765 on the Quest with another app, open VR Mic
      Player and confirm Home shows **Connection failed** with the port message.
      Tap **Try again**, then choose a free port in Settings.
- [ ] Open a VR game while audio is streaming. Return to VR Mic Player and check
      whether the foreground service is still running. Record the result.

### G. Keybinds

- [ ] On the PC page Soundboard, confirm each pad shows a key badge (1–9, 0).
      Press **1** while not typing: the first pad plays on the headset and the
      monitor. Press **0**: the tenth pad plays. Click a text field and press a
      number: no pad plays and the number is typed.
- [ ] Connect a USB or Bluetooth keyboard to the Quest. Open VR Mic Player and
      press **1** on any screen: the first pad plays. Press **0**: the tenth pad
      plays (if the controller has ten pads). Focus the search field on
      Soundboard and press **1**: the character is typed and no pad plays.
- [ ] Repeat while another VR game is the active window: the pad does not play,
      because VR Mic Player is not the active app.

### H. PCVR microphone and standalone mic limit

- [ ] On `http://localhost:8765/`, **Connection Settings** → **Monitor on this
      PC** → choose the virtual cable input. Play a pad and confirm the cable
      recording meter moves.
- [ ] In SteamVR / the game, select the cable recording device as microphone and
      ask another player whether they hear the clip.
- [ ] On standalone Quest in a real multiplayer game, confirm clips do **not**
      reach the game microphone. This is expected; do not mark it as a
      successful mic test.
