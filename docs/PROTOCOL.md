# VR Mic Player wire protocol

Version 1. The Node relay (`server/`) and the Android embedded relay
(`android/app/src/main/java/com/vrmicplayer/app/RelayServer.kt`) both implement
the headset side. The browser controller is in `web/js/app.js`.

## Two ways the controller page connects

The page is the same HTML/CSS/JS in every case. It decides its connection target
from `/api/health` and the URL.

| Where the page comes from | `/api/health` | Target | Behavior |
| --- | --- | --- | --- |
| Android headset app (`http://<quest-ip>:8765/?code=CODE`) | `embedded: true` | Same host and port | Connects automatically with the URL code. If no code is in the URL, Connection Settings asks for it. |
| PC controller page (`http://localhost:8765/`) | `embedded: false` | Chosen headset | Does **not** auto-connect. Connection Settings scans Wi-Fi or takes a headset address and code, then opens a WebSocket directly to that headset. |
| PC monitor-only mode (`http://localhost:8765/?standalone=1&code=CODE`) | `embedded: false` | The local PC relay | Connects to the relay for PC monitor output only. The UI states that this is not a VR headset. |
| PC opening the headset link (`http://<quest-ip>:8765/?code=CODE`) | `embedded: true` | The headset | Works directly from a computer too. |

The PC page and the WebSocket can therefore use **different hosts**: the page
may be served by `localhost:8765`, while the WebSocket goes to
`ws://192.168.1.50:8765/ws`. WebSockets are not blocked by browser CORS, and the
relay does not check the HTTP Origin header.

## HTTP endpoints

