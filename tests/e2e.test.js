// End-to-end browser test of the controller, relay and virtual headset sink.
// Usage: npm run test:e2e   (set PW_CHANNEL=msedge|chrome|chromium to pick a browser)
import { existsSync } from 'node:fs';
import { chromium } from 'playwright';
import { startRelay } from '../server/server.js';
import { generateFixtures } from '../scripts/generate-fixtures.js';
import { PCM_FORMAT, readPcmSequence } from '../web/js/protocol.js';

const CODE = 'E2E234';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const summary = { passed: 0, testedFormats: [], skippedCodecs: [], notes: [] };

function check(name, condition, detail = '') {
  if (condition) {
    summary.passed += 1;
    console.log(`PASS  ${name}${detail ? `  [${detail}]` : ''}`);
    return;
  }
  throw new Error(`FAIL  ${name}${detail ? `  [${detail}]` : ''}`);
}

async function waitUntil(checkFn, { timeout = 6000, interval = 25, label = 'condition' } = {}) {
  const deadline = Date.now() + timeout;
  let lastError = null;
  while (Date.now() < deadline) {
    try {
      if (await checkFn()) return;
    } catch (error) {
      lastError = error;
    }
    await sleep(interval);
  }
  throw new Error(`Timed out waiting for ${label}${lastError ? ` (${lastError.message})` : ''}`);
}

function pcmPeak(packet) {
  const view = new DataView(packet.buffer, packet.byteOffset + PCM_FORMAT.headerBytes, packet.byteLength - PCM_FORMAT.headerBytes);
  let peak = 0;
  for (let i = 0; i < view.byteLength; i += 2) {
    const value = Math.abs(view.getInt16(i, true));
    if (value > peak) peak = value;
  }
  return peak;
}

function launchOptions() {
  const requested = process.env.PW_CHANNEL || '';
  let channel = requested;
  if (!channel && process.platform === 'win32' && existsSync(EDGE)) channel = 'msedge';
  const options = {
    headless: true,
    args: ['--autoplay-policy=no-user-gesture-required', '--disable-features=AudioServiceOutOfProcess'],
  };
  if (channel && channel !== 'chromium') options.channel = channel;
  return { options, channel: channel || 'chromium' };
}

