# Build checklist

Live status of the VR Mic Player project, version 1.2.2.

## 1.2.2 keyboard shortcuts

- [x] Add `PadKeybinds` mapping: keys 1–9 play pads 1–9, key 0 plays pad 10 (top row and numeric keypad)
- [x] Headset: `MainActivity.dispatchKeyEvent` sends `trigger_pad` for the bound pad; ignored for key repeats, Ctrl/Alt/Meta, and while a text field has focus
- [x] PC controller page: keys 1–9 and 0 play the first ten pads; ignored while typing, while a dialog or routing guide is open, and in Edit pads mode
- [x] Key badges on headset pads and PC Soundboard / quick pads; hint text names the keys
- [x] Add a `PadKeybinds` JVM test (VrPadTest now 5 tests)
- [x] Check the PC keybind in headless Edge: keys shown 1–8, key 1 produced PCM audio, typing in an input did not play a pad
- [x] Bump app to 1.2.2 (versionCode 5); update README, testing, troubleshooting, checklist, and release notes
- [ ] Test headset keybinds with a physical or Bluetooth keyboard on a real Quest

## 1.2.1 server start fix

- [x] Identify why the headset could show “Failed” with no website: Ktor 2.3.12 on Android was the main suspect
- [x] Replace Ktor with a built-in HTTP + WebSocket server on standard `java.net.ServerSocket` / `Socket`
- [x] Remove Ktor and SLF4J dependencies; APK shrank from 19.6 MB to 13.7 MB
- [x] Start succeeds as soon as the listening socket binds (no in-app health gate blocking the URL)
- [x] Keep loopback `/api/health` for `Refresh info` using `Proxy.NO_PROXY`
- [x] Automatically try the next 9 ports when the selected port is busy, and show the real port
- [x] Keep the same web assets, pairing rules, close codes (4001/4002/4003), JSON messages, soundboard pads, and PCM packets
- [x] Add `RelayServerTest` with 4 JVM tests: HTTP assets/health/traversal, wrong-code 4003, full pairing + audio + commands + replace 4001, fragmented frames + ping/pong + clean close
- [x] Run the real PC page in headless Edge against the new Kotlin server (desktop JVM): wrong code fails, correct code connects, dashboard appears
- [x] Update README, protocol, testing, troubleshooting, checklist, and release notes for 1.2.1
- [x] Copy the APK to `dist/VRMicPlayer-1.2.1-debug.apk` for local sideloading

## Earlier 1.2.0 work (kept)

- [x] Six real phases: Initializing, Starting server, Waiting for connection, Connected, Disconnected, Connection failed
- [x] Never show a URL or QR unless the server is running with a real IP and code
- [x] Fix discovery: UDP socket setup and bind run on the discovery worker thread, not the Android main thread
- [x] IP detection: sorted interfaces, ConnectivityManager LinkProperties, Wi-Fi fallback; refresh every 3 seconds and on network changes
- [x] Home shows full URL, IP, port, code, QR, copy, refresh, and state
- [x] Different-network guidance on the Connections screen and in docs
- [x] Refined graphite/blue VR and PC theme; horizontal-text safeguards; adaptive 2–6 column pad grid; scrollable music transport rows

## Automated checks

- [x] `npm test` — 13/13 pass (protocol, relay, discovery)
- [x] Android JVM unit tests — 18/18 pass (PairingTest 3, VrPadTest 5, StreamHubTest 6, RelayServerTest 4)
- [x] Headless Edge + Kotlin server check — wrong code rejected, correct code connected, dashboard shown
- [x] `./gradlew assembleDebug` — BUILD SUCCESSFUL; APK 13,648,564 bytes; version 1.2.2 (versionCode 5)
- [x] `./gradlew lintDebug` — BUILD SUCCESSFUL, 0 errors (non-blocking warnings only)
- [x] APK asset check: web assets and 8 WAV pads packaged; no Ktor or `ManagementFactory` classes in the dex
- [x] Main browser E2E (67 checks) and PC → separate headset E2E (24 checks) passed, re-run for 1.2.2
- [x] Headless Edge keybind check — key badges 1–8 on quick pads; key 1 streamed PCM (peak 10866/32767); typing 2 in an input did not play a pad; no page errors

## Hardware checks (not available in this workspace)

- [ ] Install and launch the 1.2.2 APK on a real Quest
- [ ] Connect a physical or Bluetooth keyboard to the Quest, open VR Mic Player, and press 1–9 and 0 on the Soundboard screen; confirm the matching pad plays
- [ ] Confirm auto-start reaches Waiting for connection and shows the website URL (no “Failed” state)
- [ ] Open the displayed URL on a PC on the same Wi-Fi and connect with the pairing code
- [ ] View Home, Soundboard, Music, Connections, Settings on a real headset and confirm no vertical text
- [ ] Scan Wi-Fi from the PC page to a real Quest; test manual address fallback
- [ ] Turn Wi-Fi off and on; confirm Refresh info updates the URL and PC reconnect works
- [ ] Occupy the chosen port and confirm the app switches to the next port and shows it
- [ ] Hear audio in the headset on a real LAN and measure delay
- [ ] Verify background service behavior in a game
- [ ] Verify the PCVR virtual-cable microphone in a real game
- [ ] Verify standalone microphone routing in a real multiplayer game — blocked: not possible with normal Quest permissions

## Notes

- The standalone Quest APK plays a local monitor. It cannot make another app's
  microphone carry its audio. This is a Horizon OS restriction, not an untested
  feature that is claimed to work.
- Unrun hardware checks are listed in `docs/TESTING.md`. They are not counted as
  passes.
- The APK is debug-signed. Pushing the `v1.2.2` tag builds it again in GitHub
  Actions and attaches it to a GitHub Release.

## Last updated

Version 1.2.2: added keyboard shortcuts (1–9, 0) for the first ten pads on the
headset app and the PC controller page, key badges on bound pads, a PadKeybinds
JVM test, a headless Edge keybind check, and docs. Android tests 18/18, Node
tests 13/13, browser E2E 67 + 24 passed. Headset hardware key events remain
untested in this workspace.