Embedded (Android) server:

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/` and `/?code=CODE` | Controller web app |
| `GET` | `/styles.css`, `/js/*`, `/sounds/*` | Controller assets |
| `GET` | `/api/health` | `{"ok":true,"service":"vr-mic-player-embedded","protocol":1,"embedded":true,"discoveryPort":41234}`. Also used by the headset itself after start as a loopback health check. |
| `GET` | `/ws?role=controller&code=CODE` | WebSocket upgrade |

Node PC controller host / relay:

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/` and assets | Same controller web app |
| `GET` | `/api/health` | `{"ok":true,"service":"vr-mic-player-relay","protocol":1,"embedded":false,"discoveryPort":41234}` |
| `GET` | `/api/discover?timeout=1500` | UDP discovery. Returns `{"devices":[{"name":"Meta Quest 3","host":"192.168.1.50","port":8765}],"discoveryPort":41234}`. Timeout is clamped to 300–3000 ms. |
| `GET` | `/ws?role=controller&code=CODE` | WebSocket upgrade for monitor-only mode or tests |

The pairing code is never returned by an HTTP endpoint or by discovery. It is
shown only on the headset screen and in its QR/link. Wrong codes and wrong roles
receive an error message and WebSocket close code `4003`.

## Local-network discovery

- UDP port: **41234**
- Request (from PC relay): ASCII `VRMIC_DISCOVER_V1`
- Reply (from Android app, unicast to the sender): `VRMIC_HERE_V1<TAB>DeviceName<TAB>Port`
- The PC uses the UDP packet source address as the headset IP.
- The Android responder runs only while the pairing server is running. It runs
  on a background daemon thread and binds `0.0.0.0:41234` with address reuse.
- The reply carries only the device name and port. The user still types the
  6-character code from the headset screen (unless using the QR link with the
  code already in it).
- Discovery is best-effort. Networks that block broadcast/multicast, or PCs on a
  different subnet/VLAN, may not find a headset; manual address entry remains.

Node helper functions live in `server/discovery.js`
(`discoverHeadsets`, `getBroadcastAddresses`, `parseDiscoveryReply`). Android
parsing/formatting lives in `VrPad.kt` (`DiscoveryProtocol`).

## Audio format

- Sample rate: 48000 Hz
- Channels: 2 (stereo)
- Sample format: signed 16-bit little-endian PCM
- Packet: 20 ms = 960 frames = 1920 samples = 3840 bytes of PCM

Every WebSocket **binary** message from the controller is one packet:

| Offset | Size | Field |
| --- | --- | --- |
| 0 | 4 | Unsigned 32-bit sequence number, big-endian |
| 4 | 3840 | s16le stereo PCM, interleaved L/R |

Total packet size: **3844 bytes**.

The sequence number lets the headset count gaps after backpressure drops. The
relay never changes PCM bytes. The controller skips a packet if the WebSocket
already has more than 96 KiB buffered. The headset keeps a three-packet queue
and drops new packets when it is full. Both rules keep delay low instead of
building a growing backlog.

Text messages are JSON. Unknown fields and unknown message types are ignored.

## Controller to headset

| Message | Example | Notes |
| --- | --- | --- |
| `hello` | `{"type":"hello","name":"Chrome on Windows"}` | Display name |
| `command` / volume | `{"type":"command","action":"volume","value":0.35}` | Clamped to 0..1 |
| `command` / mute | `{"type":"command","action":"mute","value":true}` | Boolean |
| `status` | `{"type":"status","transport":"playing","track":"meme.mp3","loop":false,"positionMs":12400,"durationMs":180000}` | Shown on Home and Music; position/duration drive progress bars; sent on changes and once per second while playing |
| `soundboard` | `{"type":"soundboard","pads":[{"id":"builtin-ding","label":"Ding","emoji":"🔔","color":4,"kind":"builtin"}]}` | Up to 64 pads. `kind` is `builtin`, `custom`, or `missing`. Sent after welcome and after every pad edit |
| `ping` | `{"type":"ping","t":1234.5}` | `t` is echoed back; sent every 2 seconds while connected |

Pad fields: `id` (string, max 64), `label` (max 40), `emoji` (optional short
string, default `✨`), `color` (0–7), `kind` (`builtin`, `custom`, `missing`).
The headset stores the last pad list and caches it across service restarts.

## Headset to controller

| Message | Example | Notes |
| --- | --- | --- |
| `welcome` | `{"type":"welcome","protocol":1,"session":{"code":"ABC234","vr":{"name":"Meta Quest 3","connected":true}},"state":{"volume":0.8,"muted":false,"transport":"stopped","track":null,"loop":false,"positionMs":0,"durationMs":0}}` | First message after a valid pairing |
| `pong` | `{"type":"pong","t":1234.5}` | Reply to `ping` |
| `command` | `{"type":"command","action":"trigger_pad","padId":"builtin-ding"}` | Remote control from the headset |
| `command` / loop | `{"type":"command","action":"loop","value":true}` | Set loop state |
| `error` | `{"type":"error","code":"bad_code","message":"Invalid pairing code."}` | Sent before close `4003` |

Supported headset command actions:

| Action | Effect in the controller |
| --- | --- |
| `trigger_pad` + `padId` | Play that soundboard pad immediately (even if pad editing is open) |
| `pause` | Pause the main track |
| `resume` | Resume the main track, or start the first playlist/library item if nothing is loaded |
| `toggle` | Pause if playing, otherwise play |
| `stop` | Stop the main track and all active soundboard one-shots |
| `stop_all` | Same as `stop` (used by the headset Soundboard Stop all and Music stop) |
| `prev`, `next` | Move through the playlist, or the library if the playlist is empty |
| `loop` + `value` | Turn track loop on or off and save the setting |

After every `welcome`, the controller sends its current volume, mute, full
soundboard pad list, and transport status. This makes the headset state correct
after a reconnect.

## Headset connection phases

The headset UI maps service state to six phases. No phase may remain in a
starting state without becoming `FAILED` with an error.

| Phase | Meaning | URL shown? |
| --- | --- | --- |
| Initializing | Service is created, audio player and prefs load | No |
| Starting server | Ktor is binding, then a loopback `/api/health` check runs (7 s bind timeout, 2.5 s health limit, 12 s watchdog) | No |
| Waiting for connection | Server is running; no controller is paired | Yes, only when IP and code are present |
| Connected | A controller is paired | Yes |
| Disconnected | Server was stopped by the user | No |
| Connection failed | Start failed or health check failed; `error` holds the reason | No |

## Close codes

| Code | Meaning | Controller behavior |
| --- | --- | --- |
| `4001` | A newer controller replaced this one | Stop. Show “Replaced by another controller” in Connection Settings. |
| `4002` | Headset disconnected: Disconnect pressed, new code, or stop pairing | Stop. Do not reconnect automatically. Show disconnected. |
| `4003` | Wrong code or wrong role | Stop. Show error in Connection Settings and focus the code field. |
| `1000`, `1001`, `1006`, other | Normal close or network drop | Reconnect automatically with backoff (0.5 s, 1 s, 2 s, 4 s, then 6 s). Connection Settings shows the target and retry state. |

Only one controller is active at a time. A new controller with the right code
replaces the old one. A reconnect after a network drop uses the same code and
target. The Android service keeps the same code while it is alive.

## Connection lifecycle

1. The headset generates a six-character code from
   `ABCDEFGHJKLMNPQRSTUVWXYZ23456789` (no ambiguous `I`, `O`, `0`, `1`).
2. It starts the HTTP/WebSocket server on `0.0.0.0:<port>` (default 8765) and
   the UDP discovery responder on 41234.
3. It shows `http://<headset-wifi-ip>:<port>/?code=<code>` on Home as a full URL
   plus QR, IP, port, and code. The IP is checked at start, refreshed every 3
   seconds, and refreshed on network changes; the QR and URL update when it
   changes. Home also offers Refresh info, which re-checks the IP and health
   endpoint and restarts the server if needed.
4. **Headset-served page:** reads the code from the query string and opens
   `ws://<location.host>/ws?role=controller&code=...`.
   **PC page:** opens Connection Settings. `/api/discover` returns headsets on
   the LAN. Selecting one, or typing an address, sets a target such as
   `{host: "192.168.1.50", port: 8765, secure: false}`. It then opens
   `ws://192.168.1.50:8765/ws?role=controller&code=...`.
5. After `welcome`, the page sends its state. The Web Audio engine mixes the
   main player and soundboard one-shots and sends 20 ms PCM packets.
6. If the socket drops, the page retries the same target and resumes streaming.
   Uploaded files, pads and the playlist are restored from IndexedDB and
   localStorage. The last PC target address is also saved locally and offered
   on the next visit, but it is **not** auto-connected.
7. If the headset stops pairing, changes the code, or presses Disconnect, the
   controller receives `4002` and waits for the user to connect again.

## URL and browser-state notes

- `?code=CODE` on the headset origin connects automatically.
- `?standalone=1&code=CODE` on the PC relay connects to the local relay only;
  the UI labels it monitor-only / not a VR headset.
- `?code=CODE` on the PC relay **without** `standalone=1` only pre-fills the
  code field; the page still asks for a headset address.
- The page updates the URL with `?code=` on headset-served pages and adds
  `standalone=1` for PC monitor-only mode. PC-to-headset targets are saved in
  `localStorage` (`vrmic.target.v1`) instead of putting an IP in the page URL.
- The Health and Discovery endpoints are served only by the Node relay. The
  embedded Android server does not need discovery because the page is already
  running on the headset.

## Web Audio note

AudioWorklet requires a secure context (HTTPS or `localhost`). The headset
serves the controller over plain `http://<lan-ip>`, so phones use the
ScriptProcessor fallback there. On `localhost` (and any HTTPS deployment), the
lower-latency AudioWorklet path is used when available. Both paths produce the
same 48 kHz, 20 ms packets.
