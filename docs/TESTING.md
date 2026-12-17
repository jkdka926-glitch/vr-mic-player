# Testing

Results from this workspace on 17 December 2026. Tests that could not be run
on real hardware are marked **NOT RUN**. They are not counted as passes.

## Automated checks that ran

| Command | Result | Evidence |
| --- | --- | --- |
| `npm test` | **PASS — 10 tests, 0 failures** | Node test runner: 4 protocol tests and 6 relay tests |
| `npm run test:e2e` | **PASS — 57 checks** | Real headless Microsoft Edge 159 on Windows, generated media, relay acting as the headset sink |
| `./gradlew testDebugUnitTest` | **PASS — 3 tests, 0 failures** | JUnit XML: pairing code alphabet, normalization and constant-time match, PCM packet validation and sequence parsing |
| `./gradlew assembleDebug` | **PASS — BUILD SUCCESSFUL** | APK 19,459,357 bytes; v2 signature verified; debug certificate; package `com.vrmicplayer.app` 1.0.0; compileSdk 35, targetSdk 34, minSdk 29 |
| `apksigner verify` | **PASS** | APK Signature Scheme v2 verified; `CN=Android Debug` |
| `aapt2 dump badging` | **PASS** | Label `VR Mic Player`; expected permissions only |
| APK asset check | **PASS** | `assets/index.html`, `styles.css`, 5 JS modules (including the worklet), and all 8 `sounds/*.wav` files are packaged |
| `./gradlew lintDebug` | See [lint result](#lint-result) | Android lint report |

The browser test used Microsoft Edge. CI uses Playwright Chromium, which may
lack M4A/AAC and MP4 codecs; the test detects unsupported formats and prints
them as skipped.

### Lint result

`./gradlew --no-daemon lintDebug` completed with **BUILD SUCCESSFUL: 0 errors,
60 warnings**. Warning types: 35 `HardcodedText` (UI strings in the layout are
not extracted to `strings.xml` yet), 6 `UnusedResources`, 4 `GradleDependency`
(newer library versions exist), and one each of `ObsoleteSdkInt`,
`RedundantLabel`, `Overdraw`, `OldTargetApi`, `MonochromeLauncherIcon`,
`LabelFor`, `DisableBaselineAlignment`, and `DataExtractionRules`. None block
the build or install. The full report is generated at
`android/app/build/reports/lint-results-debug.html`.

### What the tests cover

Relay and protocol (`tests/relay.test.js`, `tests/protocol.test.js`):

- code normalization, format detection, packet build/validate, time and byte
  formatting
- controller page, health endpoint, asset MIME types, missing-code privacy,
  traversal blocked, POST rejected
- wrong code and wrong role get `4003` and an error message
- welcome payload, PCM forwarded byte-for-byte, malformed binary ignored
- volume/mute/status forwarding with clamping, ping and pong
- second controller replaces the first (`4001`), old controller cannot stream,
  dropped controller reconnects and streaming resumes, last state is kept
- headset disconnect closes the controller with `4002`

Browser (`tests/e2e.test.js`):

- the list of 57 checks is in the README section
  [What the browser test checked](../README.md#what-the-browser-test-checked)
- the relay is a **virtual headset sink** in this test. The audio was inspected
  as PCM packets (non-silent peaks around 16500–17800 of 32767), not heard
  through a speaker or a Quest.

Android JVM tests (`PairingTest.kt`):

- pairing codes use only the 32 unambiguous characters
- normalization and matching behave like the browser implementation
- PCM packet sizes and big-endian sequence number match the browser format

## Build checks that ran

```bash
# Android
./gradlew --no-daemon assembleDebug testDebugUnitTest
# JDK 17.0.21, Gradle 8.9, Android SDK Platform 35, Build-Tools 35.0.0
```

The built APK is also copied to `dist/VRMicPlayer-1.0.0-debug.apk` for local
sideloading. `dist/` is ignored by git; GitHub Releases is the distribution
path.

## Not run on real hardware

There is no Meta Quest, no Android emulator, no virtual audio cable, and no
multiplayer game in this workspace. These checks were **not run**:

| Requirement | Status | Why / what was checked instead |
| --- | --- | --- |
| VR application launches on a Quest | **NOT RUN** | No headset or emulator. Compile, packaging, resources, manifest and APK signature passed. |
| Phone connects to the VR APK | **NOT RUN** | The controller passed the browser test and a 390 × 844 phone viewport test against the Node relay, not against the Android server running on a Quest. |
| Computer connects to the VR APK | **NOT RUN** | Desktop Edge connected to the Node relay. The Kotlin relay implements the same protocol and compiled, but did not run here. |
| Audio streams with minimal delay on a LAN | **NOT RUN** | No headset and no LAN path were measured. The design uses 48 kHz stereo, 20 ms packets, a 3-packet queue, and a 40 ms target `AudioTrack` buffer. No latency number is claimed. |
| Formats in a real Quest game/headset | **NOT RUN** | WAV, MP3, OGG, M4A, WebM video audio and MP4 video audio passed in headless Edge. Decoding happens in the browser and the same `web/` files are packaged in the APK. |
| Volume and mute on a real headset | **NOT RUN** | Browser commands reached the relay; Kotlin calls `AudioTrack.setVolume` and applies mute. The on-screen controls compiled but were not touched on a Quest. |
| Video audio extraction on a real headset | **NOT RUN** | WebM and MP4 audio tracks produced correct PCM in Edge. |
| Reconnect after Wi-Fi interruption on a Quest | **NOT RUN** | Automatic reconnect passed in the browser test (forced socket drop) and in relay tests (terminated socket). Real Wi-Fi loss was not tested. |
| Microphone routing in a real multiplayer game (standalone) | **NOT SUPPORTED / NOT RUN** | Blocked by Horizon OS. See [MICROPHONE_ROUTING.md](MICROPHONE_ROUTING.md). |
| PCVR virtual-cable microphone in a real game | **NOT RUN** | The output selector listed and selected a device in headless Edge. No virtual cable or game was available. |

## Manual test plan for a real Quest

Use this list after sideloading `dist/VRMicPlayer-1.0.0-debug.apk` or a release
APK. Mark a step only after you see or hear the result.

### A. Install and launch

- [ ] `adb devices` lists the headset as `device`.
- [ ] `adb install -r VRMicPlayer-1.0.0-debug.apk` reports `Success`.
- [ ] **VR Mic Player** opens to a dark panel with a 6-character code, QR code,
      link, status pill, microphone notice, monitor mix, and settings.
- [ ] The status is **Waiting for controller** (or **Controller connected**
      after pairing). No error text is shown.
- [ ] Put on the headset and play a VR game after pairing. Return to the app:
      is the foreground service still running and is the pairing page still
      reachable from the phone? Record the result; this depends on Horizon OS.

### B. Pair from a phone

- [ ] Scan the QR code with the phone camera and open the link in Chrome.
- [ ] The page says **Connected to …** and the headset says
      **Connected: Chrome on Android**.
- [ ] If the phone browser blocks the page, check that both devices are on the
      same Wi-Fi without client isolation.
- [ ] In the headset, press **New code**, then **Pair** again with the old tab:
      the old tab must stop and ask for the new code.

### C. Pair from a computer

- [ ] Open the link in Chrome or Edge on the same Wi-Fi. The first tab shows
      **Replaced by another controller** and stops streaming.
- [ ] Pair again from the computer and confirm the name in the headset.

### D. Sound, formats, volume, and mute

- [ ] Tap each default soundboard pad. Each should play in the headset and in
      the monitor if it is on.
- [ ] Upload one file of each kind: MP3, WAV, OGG, M4A, and a video with audio.
- [ ] Play each file; confirm audio in the headset and a moving seek bar.
- [ ] Move the controller volume slider from 100% to 20%; confirm the headset
      volume changes. The slider in the headset should move too.
- [ ] Press **Mute** in the controller; confirm silence. Press again to restore.
- [ ] Press **Mute** in the headset; confirm silence and that the controller
      still shows it is sending frames.
- [ ] Press **Pause** in the controller: confirm silence within a moment. Press
      **Stop**: confirm the seek bar resets.

### E. Playlist, loop, video, and edits

- [ ] Add two tracks to the playlist and play the first. Confirm the second
      starts automatically after the first ends.
- [ ] Turn loop on for a track shorter than 5 seconds. Confirm it repeats.
- [ ] Play a video file. Confirm only audio plays in the headset; the video
      frames do not need to appear.
- [ ] Tap **Edit pads**, rename a pad, assign an uploaded song, save, and test
      it. Reload the controller page: the upload, playlist, and pads should
      still be there.
- [ ] With the controller on the headset's LAN IP, open the monitor section:
      output selection may be disabled. With the Node relay at
      `http://localhost:8765` in Chrome/Edge on a computer, output selection
      should list devices. Record what you see.

### F. Reconnect

- [ ] Start a long track. Turn phone Wi-Fi off for about 2 seconds, then on.
      The controller should show **Reconnecting…**, then **Connected**, and
      audio should resume. The headset code must stay the same.
- [ ] With Wi-Fi still on, stop sharing in the headset. The controller should
      stop and wait for pairing, not loop forever.

### G. Microphone routing

Standalone Quest:

- [ ] Join a multiplayer game's voice chat. Confirm the headset's game
      microphone does **not** carry the clips. This is the expected result.
- [ ] Do not record this as a failure of the APK. Record it as the platform
      limit described in [MICROPHONE_ROUTING.md](MICROPHONE_ROUTING.md).

PCVR with a virtual audio cable (optional):

- [ ] Run `npm start` on the PC. Open `http://localhost:8765/?code=...` in
      Chrome or Edge on the PC.
- [ ] Turn on **Monitor on this device**, select **CABLE Input** (or
      VoiceMeeter Input), and play a pad. Confirm the Windows sound meter for
      CABLE Output moves.
- [ ] In SteamVR / the game, select **CABLE Output** as the microphone. Ask
      another player whether they hear the pad clearly.
- [ ] If your real voice must be mixed in, use VoiceMeeter or a hardware mixer
      and repeat the test.
