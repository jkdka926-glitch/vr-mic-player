# Microphone routing: what works, what does not

This page covers the most important and most limited part of the project.

## Short answer

**A normal Android app on a standalone Meta Quest cannot make other apps hear
its audio as the microphone.** Meta Horizon OS has no public API for this, and
Android does not let an ordinary app register a virtual microphone or inject
PCM into another app's `AudioRecord`.

The VR app in this repository therefore does **not** claim to be a virtual
microphone. It:

1. receives the stream and plays it through the headset as a local monitor;
2. reports this limit clearly on screen;
3. gives you two real ways to get soundboard audio into a game's microphone:
   - **PCVR:** browser monitor output → virtual audio cable → game microphone
     (no root, works today when the game runs on a PC);
   - **Standalone hardware:** a hardware microphone mixer such as Voicemod
     VMKey between a phone and the Quest's USB-C microphone input.

Routing audio through the Quest speakers and letting the game's microphone pick
it up is **not** used. It causes echo, feedback, room noise, and bad voice
quality, and it fails completely when the player uses a headset or earphones.

## What was checked

Checked on 17 December 2026:

| Source | Finding |
| --- | --- |
| [Meta Horizon OS developer feedback: "Horizon OS Audio API for Application Audio Routing"](https://developers.meta.com/vr/feedback/vr/investigations/38532493279683304/) | An open developer request for exactly this feature. Meta's summary says: "Currently, there is no SDK or API that supports this functionality." Playing through the speaker and capturing it with the microphone gives echo, feedback, and poor quality. |
| [Meta developer documentation: Parties and Party Chat](https://developers.meta.com/vr/documentation/native/ps-parties/) | "Android only allows one device to access the microphone at a time." Meta made Mic Switcher so users can choose between party chat and in-app voice chat. It does not provide audio injection. |
| [Android: Sharing audio input](https://developer.android.com/guide/topics/media/sharing-audio-input) | Since Android 10, apps compete for audio input. In most cases a new app gets the microphone and the old app receives silence. Audio input is not a shared bus. |
| [Meta: Compare devices](https://developers.meta.com/vr/essentials/compare-devices) | Current Meta Quest devices run Meta Horizon OS on an Android 14 base. The app uses `minSdk 29`, `targetSdk 34`, and `compileSdk 35`. |
| [Genymobile/scrcpy issue #3880](https://github.com/Genymobile/scrcpy/issues/3880) | A proof of concept injects audio into Android microphone capture on Android 13+ by using the ADB shell user's privileged `MODIFY_AUDIO_ROUTING` permission to create a `REMOTE_SUBMIX` virtual input. It works only for capture sources that are explicitly listed, and later comments show that Android 16 needed extra work around `AttributionSource`. |
| [yume-chan/MicInjector](https://github.com/yume-chan/MicInjector) | A virtual microphone demo for Android 13+. Its own limitations say it works with some apps only because apps use different capture presets. |
| [IndiTheo/VirtuMic](https://github.com/IndiTheo/VirtuMic) | A newer virtual microphone framework. It requires `MODIFY_AUDIO_ROUTING` and `CAPTURE_AUDIO_OUTPUT`, obtained through ADB/Shizuku shell or root. |

`MODIFY_AUDIO_ROUTING` is a privileged Android permission. It is not a normal
runtime permission that a user can grant to an installed APK. The ADB shell
user can have it on some Android builds. A normal app installed on a retail
Quest does not.

This project has **not** tested the ADB/root route on a Quest, and does not
include it in the APK. It can vary by Horizon OS version, SELinux policy, the
game's audio API, and the capture preset the game uses.

## What each setup can do

| Setup | Other players hear the clip? | Notes |
| --- | --- | --- |
| Standalone Quest + this APK, local monitor | **No** | You hear the mix in the headset. The game microphone is not affected. |
| Standalone Quest + this APK, speakers turned up | **Not supported** | The game's microphone might pick up speaker sound. Do not rely on it: echo, feedback, noise, and it fails with earphones. This app does not capture the microphone. |
| PCVR (Link, Air Link, Steam Link, Virtual Desktop) + PC controller monitor + virtual audio cable | **Yes, when the game accepts the cable as its microphone** | This is the supported no-root route. The headset app is optional here. Not tested with a real game here. |
| Standalone Quest + hardware mixer (for example Voicemod VMKey) | **Vendor says yes; not tested here** | The mixer sends a wired microphone signal into the Quest's USB-C port. Requires compatible hardware and a USB-C adapter that supports microphone input. |
| Rooted or modified system + privileged injector | **Possibly, per app** | Experimental, unsupported by this project, and not included. May break system audio. |

## Option A: PCVR with a virtual audio cable (recommended when a PC is available)

This uses the browser's output device selector. The controller mixes the main
player and soundboard. The monitor sends that mix to a virtual cable. The game
uses the other end of the cable as its microphone.

1. Install a virtual audio cable on the PC. Examples: VB-CABLE (one cable) or
   VoiceMeeter (mixer with virtual inputs and outputs). These are third-party
   products and are not included here.
2. Install Node.js 20 or newer on the PC.
3. In the project folder, run:
   ```
   npm install
   npm start
   ```
4. Open `http://localhost:8765/` in **Chrome** or **Edge on the PC**.
   `localhost` is a secure context, so output device selection is available.
   The page opens **Connection Settings**. For the pure PCVR cable route you do
   not need to connect a headset: skip the headset fields and use the
   **Monitor on this PC** card. (The terminal also prints a monitor-only link
   with `?standalone=1&code=...`; that mode is explicitly labeled as the local
   PC relay, not a VR headset.)
5. In **Connection Settings**, turn on **Monitor on this PC** and select the
   cable's playback device (for example **CABLE Input** or **VoiceMeeter
   Input**) in the dropdown under it.
6. In Windows, SteamVR, and your game's voice settings, choose the matching
   cable recording device as the microphone (for example **CABLE Output**).
7. Play a pad or a track. The cable carries the mix into the game microphone.

If you also want the same clips in the headset, connect the PC page to the
headset app in **Connection Settings** (Scan Wi-Fi, or enter the headset
address and code) while keeping the PC monitor on the cable. The PCVR cable
path itself does not require the headset or the Android app.

Important notes:

- The headset is not needed for this route. Run the game as PCVR. The Node relay
  hosts the PC controller page and discovery; in monitor-only mode it does not
  connect to the Android app. When you do connect the PC page to the headset in
  Connection Settings, the page opens a direct WebSocket to the headset app for
  headset monitoring/control. The game microphone path still uses the PC's
  virtual cable.
- With a single cable, the game microphone carries the soundboard only; your
  real voice is not mixed in. To combine your voice with clips, use
  VoiceMeeter (or a hardware mixer) and select the combined output as the game
  microphone.
- Use headphones in the game if the cable monitor is not needed, or mute the
  monitor when you do not want to hear the mix twice.
- Windows allows one app to use the cable at a time as a microphone. Close
  other apps that hold it.

## Option B: standalone Quest with a hardware mixer

A vendor-supported example is the Voicemod VMKey Pocket with the Voicemod
mobile app. Voicemod's guide says the hardware processes phone audio and sends
it through a 3.5 mm cable to a Quest-compatible USB-C adapter that supports
microphone input. A wired headset connects to the mixer so voice can be mixed.

Check the vendor's current instructions and return policy before buying:

- Voicemod guide: <https://support.voicemod.net/hc/en-us/articles/39531518634386-How-to-set-up-VMKey-Pocket-with-Meta-Quest-VR-headsets>

This project does not control that hardware and has not tested it. A generic
USB audio mixer with a microphone input works on the same principle: the Quest
sees a normal external microphone.

## Option C: privileged ADB/root route (experimental, not included)

On Android 13 and newer, the AOSP shell user has `MODIFY_AUDIO_ROUTING`. A
process running as the shell user can register an audio policy with an injector
mix and send audio to capture sources. Community projects that explore this:

- <https://github.com/Genymobile/scrcpy/issues/3880> (proof of concept in the
  comments)
- <https://github.com/yume-chan/MicInjector> (ADB demo, listed capture presets)
- <https://github.com/IndiTheo/VirtuMic> (ADB/Shizuku/root framework for
  Android 13+)

Why it is not in this APK:

- An ordinary installed app cannot get the required privileged permission.
- The app would have to run code as the shell user through ADB on every boot,
  which needs manual setup and wireless debugging or a PC.
- Which capture preset a game uses is unknown. A game may use
  `VOICE_COMMUNICATION`, `MIC`, `CAMCORDER`, or a custom source, and may use a
  different audio API.
- Android 16 added an `AttributionSource` check that broke earlier proof-of-
  concept code; Horizon OS may add its own restrictions.
- A failed audio policy registration can affect all system audio.

If Meta adds a user-authorized virtual microphone API, this app can send the
same PCM stream into it. The network and mixing layers are already separate
from the output layer (`PcmPlayer.kt`).

## What would be needed for true standalone microphone support

One of these:

1. A Meta Horizon OS API that lets a user-approved app publish a virtual
   microphone, or mix into the voice path.
2. A vendor-signed system image or root with a virtual input HAL that appears
   as a normal microphone to games.
3. A hardware microphone mixer connected to the Quest's USB-C port.

There is no fourth option in a normal, unrooted third-party APK.

## Legal and fair-play note

Only play audio you have the right to share. Follow the rules of the game,
voice chat, and streaming platform you use. Do not use soundboards to harass
other players.
