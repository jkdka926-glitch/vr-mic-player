# VR Mic Player wire protocol

Version 1. Both the Node relay (`server/`) and the Android embedded relay
(`android/app/src/main/java/com/vrmicplayer/app/RelayServer.kt`) implement this
protocol. The browser controller is in `web/js/app.js`.

## HTTP

The controller page and the WebSocket use the same host and port.

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/` and `/?code=CODE` | Controller web app |
| `GET` | `/styles.css`, `/js/*`, `/sounds/*` | Controller assets |
| `GET` | `/api/health` | `{"ok":true,"service":"...","protocol":1}` |
| `GET` | `/ws?role=controller&code=CODE` | WebSocket upgrade |

The pairing code is never returned by an HTTP endpoint. It is only printed in
the headset app and encoded in its QR link. Wrong codes and wrong roles receive
an error message and close code `4003`.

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
| `status` | `{"type":"status","transport":"playing","track":"meme.mp3","loop":false}` | Shown in the headset |
| `ping` | `{"type":"ping","t":1234.5}` | `t` is echoed back |

## Headset to controller

| Message | Example | Notes |
| --- | --- | --- |
| `welcome` | `{"type":"welcome","protocol":1,"session":{"code":"ABC234","vr":{"name":"Oculus Quest 3","connected":true}},"state":{"volume":0.8,"muted":false,"transport":"stopped","track":null,"loop":false}}` | First message after a valid pairing |
| `pong` | `{"type":"pong","t":1234.5}` | Reply to `ping` |
| `command` | `{"type":"command","action":"pause"}` | Optional remote transport from the headset. Actions: `pause`, `stop`, `toggle` |
| `error` | `{"type":"error","code":"bad_code","message":"Invalid pairing code."}` | Sent before close `4003` |

After every `welcome`, the controller sends its current volume, mute state and
transport status. This makes the headset state correct after a reconnect.

## Close codes

| Code | Meaning | Controller behavior |
| --- | --- | --- |
| `4001` | A newer controller replaced this one | Stop. Show "Replaced by another controller". |
| `4002` | Headset disconnected: Stop sharing, new code, or replaced | Stop. Do not reconnect automatically. |
| `4003` | Wrong code or wrong role | Stop. Ask for the code again. |
| `1000`, `1001`, `1006`, other | Normal close or network drop | Reconnect automatically with backoff (0.5 s, 1 s, 2 s, 4 s, then 6 s). |

Only one controller is active at a time. The headset may be replaced by a new
controller if the new one has the right code. A reconnect after a network drop
uses the same code. The Android service keeps the same code while it is alive.

## Connection lifecycle

1. The headset generates a six-character code from
   `ABCDEFGHJKLMNPQRSTUVWXYZ23456789` (no ambiguous `I`, `O`, `0`, `1`).
2. It shows `http://<headset-wifi-ip>:<port>/?code=<code>` as text and as a QR
   code.
3. The phone or computer opens that URL. The page reads the code from the query
   string and opens `/ws?role=controller&code=...`. If there is no code in the
   URL, the page shows a pairing dialog.
4. After `welcome`, the page sends its state. The Web Audio engine mixes the
   main player and soundboard one-shots and sends 20 ms PCM packets.
5. If the socket drops, the page reconnects and resumes streaming. Uploaded
   files, pads and the playlist are restored from IndexedDB and localStorage.
6. If the headset stops sharing or changes the code, the controller receives
   `4002` and waits for the user to pair again.

## Web Audio note

AudioWorklet requires a secure context (HTTPS or `localhost`). The headset
serves the controller over plain `http://<lan-ip>`, so phones use the
ScriptProcessor fallback there. On `localhost` (and any HTTPS deployment),
the lower-latency AudioWorklet path is used. Both paths produce the same
48 kHz, 20 ms packets.
