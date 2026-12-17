# Build checklist

Live status of the VR Mic Player project, version 1.1.0.

## Redesign and connection repair

- [x] Inspect the existing UI and connection code; identify why the PC page could not reach the headset
- [x] Add explicit PC-to-headset target selection (address + code) instead of tying the socket to `location.host`
- [x] Add UDP Wi-Fi discovery on the headset (port 41234) and `GET /api/discover` on the PC controller host
- [x] Add `embedded` server role to `/api/health` so PC monitor-only mode is never shown as a VR headset
- [x] Refresh the headset Wi-Fi address while the service runs
- [x] Improve wrong-code, unreachable-target, disconnect, and reconnect states
- [x] Extend protocol: pad sync, position/duration, loop, headset remote commands
- [x] Redesign VR UI: Home, Soundboard, Music, Connections, Settings
- [x] Redesign PC website: sidebar with Dashboard, Soundboard, Music Library, Playlists, Video Audio, Connection Settings
- [x] Add pad color, icon, name, file assignment, search/categories/favorites, stop-all, recently played, quick pads, mini player
- [x] Preserve working audio playback, uploads, playlists, looping, volume/mute, monitor selection, QR pairing, persistence
- [x] Update README, protocol, testing, troubleshooting, microphone routing guide, checklist, and release notes

## Automated checks

- [x] `npm test` — 13/13 pass (protocol, relay, discovery)
- [x] Main browser E2E — 67 checks pass in headless Edge
- [x] PC → separate headset browser E2E — 24 checks pass in headless Edge
- [x] Android JVM unit tests — 7/7 pass (PairingTest 3, VrPadTest 4)
- [x] `./gradlew assembleDebug` — BUILD SUCCESSFUL; APK 19,580,198 bytes; version 1.1.0 (versionCode 2)
- [x] `./gradlew lintDebug` — BUILD SUCCESSFUL, 0 errors (warnings only)
- [x] APK signature v2 verified; badging and packaged assets checked
- [x] Web UI visual check — desktop and 390 × 844 mobile screenshots reviewed; two mobile spacing issues fixed and rechecked
- [x] Copy the APK to `dist/VRMicPlayer-1.1.0-debug.apk` for local sideloading

## Hardware checks (not available in this workspace)

- [ ] Install and launch the 1.1.0 APK on a real Quest
- [ ] View Home, Soundboard, Music, Connections, Settings on a real headset
- [ ] Scan Wi-Fi from the PC page to a real Quest; test manual address fallback
- [ ] Hear audio in the headset on a real LAN and measure delay
- [ ] Test real Wi-Fi drop reconnect and background service in a game
- [ ] Verify the PCVR virtual-cable microphone in a real game
- [ ] Verify standalone microphone routing in a real multiplayer game — blocked: not possible with normal Quest permissions

## Notes

- The standalone Quest APK plays a local monitor. It cannot make another app's
  microphone carry its audio. This is a Horizon OS restriction, not an untested
  feature that is claimed to work.
- The test relays are virtual headsets. They prove protocol, browser decoding,
  PC-to-headset targeting, and PCM output, not real Quest speaker audio.
- Unrun hardware checks are listed in `docs/TESTING.md`. They are not counted as
  passes.
- The APK is debug-signed. Pushing the `v1.1.0` tag builds it again in GitHub
  Actions and attaches it to a GitHub Release.

## Last updated

Version 1.1.0: redesign, PC-to-headset connection and discovery, protocol sync,
automated checks, lint, APK build, and docs complete. Hardware checks remain
unrun in this workspace.
