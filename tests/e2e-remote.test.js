// End-to-end test of the PC controller page connecting to a separate headset relay.
// This covers the real PC -> VR pairing path: PC relay page -> headset WebSocket.
import { existsSync } from 'node:fs';
import { chromium } from 'playwright';
import { startRelay } from '../server/server.js';
import { generateFixtures } from '../scripts/generate-fixtures.js';
import { PCM_FORMAT, readPcmSequence } from '../web/js/protocol.js';

const PC_CODE = 'PCTEST';
const VR_CODE = 'R3M7T3';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const summary = { passed: 0 };
function check(name, condition, detail = '') {
  if (condition) {
    summary.passed += 1;
    console.log(`PASS  ${name}${detail ? `  [${detail}]` : ''}`);
    return;
  }
  throw new Error(`FAIL  ${name}${detail ? `  [${detail}]` : ''}`);
}

async function waitUntil(checkFn, { timeout = 7000, interval = 25, label = 'condition' } = {}) {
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
  return options;
}

async function main() {
  const files = generateFixtures();
  const pcRelay = startRelay({ port: 0, host: '127.0.0.1', code: PC_CODE, quiet: true, vrName: 'PC monitor relay' });
  const headset = startRelay({ port: 0, host: '127.0.0.1', code: VR_CODE, quiet: true, vrName: 'Remote Quest 3' });
  await Promise.all([pcRelay.ready, headset.ready]);

  const pcBase = `http://127.0.0.1:${pcRelay.port}`;
  const headsetPackets = [];
  const headsetStatuses = [];
  const headsetPads = [];
  headset.relay.on('pcm', (data) => {
    headsetPackets.push({ seq: readPcmSequence(data), peak: pcmPeak(data), at: performance.now() });
  });
  headset.relay.on('status', (status) => headsetStatuses.push({ ...status, at: performance.now() }));
  headset.relay.on('soundboard', (pads) => headsetPads.push(pads));

  const browser = await chromium.launch(launchOptions());
  const pageErrors = [];
  const consoleErrors = [];
  let context;
  try {
    context = await browser.newContext({ viewport: { width: 1440, height: 1050 } });
    const page = await context.newPage();
    page.on('pageerror', (error) => pageErrors.push(error.message));
    page.on('console', (message) => {
      if (message.type() === 'error') consoleErrors.push(message.text());
    });
    page.on('dialog', (dialog) => dialog.accept());
    const snapshot = () => page.evaluate(() => window.__vrmic.snapshot());
    const go = async (view) => {
      await page.locator(`.nav-item[data-view="${view}"]`).click();
      await page.locator(`.view[data-view="${view}"]`).waitFor({ state: 'visible' });
    };
    const sendToController = (message) => {
      const peer = headset.relay.controller;
      if (!peer) throw new Error('Headset has no controller connected');
      peer.sendText(JSON.stringify(message));
    };

    // 1. The PC page is served by the PC relay. It must NOT pretend to be connected to a headset.
    await page.goto(`${pcBase}/`, { waitUntil: 'domcontentloaded' });
    await page.locator('#viewConnection').waitFor({ state: 'visible' });
    let snap = await snapshot();
    check('PC page opens in Connection Settings with no fake connection', snap.connection === 'idle' && snap.view === 'connection' && snap.standalone === false && snap.target === null);
    check('PC page identifies itself as the PC relay, not the headset', snap.embedded === false);
    check('PC page shows both headset address and pairing code fields', (await page.locator('#headsetHost').isVisible()) && (await page.locator('#codeInput').isVisible()));
    const discover = await fetch(`${pcBase}/api/discover?timeout=300`).then((response) => response.json());
    check('PC relay exposes a Wi-Fi discovery endpoint', Array.isArray(discover.devices), `discoveryPort ${discover.discoveryPort}`);

    // 2. Wrong code is rejected and explained.
    await page.locator('#headsetHost').fill(`127.0.0.1:${headset.port}`);
    await page.locator('#codeInput').fill('ZZZZZZ');
    await page.locator('#pairSubmit').click();
    await waitUntil(async () => (await snapshot()).connection === 'error', { label: 'wrong-code error state' });
    check('wrong pairing code produces a clear error, not a fake connection', (await page.locator('#pairError').textContent()).length > 10 && (await snapshot()).view === 'connection');

    // 3. Correct code connects directly to the separate headset relay.
    await page.locator('#codeInput').fill(VR_CODE);
    await page.locator('#pairSubmit').click();
    await waitUntil(async () => (await snapshot()).connection === 'connected', { label: 'PC to headset connection' });
    snap = await snapshot();
    check('PC page connects to the separate headset', snap.connection === 'connected' && snap.vr === 'Remote Quest 3');
    check('PC page targets the headset address and port', snap.target && snap.target.port === headset.port && snap.target.kind === 'headset', `${snap.target?.host}:${snap.target?.port}`);
    check('PC page shows the dashboard after connecting', snap.view === 'dashboard' && (await page.locator('#viewDashboard').isVisible()));
    check('headset reports a connected controller', Boolean(headset.relay.controller));
    await waitUntil(() => headsetPads.length >= 1, { label: 'soundboard pads synced to headset' });
    check('soundboard pads are synced to the headset', headsetPads.at(-1).length === 8 && headsetPads.at(-1)[0].label === 'Air Horn');

    // 4. Audio uploaded on the PC reaches the headset PCM sink.
    await page.locator('#fileInput').setInputFiles([files.wav]);
    await waitUntil(async () => (await snapshot()).tracks === 1, { label: 'WAV upload' });
    await go('library');
    await page.locator('#trackList .track-item [data-action="play"]').click();
    await waitUntil(async () => (await snapshot()).playing === true, { label: 'WAV playback starts' });
    await waitUntil(() => headsetPackets.some((packet) => packet.peak >= 5000), { label: 'audible PCM at the headset' });
    const audible = headsetPackets.find((packet) => packet.peak >= 5000);
    check('audio from the PC page streams to the separate headset', audible.peak > 5000, `peak ${audible.peak}/32767`);
    await waitUntil(() => headsetStatuses.some((status) => status.transport === 'playing' && status.track === 'test-tone.wav' && status.durationMs > 500), { label: 'track metadata synced' });
    check('playback title, duration and position are synced to the headset', headsetStatuses.some((status) => status.track === 'test-tone.wav' && status.durationMs > 500));
    check('mini player appears on non-dashboard views', await page.locator('#miniPlayer').isVisible());

    // 5. Headset remote commands control the PC player.
    sendToController({ type: 'command', action: 'pause' });
    await waitUntil(async () => (await snapshot()).playing === false, { label: 'headset pause command' });
    check('headset pause button pauses PC playback', true);
    sendToController({ type: 'command', action: 'resume' });
    await waitUntil(async () => (await snapshot()).playing === true, { label: 'headset resume command' });
    check('headset play button resumes PC playback', true);

    sendToController({ type: 'command', action: 'loop', value: true });
    await waitUntil(async () => (await snapshot()).loopTrack === true, { label: 'headset loop on' });
    check('headset loop button turns loop on and syncs status', true);
    sendToController({ type: 'command', action: 'loop', value: false });
    await waitUntil(async () => (await snapshot()).loopTrack === false, { label: 'headset loop off' });
    check('headset loop button turns loop off', true);

    sendToController({ type: 'command', action: 'stop' });
    await waitUntil(async () => (await snapshot()).playing === false, { label: 'headset stop command' });
    check('headset stop button stops PC playback', true);

    const cursorBeforePad = headsetPackets.length;
    sendToController({ type: 'command', action: 'trigger_pad', padId: 'builtin-ding' });
    await waitUntil(() => headsetPackets.slice(cursorBeforePad).some((packet) => packet.peak > 300), { label: 'headset-triggered pad audio' });
    check('headset soundboard tap plays the pad on the PC and returns audio', headsetPackets.slice(cursorBeforePad).some((packet) => packet.peak > 300));

    // 6. Disconnect and reconnect from the PC page.
    await go('connection');
    await page.locator('#pairDisconnect').click();
    await waitUntil(async () => (await snapshot()).connection === 'disconnected', { label: 'PC disconnect' });
    await waitUntil(() => headset.relay.controller === null, { label: 'headset drops controller' });
    check('disconnect from the PC closes the headset connection', (await page.locator('#pairDisconnect').isHidden()));
    await page.locator('#pairSubmit').click();
    await waitUntil(async () => (await snapshot()).connection === 'connected', { label: 'PC reconnect' });
    check('PC reconnects to the headset using the saved address and code', (await snapshot()).view === 'dashboard' && Boolean(headset.relay.controller));

    // 7. Reloading the bare PC page returns to Connection Settings (no stale/fake "connected" view).
    await page.goto(`${pcBase}/`, { waitUntil: 'domcontentloaded' });
    await page.locator('#viewConnection').waitFor({ state: 'visible' });
    snap = await snapshot();
    check('reloading the bare PC page does not fake a headset connection', snap.connection === 'idle' && snap.view === 'connection');
    check('saved headset address is offered again after reload', ((await page.locator('#headsetHost').inputValue()) || '').length > 0);

    check('no uncaught page errors on the PC controller', pageErrors.length === 0, pageErrors.join(' | ') || 'none');
    if (consoleErrors.length > 0) console.log(`NOTE  console errors: ${consoleErrors.join(' | ')}`);
    console.log(`\nREMOTE SUMMARY ${summary.passed} checks passed`);
  } finally {
    await context?.close().catch(() => {});
    await browser.close().catch(() => {});
    await pcRelay.close();
    await headset.close();
  }
}

main().catch((error) => {
  console.error(`\nREMOTE E2E FAILED: ${error.message}`);
  process.exitCode = 1;
});
