# Troubleshooting

## First checks

- Both devices are on the same Wi-Fi network. Guest Wi-Fi and many public
  networks block device-to-device traffic (client isolation).
- The headset app is open or running in the background. The pairing code on
  screen matches the code in the browser URL or pairing dialog.
- The controller page was opened from the URL shown in the headset app
  (`http://<quest-ip>:8765/?code=XXXXXX`). A different port or IP will not work.
- The headset did not change the code after the page was opened. A new code
  disconnects the old controller by design.

## Pairing and connection

### The controller says "Wrong pairing code"

The code has six characters. It never contains `I`, `O`, `0`, or `1`. Check the
headset screen. Press **New code** in the headset only when you want to drop the
current controller; it invalidates old QR codes and links.

### The page loads on the phone, but the status stays on "Reconnecting…"

- Confirm the page came from the headset app's embedded server, not from the
  Node relay on a computer. These are two separate servers. The Node relay code
  on your computer does not pair with the Android app.
- Confirm the controller page URL uses the same IP and port as the headset
  screen.
- Disable mobile data temporarily on the phone, or turn off "smart network
  switch"/"Wi-Fi assistant" features that move traffic to cellular when Wi-Fi
  has no internet. The controller needs only local Wi-Fi; internet is not used.
- Check the router for AP isolation / client isolation. Turn it off or use a
  phone hotspot that both devices join.
- On a computer, allow Node.js or the browser through the firewall for private
  networks. For the Node relay, allow TCP port 8765 (or the port you chose).
- Make sure a VPN on the phone or headset is not routing local traffic away.

### The QR code will not scan

Open the phone camera and point it at the QR code, or type the short URL printed
under the code in the headset app. Make the VR panel larger if the code is too
small. Some camera apps open the link only after you tap the banner.

### "Replaced by another controller"

Only one controller can send audio at a time. Opening the link in a second tab
or device takes over the session. Close the extra tab. Press **Pair** in the
first tab if you want to take it back.

### The headset closed the connection

This happens when you press **Stop sharing**, press **New code**, restart the
server, or the headset service restarts. Press **Start sharing** in the headset
and pair again with the new link or code. The controller does not loop forever
when the headset intentionally disconnects it.

### The Node relay will not start

- `Port 8765 is already in use. Try: npm start -- --port 8766`. Use the new port
  in the browser URL.
- Locked-down phone networks: run `npm start` on the computer and open the
  printed LAN URL on the phone.

## Audio

### No sound in the headset, but the controller shows frames

- Check the headset monitor volume slider and the Mute button. They apply to
  the local monitor.
- Check the volume slider in the controller. It also sends a volume command to
  the headset.
- Confirm the headset's media volume is up in the Quest quick settings.
- Make sure the controller is actually playing: the now-playing panel shows a
  moving seek bar and the stream pill says **Streaming · 48 kHz stereo**.
- Check the stats line in the headset: received frames should increase.

### Audio is delayed or choppy

- Use a 5 GHz Wi-Fi band if possible. Keep the phone or computer close to the
  router.
- Bluetooth headsets add their own delay on top of Wi-Fi and Web Audio. Wired
  audio or the Quest speakers have less delay.
- Close other tabs that are playing audio. The controller sends every mixed
  source.
- The stream is 48 kHz stereo, about 384 KB/s (3 Mbps) including packet
  headers. A congested 2.4 GHz network can cause drops. The stats line shows
  dropped packets.
- When a connection is bad, the app drops packets instead of buffering them, so
  delay does not grow. Gaps are preferable to lag.
- On a phone using the headset's embedded server, the page is plain HTTP, so it
  uses the ScriptProcessor capture path. That works on Android Chrome, Edge,
  Firefox, and Safari, with slightly more delay than the AudioWorklet path used
  on localhost/HTTPS.

### A file will not play

- The browser, not the headset, decodes the file. Supported formats depend on
  the browser: Chrome and Edge on Windows/Mac/Android play MP3, WAV, OGG, M4A,
  and the audio track of common MP4/WebM videos.
