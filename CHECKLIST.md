# Build checklist

Live status of the VR Mic Player project, version 1.2.0.

## Connection fixes and redesign

- [x] Inspect the server startup path and identify why the UI could stay on “Starting”
- [x] Run Ktor server start on a worker thread with a 7 second timeout, then verify `http://127.0.0.1:<port>/api/health` (2.5 second limit)
- [x] Add a 12 second state watchdog and concrete error text in the service
- [x] Replace the starting/running booleans with six real phases: Initializing, Starting server, Waiting for connection, Connected, Disconnected, Connection failed
- [x] Never show a URL or QR unless the server is running with a real IP and code
- [x] Fix discovery: move UDP socket setup and bind off the Android main thread to the discovery worker
- [x] Improve local IP detection: sorted interfaces, ConnectivityManager LinkProperties, Wi-Fi fallback
- [x] Refresh IP every 3 seconds and on network changes; add Refresh info action with health re-check and restart
- [x] Show full URL, IP, port, code, QR, copy, refresh, and state on Home
- [x] Add different-network guidance on the Connections screen and in docs
- [x] Refine VR UI theme: graphite panels, one blue accent, flat surfaces, smaller radii, consistent spacing
- [x] Force horizontal text: single-line styles on all buttons, headings, badges, and tabs
- [x] Replace fixed 4-column pad grid with adaptive 2–6 columns and one-line auto-size pad labels
- [x] Replace squeezed music transport row with horizontally scrollable button rows
- [x] Refine PC website palette, flat cards, pad colors, radii, and remove background glow
- [x] Update README, protocol, testing, troubleshooting, checklist, and release notes for 1.2.0

## Automated checks

- [x] `npm test` — 13/13 pass (protocol, relay, discovery)
- [x] Main browser E2E — 67 checks pass in headless Edge
- [x] PC → separate headset browser E2E — 24 checks pass in headless Edge
- [x] Android JVM unit tests — 13/13 pass (PairingTest 3, VrPadTest 4, StreamHubTest 6)
- [x] `./gradlew assembleDebug` — BUILD SUCCESSFUL; APK 19,595,860 bytes; version 1.2.0 (versionCode 3)
- [x] `./gradlew lintDebug` — BUILD SUCCESSFUL, 0 errors (143 non-blocking warnings)
- [x] APK signature v2 verified; badging and packaged assets checked
- [x] Web UI visual check — desktop Dashboard, Connection Settings, Soundboard, and 390 × 844 mobile Dashboard reviewed after the theme refresh
- [x] Copy the APK to `dist/VRMicPlayer-1.2.0-debug.apk` for local sideloading

## Hardware checks (not available in this workspace)

- [ ] Install and launch the 1.2.0 APK on a real Quest
- [ ] Confirm auto-start reaches Waiting for connection and never sticks on Starting
- [ ] View Home, Soundboard, Music, Connections, Settings on a real headset and confirm no vertical text at different panel sizes
- [ ] Check that the displayed URL opens the PC page and the QR opens the same URL on a phone
- [ ] Scan Wi-Fi from the PC page to a real Quest; test manual address fallback
- [ ] Turn Wi-Fi off and on; confirm Refresh info updates the URL and PC reconnect works
- [ ] Force a port failure and confirm the error card, Try again, and port change recovery
- [ ] Hear audio in the headset on a real LAN and measure delay
- [ ] Verify background service behavior in a game
- [ ] Verify the PCVR virtual-cable microphone in a real game
- [ ] Verify standalone microphone routing in a real multiplayer game — blocked: not possible with normal Quest permissions

## Notes

- The standalone Quest APK plays a local monitor. It cannot make another app's
  microphone carry its audio. This is a Horizon OS restriction, not an untested
  feature that is claimed to work.
- The test relays are virtual headsets. They prove protocol, browser decoding,
  PC-to-headset targeting, and PCM output, not real Quest speaker audio or the
  real Android server.
- Unrun hardware checks are listed in `docs/TESTING.md`. They are not counted as
  passes.
- The APK is debug-signed. Pushing the `v1.2.0` tag builds it again in GitHub
  Actions and attaches it to a GitHub Release.

## Last updated

Version 1.2.0: server timeout/health check/watchdog and state machine, discovery
main-thread fix, improved IP detection, full connection panel on Home, refined
VR and PC visual theme, horizontal-text safeguards, adaptive pads, new JVM
tests, Android build/lint, and docs. Hardware checks remain unrun in this
workspace.
