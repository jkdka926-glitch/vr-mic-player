# Troubleshooting

## First checks

- Both devices are on the same Wi-Fi network. Guest Wi-Fi and many public
  networks block device-to-device traffic (client isolation).
- The headset app is open (or its foreground service is running) and the
  pairing code on screen matches the code you typed.
- Phone: use the link or QR shown in the headset app:
  `http://<quest-ip>:8765/?code=XXXXXX`.
- PC: open `http://localhost:8765/` and use **Connection Settings**, not a
  `?code=`-only link. The bare PC relay page is not connected to the headset
  until you select or enter a headset and press **Connect to headset**.
- The PC and the headset are on the same network. A VPN, guest network, or
  different VLAN can block access to the headset's LAN address.
- The headset did not change the code after pairing. A new code disconnects the
  old controller by design.

## PC controller cannot reach the headset

### The PC page opens, but I do not see my headset

- The PC page does not connect to the PC relay. It connects directly to the
  headset app. You must choose a target in **Connection Settings**.
- Press **Scan Wi-Fi** on the Connection Settings page or the Pair/Connect
  button. Make sure the VR app is open and the server is running (Home shows
  **Waiting** or **Controller connected**).
- Some routers block UDP broadcast. If no headset appears, type the headset
  address from the VR app's Connections screen by hand (for example
  `192.168.1.50` or `192.168.1.50:8765`).
- Discovery uses UDP port **41234**. Allow Node.js through Windows Firewall on
  private networks. The headset server uses TCP port **8765** (or your chosen
  port).
- Check that both devices have 192.168.x.x / 10.x.x.x / 172.16–31.x.x addresses
  on the same subnet. A PC on Ethernet and a Quest on a guest Wi-Fi network may
  not be able to reach each other even if both have internet.

### The page stays on “Connection lost — retrying” for a PC target

- Check the address and port. Open the headset browser and try
  `http://<quest-ip>:8765/api/health`; a working server returns JSON with
  `"embedded":true`.
- Confirm the VR app is still running and the server is not stopped.
- Turn off VPNs on the PC and headset.
- On Windows, allow Node.js and the browser on private networks. The PC relay
  itself listens on TCP 8765; the headset listens on its own port 8765.
- Try the other device direction: open the headset link directly on the PC
  (`http://<quest-ip>:8765/?code=...`). If that also fails, it is a network or
  firewall problem, not discovery.

### I opened `http://localhost:8765/?code=...` and it says “not a VR headset”

- That is the old monitor-only link. `?standalone=1` is now explicit, and the
  page correctly labels it as the local PC relay. It does not control the
  Android app.
- For the PCVR virtual-cable route this mode is useful: turn on **Monitor on
  this PC** and pick the cable input.
- To control a real headset from a PC, open `http://localhost:8765/` without
  `code`/`standalone`, go to **Connection Settings**, choose the headset, enter
  its pairing code, and connect. Or open the headset link directly.

### The controller says “Wrong pairing code”

The code has six characters. It never contains `I`, `O`, `0`, or `1`. Check the
headset screen or scan the QR code again. Press **New pairing code** in the
headset only when you want to drop the current controller; it invalidates old
QR codes and links.

### “Replaced by another controller”

Only one controller can send audio at a time. Opening the link in a second tab
or device takes over the session. Close the extra tab. Press **Connect** in the
first tab to take it back if needed.

### The headset closed the connection

This happens when you press **Disconnect**, **Stop pairing**, **New pairing
code**, restart the server, or the headset service restarts. Press **Connect** /
**Start pairing** in the headset and pair again with the new link or code. The
controller does not loop forever when the headset intentionally disconnects it.

### The PC relay will not start

- `Port 8765 is already in use. Try: npm start -- --port 8766` — use the new port
  at `http://localhost:8766/`.
- Another copy of the relay may be running. Close it or choose a new port.

## QR code and pairing

### The QR code will not scan

Open the phone camera and point it at the QR code, or type the URL printed
under the code in the headset Connections screen. Make the panel larger if the
code is too small. Some camera apps open the link only after you tap a banner.

### The headset link shows an old IP address

The app refreshes the Wi-Fi address every 5 seconds. If the IP changed, wait a
few seconds for the QR and link to update, then reopen the link. If no address
appears, connect the Quest to Wi-Fi and reopen the app.

### No pairing code appears after installing

Open VR Mic Player and wait for the server to start. On Home, if pairing is
stopped, press **Connect**. If it still fails, check Settings and the
Connections error message. A different port can help if 8765 is in use.

## Audio

### No sound in the headset, but the controller shows frames

- Check the headset volume slider and Mute button. They apply to the local
  monitor.
- Check the volume slider in the controller. It sends a volume command to the
  headset.
- Confirm the headset's media volume is up in the Quest quick settings.
- Make sure the controller is actually playing: the now-playing panel shows a
  moving seek bar and the stream pill says **Streaming · 48 kHz stereo**.
- On the headset Home or Connections card, the frames-received count should
  increase.

### Audio is delayed or choppy