- Firefox and Safari may not decode M4A/AAC or some MP4 video audio. If a file
  fails there, use Chrome or Edge, or convert it to MP3/OGG/WAV.
- Files over 300 MB are rejected to protect browser memory.
- A video without an audio track obviously sends no audio.
- A file's extension and MIME type decide whether it is accepted. Renaming a
  text file to `.mp3` does not make it playable.

### The "Monitor on this device" output dropdown is disabled

Output device selection needs Chrome or Edge in a secure context: `https://` or
`http://localhost`. A page served from `http://192.168.x.x` (the headset's LAN
address) is not secure, so the browser hides output devices. For PCVR virtual
cable routing, run the Node relay on the PC and open
`http://localhost:8765/?code=...`.

### Phone uploads disappeared

Uploads are stored in IndexedDB in that browser for that origin. Private
browsing, "clear site data", a different browser, or a different IP/port origin
has its own empty storage. Use the same URL and browser. The Node relay and the
headset server do not share upload storage.

## Microphone and game voice

### Other players cannot hear the clips in a standalone Quest game

This is expected. See [MICROPHONE_ROUTING.md](MICROPHONE_ROUTING.md). A normal
Android app on Horizon OS cannot inject audio into another app's microphone.

Do not try to fix this by turning up the Quest speakers and hoping the game
microphone hears them. That adds echo and noise. Use the PCVR virtual cable
route or a hardware microphone mixer instead.

### PCVR: the game does not hear the virtual cable

- Use Chrome or Edge on `http://localhost:8765`. On a LAN IP or plain non-HTTPS
  remote page, the output selector is unavailable.
- Confirm **Monitor on this device** is on and the cable's **playback** device
  (for example CABLE Input) is selected.
- In Windows Sound settings and in the game/SteamVR voice settings, select the
  cable's **recording** device (for example CABLE Output) as the microphone.
- Close other apps that hold the cable as a microphone.
- A single cable carries the soundboard only. Mix your real microphone with
  VoiceMeeter if you want voice and clips together.

## Headset app

### Headset screen says "No Wi-Fi address found"

Connect the Quest to Wi-Fi and reopen the app. If the address still does not
show, open the headset browser and check the IP under Wi-Fi settings. The app
tries standard network interfaces and Wi-Fi information; some networks hide the
address.

### Port 8765 is already in use or "Could not start the server"

Enter a different port from 1024 to 65535 in **Settings → Wi-Fi port** and press
**Apply**. Update your bookmarks and QR codes after the port change. Android
may block ports below 1024 for apps.

### The app stops when I open a VR game

The app runs a foreground service with a notification to keep the server and
audio path alive. Headset vendors can still limit background apps, and memory
pressure can stop any service. Check the notification after launching the game.
If the service was killed, reopen VR Mic Player, press **Start sharing** if
needed, and pair again. This behavior could not be tested on a physical Quest
in this project.

### No pairing notification appears

On Android 13 and newer, allow notifications when asked. The streaming service
still runs if you deny it, but its status is then hidden from the notification
drawer.

## Development

### `generate:fixtures` or `test:e2e` fails about ffmpeg

Run the install script once, then rerun the test:

```
npm install
node node_modules/ffmpeg-static/install.js
npm run test:e2e
```

On Linux CI, install Playwright Chromium with `npx playwright install --with-deps chromium`.
On Windows, the test uses Microsoft Edge when it is installed. Override with
`PW_CHANNEL=chrome`, `PW_CHANNEL=msedge`, or `PW_CHANNEL=chromium`.

### Android build cannot find the SDK

Set `ANDROID_HOME` (or create `android/local.properties` with
`sdk.dir=/absolute/path/to/Android/Sdk`) and install platform 35 and build-tools
35.0.0. Use JDK 17. Then run `./gradlew assembleDebug` from the `android`
folder.