async function main() {
  const files = generateFixtures();
  const relay = startRelay({ port: 0, host: '127.0.0.1', code: CODE, quiet: true, vrName: 'Test Quest 3' });
  await relay.ready;
  const base = `http://127.0.0.1:${relay.port}`;
  const standaloneUrl = `${base}/?standalone=1&code=${CODE}`;

  const packets = [];
  relay.relay.on('pcm', (data) => {
    packets.push({
      seq: readPcmSequence(data),
      buffer: Buffer.from(data),
      at: performance.now(),
      peak: pcmPeak(data),
    });
  });
  const commands = [];
  relay.relay.on('command', (message) => commands.push({ ...message, at: performance.now() }));
  const statuses = [];
  relay.relay.on('status', (status) => statuses.push({ ...status, at: performance.now() }));

  const { options, channel } = launchOptions();
  console.log(`Browser: ${channel}`);
  const browser = await chromium.launch(options);
  const pageErrors = [];
  const consoleErrors = [];
  let context;
  let mobileContext;

  try {
    context = await browser.newContext({ viewport: { width: 1440, height: 1050 } });
    const page = await context.newPage();
    page.on('pageerror', (error) => pageErrors.push(`desktop: ${error.message}`));
    page.on('console', (message) => {
      if (message.type() === 'error') consoleErrors.push(`desktop: ${message.text()}`);
    });
    page.on('dialog', (dialog) => dialog.accept());

    const snapshot = () => page.evaluate(() => window.__vrmic.snapshot());
    const signalAfter = (index, minPeak = 1500) => packets.slice(index).find((packet) => packet.peak >= minPeak);
    const silenceAfter = (index) => packets.slice(index).length > 2 && packets.slice(index).every((packet) => packet.peak <= 80);
    const go = async (view) => {
      await page.locator(`.nav-item[data-view="${view}"]`).click();
      await page.locator(`.view[data-view="${view}"]`).waitFor({ state: 'visible' });
    };

    // ---------- Connection and shell ----------
    await page.goto(standaloneUrl, { waitUntil: 'domcontentloaded' });
    await waitUntil(async () => (await snapshot()).connection === 'connected', { label: 'controller connect' });
    let snap = await snapshot();
    check('browser connects in PC monitor mode using the URL code', snap.connection === 'connected' && snap.standalone === true);
    check('headset name is shown in the header', (await page.locator('#connText').textContent()).includes('Test Quest 3'));
    check('sidebar shows all six sections', (await page.locator('.nav-item[data-view]').count()) === 6);
    check('dashboard is the first view', (await page.locator('#viewDashboard').isVisible()) && (await page.locator('#pageTitle').textContent()) === 'Dashboard');
    check('dashboard shows the headset link and quick pads', (await page.locator('#quickPads .pad').count()) === 8 && (await page.locator('#dashTitle').textContent()).includes('Test Quest 3'));
    check('monitor-only mode says it is not a VR headset', (await page.locator('#dashSub').textContent()).includes('not a VR headset'));
    check('default soundboard has 8 pads', (await page.locator('#soundGrid .pad').count()) === 8);
    check('desktop layout has no horizontal overflow', await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));

    await go('soundboard');
    check('navigation switches to the soundboard view', (await page.locator('#pageTitle').textContent()) === 'Soundboard');
    await go('dashboard');

    // ---------- Upload formats ----------
    const support = await page.evaluate(() => {
      const audio = document.createElement('audio');
      const video = document.createElement('video');
      return {
        wav: audio.canPlayType('audio/wav'),
        mp3: audio.canPlayType('audio/mpeg'),
        ogg: audio.canPlayType('audio/ogg; codecs="vorbis"'),
        m4a: audio.canPlayType('audio/mp4; codecs="mp4a.40.2"'),
        webm: video.canPlayType('video/webm; codecs="vp8, vorbis"'),
        mp4: video.canPlayType('video/mp4; codecs="avc1.42E01E, mp4a.40.2"'),
      };
    });
    const plan = [
      { key: 'wav', kind: 'audio', label: 'WAV', file: files.wav, name: 'test-tone.wav' },
      { key: 'mp3', kind: 'audio', label: 'MP3', file: files.mp3, name: 'test-tone.mp3' },
      { key: 'ogg', kind: 'audio', label: 'OGG', file: files.ogg, name: 'test-tone.ogg' },
      { key: 'm4a', kind: 'audio', label: 'M4A', file: files.m4a, name: 'test-tone.m4a' },
      { key: 'webm', kind: 'video', label: 'WebM video audio', file: files.webm, name: 'test-video.webm' },
      { key: 'mp4', kind: 'video', label: 'MP4 video audio', file: files.mp4, name: 'test-video.mp4' },
    ].filter((entry) => {
      if (support[entry.key]) return true;
      summary.skippedCodecs.push(`${entry.label}: browser reports no codec support`);
      console.log(`SKIP  ${entry.label}  [this browser cannot decode it]`);
      return false;
    });

    const audioPlan = plan.filter((entry) => entry.kind === 'audio');
    const videoPlan = plan.filter((entry) => entry.kind === 'video');
    await page.locator('#fileInput').setInputFiles(audioPlan.map((entry) => entry.file));
    await page.locator('#videoFileInput').setInputFiles(videoPlan.map((entry) => entry.file));
    await waitUntil(async () => (await snapshot()).tracks === plan.length, { label: 'uploads stored' });
    snap = await snapshot();
    check('uploaded audio and video files are stored', snap.tracks === plan.length, `${snap.tracks} files`);

    const trackRows = await page.$$eval('#trackList .track-item, #videoTrackList .track-item', (items) => items.map((item) => ({
      id: item.dataset.id,
      name: item.querySelector('.track-name').textContent,
    })));
    const idFor = (name) => {
      const row = trackRows.find((item) => item.name === name);
      if (!row) throw new Error(`Track row not found: ${name}`);
      return row.id;
    };

    await go('library');
    check('music library lists only audio uploads', (await page.locator('#trackList .track-item').count()) === audioPlan.length);
    await go('video');
    check('video audio view lists only video uploads', (await page.locator('#videoTrackList .track-item').count()) === videoPlan.length);
    await go('dashboard');

    // ---------- Playback, audio content and format coverage ----------
    for (const entry of plan) {
      const id = idFor(entry.name);
      const viewName = entry.kind === 'video' ? 'video' : 'library';
      const listSelector = entry.kind === 'video' ? '#videoTrackList' : '#trackList';
      await go('dashboard');
      await page.locator('#stopBtn').click();
      await sleep(180);
      const cursor = packets.length;
      await go(viewName);
      await page.locator(`${listSelector} .track-item[data-id="${id}"] [data-action="play"]`).click();
      await waitUntil(async () => {
        const current = await snapshot();
        return current.playing && current.currentTrackId === id;
      }, { label: `${entry.label} starts playing` });
      if (entry.key === 'wav') {
        await waitUntil(async () => page.locator('#miniPlayer').isVisible(), { label: 'mini player visible' });
        check('mini player shows the current track on non-dashboard views', (await page.locator('#miniTrack').textContent()) === entry.name);
      }
      await go('dashboard');
      await waitUntil(() => Boolean(signalAfter(cursor, 6000)), { label: `${entry.label} PCM signal` });
      const audible = signalAfter(cursor, 6000);
      await waitUntil(async () => Number(await page.locator('#seek').inputValue()) > 15, { label: `${entry.label} playback progress` });
      const progress = Number(await page.locator('#seek').inputValue());
      check(`${entry.label}: audio is extracted and streamed as PCM`, audible.peak > 5000, `peak ${audible.peak}/32767, ${packets.length - cursor} packets`);
      check(`${entry.label}: player shows the correct track`, (await page.locator('#trackTitle').textContent()) === entry.name && progress > 15, `seek ${progress}/1000`);
      check(`${entry.label}: PCM packets use the 48 kHz stereo frame size`, audible.buffer.byteLength === PCM_FORMAT.packetBytes);
      await waitUntil(() => statuses.some((status) => status.transport === 'playing' && status.track === entry.name), { label: `${entry.label} status to headset` });
      summary.testedFormats.push(entry.label);

      // Pause must stop both playback and audible PCM.
      await page.locator('#pauseBtn').click();
      await waitUntil(async () => !(await snapshot()).playing, { label: `${entry.label} pause` });
      await sleep(260);
      const pauseCursor = packets.length;
      await sleep(280);
      check(`${entry.label}: pause stops the audio stream`, silenceAfter(pauseCursor), `peak after pause ${Math.max(0, ...packets.slice(pauseCursor).map((p) => p.peak))}`);
      await page.locator('#stopBtn').click();
      await sleep(60);
    }

    // ---------- Playlist, auto-advance and loop ----------
    const wavId = idFor('test-tone.wav');
    const mp3Id = idFor('test-tone.mp3');
    await go('library');
    await page.locator(`#trackList .track-item[data-id="${wavId}"] [data-action="queue"]`).click();
    await page.locator(`#trackList .track-item[data-id="${mp3Id}"] [data-action="queue"]`).click();
    check('files can be added to the playlist', (await snapshot()).playlist.length === 2 && (await page.locator('#playlistList .playlist-item').count()) === 2);

    await go('playlists');
    check('playlists view is shown', (await page.locator('#viewPlaylists').isVisible()) && (await page.locator('#pageTitle').textContent()) === 'Playlists');
    await page.locator(`#playlistList .playlist-item[data-id="${wavId}"] [data-action="play"]`).click();
    await waitUntil(async () => {
      const current = await snapshot();
      return current.playing && current.currentTrackId === mp3Id;
    }, { label: 'playlist auto-advance', timeout: 7000 });
    check('playlist moves to the next file at the end', true);

    await go('dashboard');
    await page.locator('#stopBtn').click();
    await page.locator('#loopBtn').click();
    check('loop button toggles on', (await snapshot()).loopTrack === true && (await page.locator('#loopBtn').getAttribute('aria-pressed')) === 'true');
    await go('playlists');
    await page.locator(`#playlistList .playlist-item[data-id="${wavId}"] [data-action="play"]`).click();
    await waitUntil(async () => (await snapshot()).playing, { label: 'loop playback starts' });
    await sleep(3100);
    snap = await snapshot();
    check('loop repeats a 1.35 s track after more than 2x its length', snap.playing && snap.currentTrackId === wavId && snap.loopTrack);
    await go('dashboard');
    await page.locator('#loopBtn').click();
    await page.locator('#stopBtn').click();
    await sleep(150);

    await page.locator('#nextBtn').click();
    await waitUntil(async () => {
      const current = await snapshot();
      return current.currentTrackId === mp3Id && current.playing === true;
    }, { label: 'next track button' });
    check('next button plays the following playlist item', (await snapshot()).playing === true);
    await page.locator('#stopBtn').click();
    await sleep(120);

    // ---------- Volume, mute and monitor ----------
    const commandCountBefore = commands.length;
    await page.locator('#volume').fill('35');
    await waitUntil(() => commands.slice(commandCountBefore).some((message) => message.action === 'volume' && Math.abs(message.value - 0.35) < 0.001), { label: 'volume command' });
    snap = await snapshot();
    check('volume slider updates state and sends the value to the headset', Math.abs(snap.volume - 0.35) < 0.001 && (await page.locator('#volumeValue').textContent()) === '35%');

    await page.locator('#muteBtn').click();
    await waitUntil(() => commands.slice(commandCountBefore).some((message) => message.action === 'mute' && message.value === true), { label: 'mute command' });
    snap = await snapshot();
    check('mute sends an instant mute command', snap.muted === true && (await page.locator('#muteBtn').getAttribute('aria-pressed')) === 'true');
    await page.locator('#muteBtn').click();
    await waitUntil(async () => (await snapshot()).muted === false, { label: 'unmute' });
    check('mute toggles back off', true);

    await go('connection');
    await page.locator('#monitorToggle').check({ force: true });
    await waitUntil(async () => (await snapshot()).monitor === true, { label: 'monitor enabled' });
    const sinkInfo = await page.evaluate(() => {
      const select = document.getElementById('sinkSelect');
      return { disabled: select.disabled, options: [...select.options].map((option) => option.textContent) };
    });
    check('monitor toggle turns local monitoring on', (await snapshot()).monitor === true, `${sinkInfo.options.length} output(s) listed`);
    if (!sinkInfo.disabled && sinkInfo.options.length > 1) {
      await page.locator('#sinkSelect').selectOption({ index: 1 });
      await sleep(150);
      summary.notes.push(`Output device selection exercised: ${sinkInfo.options[1]}`);
      check('monitor output device can be selected', true, sinkInfo.options[1]);
    } else {
      summary.notes.push('Output device selector was disabled in this headless browser; monitor default output was still used.');
    }
    await page.locator('#monitorToggle').uncheck({ force: true });
    await waitUntil(async () => (await snapshot()).monitor === false, { label: 'monitor disabled' });
    await go('dashboard');

    // ---------- Soundboard and pad customization ----------
    await go('soundboard');
    await sleep(300);
    let cursor = packets.length;
    await page.locator('#soundGrid .pad[data-pad-id="builtin-ding"]').click();
    await waitUntil(() => Boolean(signalAfter(cursor)), { label: 'soundboard pad audio' });
    check('soundboard pad plays a built-in sound into the stream', signalAfter(cursor).peak > 300);

    await page.locator('#editPadsBtn').click();
    check('edit mode shows pad tools', (await page.locator('#addPadBtn').isVisible()) && (await page.locator('#soundGrid').getAttribute('class')).includes('is-editing'));
    await page.locator('#soundGrid .pad[data-pad-id="builtin-rimshot"]').click();
    await waitUntil(async () => page.locator('#padDialog').evaluate((dialog) => dialog.open), { label: 'pad editor open' });
    await page.locator('#padLabel').fill('Test Pad');
    await page.locator('#padSaveBtn').click();
    await waitUntil(async () => page.locator('#padDialog').evaluate((dialog) => !dialog.open), { label: 'pad editor close' });
    check('pad can be renamed', (await page.locator('#soundGrid .pad[data-pad-id="builtin-rimshot"] .pad-label').textContent()) === 'Test Pad');

    await page.locator('#addPadBtn').click();
    await waitUntil(async () => page.locator('#padDialog').evaluate((dialog) => dialog.open), { label: 'new pad dialog' });
    await page.locator('#padLabel').fill('My Meme');
    await page.locator('#padEmoji').fill('😂');
    await page.locator('#padColorRow input[value="5"]').check({ force: true });
    await page.locator('#padSource').selectOption({ label: 'test-tone.ogg' });
    await page.locator('#padSaveBtn').click();
    await page.locator('#editPadsBtn').click();
    snap = await snapshot();
    const customPadClass = await page.locator('#soundGrid .pad', { hasText: 'My Meme' }).getAttribute('class');
    check('a custom pad can be assigned a file, icon and color', snap.pads === 9 && snap.editingPads === false && customPadClass.includes('pad--c5'));

    await sleep(1500);
    cursor = packets.length;
    await page.locator('#soundGrid .pad', { hasText: 'My Meme' }).click();
    await waitUntil(() => Boolean(signalAfter(cursor)), { label: 'custom pad audio' });
    check('custom soundboard pad plays the uploaded OGG file', signalAfter(cursor).peak > 300);
    await sleep(1600);

    // ---------- Dashboard quick pads and recently played ----------
    await go('dashboard');
    check('recently played list records played sounds', (await page.locator('#recentList .recent-item').count()) > 0 && (await page.locator('#emptyRecent').isHidden()));
    const quickCursor = packets.length;
    await page.locator('#quickPads .pad[data-pad-id="builtin-ding"]').click();
    await waitUntil(() => Boolean(signalAfter(quickCursor)), { label: 'quick pad audio' });
    check('dashboard quick pad plays audio', signalAfter(quickCursor).peak > 300);
    await sleep(800);

    // ---------- Reconnect after a dropped connection ----------
    cursor = packets.length;
    await page.evaluate(() => window.__vrmic.dropSocketForTest());
    await waitUntil(async () => (await snapshot()).connection === 'reconnecting', { label: 'reconnecting state', interval: 10 });
    await waitUntil(async () => (await snapshot()).connection === 'connected', { label: 'automatic reconnect', timeout: 8000 });
    check('controller reconnects automatically after a dropped socket', (await snapshot()).connection === 'connected');
    check('header shows connected again', (await page.locator('#connText').textContent()).includes('Test Quest 3'));

    await go('library');
    cursor = packets.length;
    await page.locator(`#trackList .track-item[data-id="${wavId}"] [data-action="play"]`).click();
    await waitUntil(() => Boolean(signalAfter(cursor)), { label: 'audio after reconnect' });
    check('audio streaming resumes after reconnect', signalAfter(cursor).peak > 300);
    await go('dashboard');
    await page.locator('#stopBtn').click();
    await sleep(200);

    // ---------- Reload: uploads, pads and playlist persist ----------
    await go('dashboard');
    await page.reload({ waitUntil: 'domcontentloaded' });
    await waitUntil(async () => (await snapshot()).connection === 'connected', { label: 'connect after reload' });
    snap = await snapshot();
    check('uploads survive a page reload', snap.tracks === plan.length, `${snap.tracks} tracks`);
    check('playlist survives a page reload', snap.playlist.length === 2);
    check('custom pad names survive a page reload', snap.pads === 9 && (await page.locator('#soundGrid .pad', { hasText: 'Test Pad' }).count()) === 1 && (await page.locator('#soundGrid .pad', { hasText: 'My Meme' }).count()) === 1);
    await go('library');
    cursor = packets.length;
    await page.locator(`#trackList .track-item[data-id="${mp3Id}"] [data-action="play"]`).click();
    await waitUntil(() => Boolean(signalAfter(cursor)), { label: 'restored MP3 plays' });
    check('a restored upload plays after reload', signalAfter(cursor).peak > 300);
    await go('dashboard');
    await page.locator('#stopBtn').click();
    await sleep(150);

    // ---------- Mobile viewport ----------
    mobileContext = await browser.newContext({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 2,
      isMobile: true,
      hasTouch: true,
    });
    const mobile = await mobileContext.newPage();
    mobile.on('pageerror', (error) => pageErrors.push(`mobile: ${error.message}`));
    mobile.on('console', (message) => {
      if (message.type() === 'error') consoleErrors.push(`mobile: ${message.text()}`);
    });
    mobile.on('dialog', (dialog) => dialog.accept());
    await mobile.goto(standaloneUrl, { waitUntil: 'domcontentloaded' });
    await waitUntil(async () => (await mobile.evaluate(() => window.__vrmic.snapshot())).connection === 'connected', { label: 'mobile connect' });
    const mobileSnap = await mobile.evaluate(() => window.__vrmic.snapshot());
    check('phone-sized page connects to the headset', mobileSnap.connection === 'connected');
    check('phone layout has no horizontal overflow', await mobile.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), await mobile.evaluate(() => `${document.documentElement.scrollWidth}px / ${window.innerWidth}px`));
    const playBox = await mobile.locator('#playBtn').boundingBox();
    const pauseBox = await mobile.locator('#pauseBtn').boundingBox();
    check('large play and pause buttons fit on one phone row', playBox && pauseBox && playBox.width >= 72 && pauseBox.width >= 72 && Math.abs(playBox.y - pauseBox.y) < 2, `${Math.round(playBox?.width || 0)}px / ${Math.round(pauseBox?.width || 0)}px`);
    await mobile.locator('.nav-item[data-view="soundboard"]').tap();
    await mobile.locator('#viewSoundboard').waitFor({ state: 'visible' });
    const mobileCursor = packets.length;
    await mobile.locator('#soundGrid .pad').first().tap();
    await waitUntil(() => Boolean(signalAfter(mobileCursor)), { label: 'mobile pad audio' });
    check('phone touch input sends soundboard audio', signalAfter(mobileCursor).peak > 300, `capture mode ${mobileSnap.captureMode}`);

    check('no uncaught page errors', pageErrors.length === 0, pageErrors.join(' | ') || 'none');
    if (consoleErrors.length > 0) {
      summary.notes.push(`Console errors observed (not fatal): ${consoleErrors.join(' | ')}`);
      console.log(`NOTE  console errors: ${consoleErrors.join(' | ')}`);
    }

    console.log(`\nSUMMARY ${summary.passed} checks passed`);
    console.log(`TESTED_FORMATS=${summary.testedFormats.join(',')}`);
    if (summary.skippedCodecs.length) console.log(`SKIPPED_CODECS=${summary.skippedCodecs.join('; ')}`);
    for (const note of summary.notes) console.log(`NOTE ${note}`);
  } finally {
    await mobileContext?.close().catch(() => {});
    await context?.close().catch(() => {});
    await browser.close().catch(() => {});
    await relay.close();
  }
}

main().catch((error) => {
  console.error(`\nE2E FAILED: ${error.message}`);
  process.exitCode = 1;
});
