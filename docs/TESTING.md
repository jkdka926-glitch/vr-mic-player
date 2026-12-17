# Testing

Results from this workspace on 17 December 2026, for version 1.1.0. Checks that
could not be run on real hardware are marked **NOT RUN**. They are not counted
as passes.

## Automated checks that ran

| Command | Result | Evidence |
| --- | --- | --- |
| `npm test` | **PASS — 13 tests, 0 failures** | Node test runner: 4 protocol, 6 relay, 3 discovery tests |
| `node tests/e2e.test.js` | **PASS — 67 checks** | Headless Microsoft Edge on Windows, generated media, relay as virtual headset sink |
| `node tests/e2e-remote.test.js` | **PASS — 24 checks** | PC page from one relay connects to a separate headset relay, streams PCM, receives headset commands |
| `./gradlew testDebugUnitTest` | **PASS — 7 tests, 0 failures** | JUnit XML: PairingTest 3, VrPadTest 4 |
| `./gradlew assembleDebug` | **PASS — BUILD SUCCESSFUL** | APK 19,580,198 bytes; package `com.vrmicplayer.app` 1.1.0 (versionCode 2); compileSdk 35, targetSdk 34, minSdk 29 |
| `apksigner verify` | **PASS** | APK Signature Scheme v2 verified; `CN=Android Debug` |
| `aapt2 dump badging` | **PASS** | Label `VR Mic Player`; versionName 1.1.0; versionCode 2; expected permissions |
| APK asset check | **PASS** | `assets/index.html`, `styles.css`, `js/app.js`, `js/pcm-worklet.js`, and all 8 `sounds/*.wav` are packaged |
| `./gradlew lintDebug` | See [lint result](#lint-result) | Android lint report |
| Web UI visual check | **VIEWED (headless)** | Screenshots of dashboard, soundboard, connection settings (desktop) and dashboard, soundboard (390 × 844 mobile) were reviewed. Minor mobile transport and topbar spacing issues found in the first pass were fixed and rechecked |
| Android UI visual check | **NOT RUN** | No headset or Android emulator here; new panels were compiled, not viewed |

The first desktop transport row on mobile wrapped Next and Loop onto a second
row. The mobile CSS now uses a balanced two-row grid (Prev, Play, Pause, Next /
Stop, Loop), and the top bar shrinks the connection pill so the title never
overlaps it.

### Lint result

`./gradlew --no-daemon lintDebug` completed with **BUILD SUCCESSFUL: 0 errors**.
There are non-blocking warnings, mostly `HardcodedText` (UI text is still kept
inline in layouts), `UnusedResources` (old drawables no longer used by the new
UI), `GradleDependency` (newer library versions exist), plus style hints such
as `ClickableViewAccessibility`, `Autofill`, `VectorPath`, `OldTargetApi`,
`MonochromeLauncherIcon`, `RedundantLabel`, `ObsoleteSdkInt`, and
`DisableBaselineAlignment`. None block the build or install. The full report is
at `android/app/build/reports/lint-results-debug.html`.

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

Android JVM tests (`PairingTest.kt`, `VrPadTest.kt`):

- pairing-code alphabet, normalization and constant-time match
- PCM packet sizes and big-endian sequence number
- discovery request/reply parsing and malformed reply rejection
- pad JSON sanitizing, duplicate removal, color clamp, kind normalization,
  optional emoji/label defaults, 64-pad cap, encode/decode round trip

The tests do **not** run the Kotlin relay or the new Android screens on a
device. The Node relays and Android relay share the wire protocol; the Node
relay is the virtual headset in browser tests. Audio is inspected as PCM
packets, not heard through a speaker.

## Build checks that ran

```bash
# Android (JDK 17.0.21, Gradle 8.9, Android SDK Platform 35, Build-Tools 35.0.0)
./gradlew --no-daemon assembleDebug testDebugUnitTest lintDebug
BUILD SUCCESSFUL
```

The built APK is copied to `dist/VRMicPlayer-1.1.0-debug.apk` for local
sideloading. `dist/` is ignored by git; GitHub Releases is the distribution
path.

## Not run on real hardware

There is no Meta Quest, no Android emulator, no virtual audio cable, and no
multiplayer game in this workspace. The user installed version 1.0.0 on a Quest;
this 1.1.0 APK was not installed or launched here. These checks are **NOT RUN**:

| Requirement | Status | Why / what was checked instead |
| --- | --- | --- |
| VR application launches (1.1.0) | **NOT RUN** | No headset or emulator. Compile, resources, manifest, signature and APK packaging passed. |
| VR dashboard and five screens display correctly | **NOT RUN** | New Android layouts compiled; not viewed on a headset. |
| Phone connects to the VR APK | **NOT RUN** | Controller passed browser tests against Node relays, not against the Kotlin server on a Quest. |
| PC page discovers a real Quest over Wi-Fi | **NOT RUN** | Discovery passed against a fake UDP responder on loopback. Real Wi-Fi broadcast and the Android responder did not run here. |
| PC page connects to the VR APK | **NOT RUN** | The exact page → separate WebSocket target flow passed with two Node relays. The Android server did not run here. |
| Audio streams with low delay on a LAN | **NOT RUN** | No headset and no LAN path measured. The design uses 48 kHz stereo, 20 ms packets, a 3-packet queue and a 40 ms target `AudioTrack` buffer. No latency number is claimed. |
| Formats decoded and played on a Quest | **NOT RUN** | WAV, MP3, OGG, M4A, WebM and MP4 passed in headless Edge. Same web assets are packaged in the APK. |
| Headset Soundboard, Music, search/favorites controls | **NOT RUN** | Kotlin compiled; no headset input tests. |
| Volume, mute, disconnect, reconnect on real devices | **NOT RUN** | Protocol behavior passed with relays; real Wi-Fi loss and Android UI clicks were not tested. |
| Microphone routing in a real multiplayer game (standalone) | **NOT SUPPORTED / NOT RUN** | Blocked by Horizon OS. See [MICROPHONE_ROUTING.md](MICROPHONE_ROUTING.md). |
| PCVR virtual-cable microphone in a real game | **NOT RUN** | Output selector worked in headless Edge. No virtual cable or game was available. |

## Manual test plan for a real Quest

Use this list after installing `dist/VRMicPlayer-1.1.0-debug.apk` or the
`v1.1.0` release APK. Mark a step only after you see or hear the result.

### A. Install and launch

- [ ] Install the APK from the headset Files app or with `adb install -r`.
- [ ] Open **VR Mic Player**. The new dark UI shows the top bar, five nav
      buttons (Home, Soundboard, Music, Connections, Settings), and Home.
- [ ] Home shows the logo, large Connect/Stop pairing button, QR, code,
      connected-device card, now-playing card, volume slider, Mute button, and
      microphone notice. No text overlaps or is cut off.
- [ ] Tap each nav button. Each screen opens with a smooth transition and the
      selected button is highlighted.

### B. Pair from a phone

- [ ] Press **Connect** if pairing is stopped. Status becomes **Waiting**.
- [ ] Scan the QR code with the phone camera and open the link in Chrome.
- [ ] The page says **Connected to …** and the headset Home says
      **Controller connected**. Connections shows the same device name.
- [ ] Tap a pad on the phone; sound plays in the headset. Tap a pad on the
      headset Soundboard; the phone plays that pad and its audio returns.

### C. PC page and discovery

- [ ] On the PC, run `npm start` and open `http://localhost:8765/` in Chrome or
      Edge. The page must open **Connection Settings**, not a fake dashboard.
- [ ] Press **Scan Wi-Fi**. If the headset appears under “Find a headset on
      Wi-Fi”, press **Use** and type the code. If it does not appear, enter the
      headset address and code by hand. Press **Connect to headset**.
- [ ] The page switches to Dashboard and the headset says **Controller
      connected**. The PC page shows the remote headset address in Connection
      Settings.
- [ ] Enter a wrong code once: confirm a clear error appears and the status is
      not connected. Then reconnect with the right code.
- [ ] Press **Disconnect** on the PC page: the headset returns to Waiting. Press
      **Connect to headset** again with the same address/code: confirm it
      reconnects.
- [ ] Reload the bare PC page. Confirm it opens Connection Settings again and
      offers the saved address; it must not show a connected VR state.

### D. Sound and controls

- [ ] On the PC Dashboard, upload one MP3, WAV, OGG, M4A, and a video. Confirm
      audio files appear in Music Library and the video appears in Video Audio.
- [ ] Play each file. Confirm audio in the headset and a moving progress bar.
- [ ] Use the headset Music screen: Play/Pause, Previous, Next, Stop, Loop.
      Confirm the PC page transport state and progress follow.
- [ ] Move the volume slider on either device. Confirm the other device follows.
- [ ] Press Mute on either device. Confirm silence appears on the other device
      and toggles back.
- [ ] On the PC Soundboard, edit a pad (name, icon, color, sound), add a pad, and
      delete one. Confirm the headset Soundboard updates.
- [ ] On the headset Soundboard, search, switch categories, long-press a pad to
      favorite it, use Favorites, and tap Stop all.
- [ ] Add two tracks to the playlist and play the first. Confirm auto-advance.
      Turn loop on for a short track and confirm it repeats.

### E. PC monitor and PCVR microphone

- [ ] In Connection Settings on `http://localhost:8765/`, turn on **Monitor on
      this PC** and pick a virtual cable input from the dropdown.
- [ ] Play a pad. Confirm the Windows meter for the cable's recording side
      moves. This should work with or without a headset connection.
- [ ] In SteamVR / the game, select the cable recording device as microphone and
      ask another player whether they hear the clip.

### F. Reconnect and background

- [ ] Start a long track, turn phone Wi-Fi off for ~2 seconds, then on. Confirm
      **Reconnecting…** then **Connected**, and audio resumes.
- [ ] Open a VR game while audio is streaming. Return to VR Mic Player and
      check whether the foreground service is still running. Record the result;
      this depends on Horizon OS.
- [ ] Put on the headset and test a real multiplayer game's microphone on
      standalone. Confirm the clips do **not** reach the game microphone. This
      is the expected platform limit; do not mark it as a successful mic test.
