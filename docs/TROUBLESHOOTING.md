# Troubleshooting

## Connection states on the headset

The VR app now always shows one of six real states on Home:

| State | Meaning | What to do |
| --- | --- | --- |
| **Initializing** | The app is starting its background service and audio player. | Wait a moment. |
| **Starting server** | The local web server is binding its port. | Wait a few seconds; it reaches Waiting for connection with the URL. |
| **Waiting for connection** | The server is running. No controller is connected yet. | Open the website URL or scan the QR code. If IP says “Not connected”, connect Wi-Fi and tap **Refresh info**. |
| **Connected** | A phone or PC controller is paired and sending audio. | Use the controller. |
| **Disconnected** | You stopped the server, or it was stopped. | Tap **Start server**. |
| **Connection failed** | The server could not start, for example no free port was found. | Read the error card. Tap **Try again**. If the port is busy, open **Settings** and choose another port. |

If “Starting server” failed, the error card names the reason, for example:
“Port 8765 is already in use by another app.” or “The server did not finish
starting in time.” The app never leaves you on a starting message without an
error.

## First checks

- The headset server starts automatically when you open VR Mic Player.
- Both devices are on the same Wi-Fi network. Guest Wi-Fi and many public
  networks block device-to-device traffic (client isolation).
- The PC is not on a VPN, a guest network, or a different subnet. See
  [PC and headset are on different networks](#pc-and-headset-are-on-different-networks).
- The pairing code on Home matches the code on the PC page.
- Phone: use the link or QR shown on Home:
  `http://<quest-ip>:8765/?code=XXXXXX`.
- PC: open `http://localhost:8765/` and use **Connection Settings**. The bare PC
  relay page is not connected to the headset until you choose a headset and
  press **Connect to headset**.
- You can also open the headset's own link directly on the PC:
  `http://<quest-ip>:8765/?code=XXXXXX`. That page is served by the headset and
  connects automatically.

## Home shows “No Wi-Fi address” or “Waiting for Wi-Fi”

- Connect the Quest to Wi-Fi. The IP refreshes every 3 seconds and when the
  network changes.
- Tap **Refresh info** on Home. If the server is healthy it keeps running and
  updates the URL; if it is unhealthy it restarts.
- If the address still does not appear, open **Settings** / **Connections** and
  check the network line, or open the Quest Wi-Fi settings to read the IP.
  You can type that IP (and the code) into the PC page by hand.

## Home shows “Connection failed”

- Read the error text. It tells you which port failed and why.
- **Port already in use:** version 1.2.1 automatically tries the next 9 ports
  (8766–8774 by default) and shows the real port it chose. If all of them are
  busy, open **Settings**, enter another port from 1024 to 65535, tap **Apply
  port**, then return to Home. The new URL and QR update.
- **Android blocked the port:** choose a port above 1024, ideally 8765–8790.
- **Server did not start in time:** tap **Try again**. If it repeats, change the
  port in Settings and check that VPN or private-DNS apps are not blocking
  local connections.
- Version 1.2.1 replaces the old Ktor server with a small built-in socket
  server. If 1.2.0 showed “Failed” with no website, install 1.2.1 and try again.
- **Audio warning: …**: the server still runs; the message means the headset
  audio output could not start (for example another app holds the audio
  device). Close other audio apps and reopen VR Mic Player.
- If Home says the server stopped, tap **Start server**.

## PC controller cannot reach the headset

### The PC page opens, but I do not see my headset

- The PC page does not connect to the PC relay. It connects directly to the
  headset app. You must choose a target in **Connection Settings**.
- Press **Scan Wi-Fi**. Make sure VR Mic Player is open and its state is
  **Waiting for connection** or **Connected**.
- Some routers block UDP broadcast. If no headset appears, type the headset IP
  from the headset Home screen by hand (for example `192.168.1.50` or
  `192.168.1.50:8765`).
- Discovery uses UDP port **41234**. Allow Node.js through Windows Firewall on
  private networks. The headset server uses TCP port **8765** (or your chosen
  port).
- The PC and headset must have addresses on the same subnet (for example both
  `192.168.1.x`). A PC on Ethernet and a Quest on guest Wi-Fi may not reach each
  other even if both have internet.

### The page stays on “Connection lost — retrying” for a PC target

- Check the headset state on Home. If it is **Connection failed**, read the error
  card and fix it first.
- Check the address and port on the PC page. Open
  `http://<quest-ip>:<port>/api/health` in the PC browser; a working headset
  returns JSON with `"embedded":true`.
- Confirm the VR app is still running and the server is not stopped.
- Turn off VPNs on the PC, phone, and headset.
- On Windows, allow Node.js and the browser on private networks. The PC relay
  listens on TCP 8765; the headset listens on its own port (default 8765; it is
  a different device, so the same port number is fine).
- If the PC cannot open `http://<quest-ip>:8765/?code=...` directly either, the
  problem is the network or a firewall, not discovery.

### PC and headset are on different networks

Direct control uses your local Wi-Fi only. There is no cloud relay or account.

- The PC and headset cannot discover or connect to each other across different
  Wi-Fi networks, guest networks, subnets, or a VPN.
- Put both devices on the same Wi-Fi, or turn on a phone hotspot and connect both
  the Quest and the PC to that hotspot.
- For PCVR (Link, Air Link, Steam Link, Virtual Desktop, or USB), use the **PC
  controller** instead: run `npm start` on the PC, open
  `http://localhost:8765/?standalone=1&code=...` in Chrome or Edge, and turn on
  **Monitor on this PC** with a virtual audio cable. See
  [MICROPHONE_ROUTING.md](MICROPHONE_ROUTING.md).
- Do **not** forward port 8765 or UDP 41234 from the internet. The protocol is
  unencrypted and the 6-character code is not designed for public networks.

### I opened `http://localhost:8765/?code=...` and it says “not a VR headset”

- That is monitor-only mode. `?standalone=1` is explicit, and the page correctly
  labels it as the local PC relay. It does not control the Android app.
- For the PCVR virtual-cable route this mode is useful: turn on **Monitor on
  this PC** and pick the cable input.
- To control a real headset from a PC, open `http://localhost:8765/` without
  `code`/`standalone`, go to **Connection Settings**, choose the headset, enter
  its code, and connect. Or open the headset link on Home directly.

### The controller says “Wrong pairing code”

The code has six characters. It never contains `I`, `O`, `0`, or `1`. Check the
headset Home screen or scan the QR code again. Press **New pairing code** in
Settings only when you want to drop the current controller; it invalidates old
QR codes and links.

### “Replaced by another controller”

Only one controller can send audio at a time. Opening the link in a second tab
or device takes over the session. Close the extra tab, then press **Connect**
again in the first tab if needed.

### The headset closed the connection

This happens when you press **Disconnect**, **Stop server**, **New pairing
code**, restart the server, or the headset service restarts. The headset goes to
**Waiting for connection**; pair again with the current URL/code. The PC page
does not loop forever when the headset intentionally disconnects it.

### The PC relay will not start

- `Port 8765 is already in use. Try: npm start -- --port 8766` — use the new port
  at `http://localhost:8766/`.
- Another copy of the relay may be running. Close it or choose a new port.

## QR code and pairing

### The QR code will not scan

Open the phone camera and point it at the QR code on Home or Connections. Or
type the URL shown above it on the phone or PC. Make the panel larger if the
code is too small. Some camera apps open the link only after you tap a banner.

### The headset link shows an old IP address

The app refreshes the Wi-Fi address every 3 seconds and when the network
changes. Wait a few seconds for Home to update, or tap **Refresh info**. If the
IP changed, the old URL stops working; use the new URL or rescan the QR.

### No pairing code appears

Open VR Mic Player and wait for startup. If Home says **Connection failed**,
read the error card. If no code appears because the server is stopped, tap
**Start server**. Changing the port in Settings gives a new session.

## Audio

### No sound in the headset, but the controller shows frames

- Check the headset volume slider and Mute button. They apply to the local
  monitor.
- Check the volume slider in the controller. It sends a volume command to the
  headset.
- Confirm the headset's media volume is up in the Quest quick settings.
- Make sure the controller is actually playing: the now-playing panel shows a
  moving seek bar and the stream pill says **Streaming · 48 kHz stereo**.
- On Home, the connected device card should show frames received increasing.

### Audio is delayed or choppy

- Use a 5 GHz Wi-Fi band if possible. Keep the phone, PC, and router close.
- Bluetooth headsets add their own delay on top of Wi-Fi and Web Audio.
- Close other tabs that are playing audio. The controller sends every mixed
  source.
- The stream is 48 kHz stereo, about 384 KB/s (3 Mbps). A congested 2.4 GHz
  network can cause drops.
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

- Pads come from the connected controller. Connect the controller and open its
  Soundboard view once; the pads sync automatically.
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

### Number keys do not play a pad

- **On the PC page:** number keys 1–9 and 0 play the first ten pads. They do
  not play while you type in a field, while the routing guide or pad editor is
  open, or while **Edit pads** is on. Finish typing or close the dialog and try
  again. The browser window must also be the active window.
- **On the headset:** keys 1–9 and 0 need a physical or Bluetooth keyboard
  connected to the Quest. VR Mic Player must be the active window; keys do not
  reach it while another app or game is in front. If a text field (search or
  port) has focus, the key is typed instead. Press Back to leave the field.
- Keys only play pads that already exist on the connected controller. Pad 10 is
  key **0**. Pads after the tenth have no keybind.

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

### The app stops when I open a VR game

The app runs a foreground service with a notification to keep the server and
audio path alive. Headset vendors can still limit background apps, and memory
pressure can stop any service. Check the notification after launching the game.
If the service was killed, reopen VR Mic Player; it starts the server again.

### No pairing notification appears

On Android 13 and newer, allow notifications when asked. The streaming service
still runs if you deny it, but its status is then hidden from the notification
drawer.

### Soundboard Favorites or Settings did not save

Favorites are stored in the app's local preferences; the last synced pad list is
cached across service restarts. Uploads, playlists, and pad definitions live in
the controller browser, not on the headset.

### Port is already in use or the server fails to start

Open **Settings**, enter a different port from 1024 to 65535, and press
**Apply port**. Wait for Home to show **Waiting for connection**. Update
bookmarks and QR codes after the port change. Android may block ports below
1024 for apps.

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