- Use a 5 GHz Wi-Fi band if possible. Keep the phone, PC, and router close.
- Bluetooth headsets add their own delay on top of Wi-Fi and Web Audio.
- Close other tabs that are playing audio. The controller sends every mixed
  source.
- The stream is 48 kHz stereo, about 384 KB/s (3 Mbps) including packet headers.
  A congested 2.4 GHz network can cause drops. Dropped packet counts are shown
  in the stats lines.
- When the connection is bad, the app drops packets instead of buffering them,
  so delay does not grow. Gaps are preferable to lag.
- On a phone using the headset's embedded server, the page is plain HTTP, so it
  uses the ScriptProcessor capture path. It works on Android Chrome, Edge,
  Firefox, and Safari, with slightly more delay than the AudioWorklet path used
  on localhost/HTTPS.

### A file will not play

- The browser, not the headset, decodes the file. Chrome and Edge on
  Windows/Mac/Android play MP3, WAV, OGG, M4A, and the audio track of common
  MP4/WebM videos.
- Firefox and Safari may not decode M4A/AAC or some MP4 video audio. If a file
  fails there, use Chrome or Edge, or convert it to MP3/OGG/WAV.
- Files over 300 MB are rejected to protect browser memory.
- A video without an audio track sends no audio.
- Video files must be added in **Video Audio**; audio files must be added in
  **Music Library**. The drop zone rejects the other type and says so.

### The “Monitor on this PC” output dropdown is disabled

Output device selection needs Chrome or Edge in a secure context: `https://` or
`http://localhost`. A page served from `http://192.168.x.x` (the headset's LAN
address) is not secure, so the browser hides output devices. For PCVR virtual
cable routing, run the PC controller at `http://localhost:8765/` and open
**Connection Settings** → **Monitor on this PC**.

### The headset Soundboard is empty or will not play

- Pads come from the connected controller. Connect the PC or phone controller
  and open its Soundboard view once; the pads sync automatically.
- If the controller is offline, the headset keeps showing cached pads, but taps
  show “Connect a controller first.”
- A dimmed pad has no sound assigned. Fix it in the controller's pad editor.

### Phone uploads disappeared

Uploads are stored in IndexedDB in that browser for that origin. Private
browsing, “clear site data”, a different browser, or a different IP/port origin
has its own empty storage. Use the same URL and browser. The PC page and the
headset server do not share upload storage.

## Microphone and game voice

### Other players cannot hear the clips in a standalone Quest game

This is expected. See [MICROPHONE_ROUTING.md](MICROPHONE_ROUTING.md). A normal
Android app on Horizon OS cannot inject audio into another app's microphone.
Playing sound through the Quest speakers does not count as microphone routing.

### PCVR: the game does not hear the virtual cable

- Use Chrome or Edge on `http://localhost:8765/`. On a LAN IP or plain non-HTTPS
  remote page, the output selector is unavailable.
- In **Connection Settings**, confirm **Monitor on this PC** is on and the
  cable's playback device (for example CABLE Input) is selected.
- In Windows Sound settings and in the game/SteamVR voice settings, select the
  cable's recording device (for example CABLE Output) as the microphone.
- Close other apps that hold the cable as a microphone.
- A single cable carries the soundboard only. Mix your real microphone with
  VoiceMeeter if you want voice and clips together.

## Headset app

### “No Wi-Fi address found” / no controller link

Connect the Quest to Wi-Fi and reopen the app. The app refreshes the address
every 5 seconds. Some networks hide the address; check the IP under Wi-Fi
settings in the headset browser and enter it by hand on the PC.

### Port is already in use or “Could not start the server”

Open **Settings**, enter a different port from 1024 to 65535, and press
**Apply port**. Update bookmarks and QR codes after the port change. Android may
block ports below 1024 for apps.

### The app stops when I open a VR game

The app runs a foreground service with a notification to keep the server and
audio path alive. Headset vendors can still limit background apps, and memory
pressure can stop any service. Check the notification after launching the game.
If the service was killed, reopen VR Mic Player and press **Connect** if needed.
This behavior could not be tested on a physical Quest in this project.

### No pairing notification appears

On Android 13 and newer, allow notifications when asked. The streaming service
still runs if you deny it, but its status is then hidden from the notification
drawer.

### Soundboard Favorites or Settings did not save

Favorites are stored in the app's local preferences; the last synced pad list is
cached across service restarts. Uploads, playlists, and pad definitions live in
the controller browser, not on the headset.

## Development

### `generate:fixtures` or `test:e2e` fails about ffmpeg

```bash
npm install
node node_modules/ffmpeg-static/install.js
npm run test:e2e
```

On Linux CI, install Playwright Chromium with
`npx playwright install --with-deps chromium`. On Windows, the tests use
Microsoft Edge when installed. Override with `PW_CHANNEL=chrome`,
`PW_CHANNEL=msedge`, or `PW_CHANNEL=chromium`.

### Android build cannot find the SDK

Set `ANDROID_HOME` (or create `android/local.properties` with
`sdk.dir=/absolute/path/to/Android/Sdk`) and install platform 35 and build-tools
35.0.0. Use JDK 17. Then run `./gradlew assembleDebug` from the `android`
folder.
