# Build checklist

Live status of the VR Mic Player project.

- [x] Inspect the workspace and available build tools
- [x] Confirm Meta Quest microphone limits from public sources
- [x] Write the shared audio protocol and PCM capture worklet
- [x] Build the browser controller (upload, soundboard, playlist, video audio, monitor)
- [x] Build the Node relay server
- [x] Build the Android app with an embedded relay, QR pairing, playback and foreground service
- [x] Add microphone-routing status and the closest legitimate alternatives
- [x] Add GitHub Actions build and release workflows
- [x] Write README, installation guide, troubleshooting guide and license
- [x] Run relay and protocol tests — 10/10 pass
- [x] Run browser tests with real audio and video files — 57 checks pass in Edge
- [x] Build the Android APK — `assembleDebug` and 3 unit tests pass; APK v2 signature verified
- [x] Copy the APK to `dist/VRMicPlayer-1.0.0-debug.apk` for local sideloading
- [ ] Launch the APK on a real Quest — blocked: no headset here
- [ ] Hear audio in the headset / measure LAN delay — blocked: no headset here
- [ ] Verify the PCVR virtual-cable microphone in a real game — blocked: no virtual cable or game here
- [ ] Verify standalone microphone routing in a real multiplayer game — blocked: not possible with normal Quest permissions

## Notes

- The standalone Quest APK plays a local monitor. It cannot make another app's
  microphone carry its audio. This is a Horizon OS restriction, not an untested
  feature that is claimed to work.
- Unrun hardware checks are listed in `docs/TESTING.md`. They are not counted as
  passes.
- The APK is debug-signed. Pushing a `v*` tag builds it again in GitHub Actions
  and attaches it to a GitHub Release.

## Last updated

Step 6: automated tests and APK build complete; hardware checks remain unrun.
