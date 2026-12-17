import test from 'node:test';
import assert from 'node:assert/strict';
import { WebSocket } from 'ws';
import { startRelay } from '../server/server.js';
import { buildPcmPacket, PCM_FORMAT, readPcmSequence } from '../web/js/protocol.js';

const CODE = 'K7M2QP';

class TestClient {
  constructor(ws) {
    this.ws = ws;
    this.json = [];
    this.binary = [];
    this.closed = null;
    this.waiters = [];
    ws.on('message', (data, isBinary) => {
      if (isBinary) this.binary.push(Buffer.from(data));
      else this.json.push(JSON.parse(data.toString()));
      this.flush();
    });
    ws.on('close', (code, reason) => {
      this.closed = { code, reason: reason.toString() };
      this.flush();
    });
  }

  flush() {
    for (const waiter of [...this.waiters]) {
      const value = waiter.check();
      if (value !== undefined) {
        this.waiters.splice(this.waiters.indexOf(waiter), 1);
        clearTimeout(waiter.timer);
        waiter.resolve(value);
      }
    }
  }

  waitFor(check, timeout = 4000) {
    const value = check();
    if (value !== undefined) return Promise.resolve(value);
    return new Promise((resolve, reject) => {
      const waiter = { check, resolve };
      waiter.timer = setTimeout(() => {
        this.waiters.splice(this.waiters.indexOf(waiter), 1);
        reject(new Error('Timed out waiting for relay message'));
      }, timeout);
      this.waiters.push(waiter);
    });
  }

  waitJson(predicate, timeout) {
    return this.waitFor(() => this.json.find(predicate), timeout);
  }

  waitJsonCount(count, predicate, timeout) {
    return this.waitFor(() => (this.json.filter(predicate).length >= count ? this.json.filter(predicate)[count - 1] : undefined), timeout);
  }

  waitBinary(predicate = () => true, timeout) {
    return this.waitFor(() => this.binary.find(predicate), timeout);
  }

  waitClosed(timeout) {
    return this.waitFor(() => this.closed || undefined, timeout);
  }

  sendJson(value) {
    this.ws.send(JSON.stringify(value));
  }

  sendBinary(value) {
    this.ws.send(value, { binary: true });
  }
}

function connectClient(port, code = CODE) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?role=controller&code=${encodeURIComponent(code)}`);
    const client = new TestClient(ws);
    ws.once('open', () => setTimeout(() => resolve(client), 20));
    ws.once('error', reject);
  });
}

async function withRelay(run, options = {}) {
  const relay = startRelay({ port: 0, host: '127.0.0.1', code: CODE, quiet: true, ...options });
  await relay.ready;
  try {
    await run(relay);
  } finally {
    await relay.close();
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitUntil(check, timeout = 4000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (check()) return;
    await sleep(10);
  }
  throw new Error('Timed out waiting for condition');
}

test('serves the controller, health endpoint, assets and blocks path traversal', async () => {
  await withRelay(async (relay) => {
    const base = `http://127.0.0.1:${relay.port}`;
    const health = await fetch(`${base}/api/health`).then((r) => r.json());
    assert.equal(health.ok, true);
    assert.equal(health.protocol, 1);
    assert.equal(health.embedded, false);
    assert.equal(health.discoveryPort, 41234);

    const html = await fetch(`${base}/`).then((r) => r.text());
    assert.match(html, /VR MIC PLAYER/);
    assert.match(html, /id="soundGrid"/);

    const js = await fetch(`${base}/js/app.js`);
    assert.equal(js.status, 200);
    assert.match(js.headers.get('content-type'), /javascript/);

    const sound = await fetch(`${base}/sounds/airhorn.wav`);
    assert.equal(sound.status, 200);
    assert.equal(sound.headers.get('content-type'), 'audio/wav');
    assert.equal((await sound.arrayBuffer()).byteLength > 10000, true);

    const traversal = await fetch(`${base}/..%2fpackage.json`);
    assert.equal(traversal.status, 403);

    const hidden = await fetch(`${base}/api/info`);
    assert.equal(hidden.status, 404, 'the pairing code must not be readable over HTTP');

    const post = await fetch(`${base}/`, { method: 'POST' });
    assert.equal(post.status, 405);
  });
});

test('rejects a wrong pairing code and a non-controller role', async () => {
  await withRelay(async (relay) => {
    const bad = await connectClient(relay.port, 'WRONG1');
    const error = await bad.waitJson((m) => m.type === 'error');
    assert.equal(error.code, 'bad_code');
    assert.equal((await bad.waitClosed()).code, 4003);

    const vr = await connectClient(relay.port, CODE);
    // connectClient uses role=controller, so open a raw WebSocket with another role.
    const wrongRole = new WebSocket(`ws://127.0.0.1:${relay.port}/ws?role=vr&code=${CODE}`);
    const wrongMessages = [];
    wrongRole.on('message', (data) => wrongMessages.push(data.toString()));
    const closed = await new Promise((resolve) => wrongRole.on('close', (code) => resolve(code)));
    assert.equal(closed, 4003);
    assert.match(wrongMessages.join(''), /bad_role/);
    vr.ws.close();
  });
});

test('pairs with the welcome message and streams PCM without changes', async () => {
  await withRelay(async (relay) => {
    const received = [];
    relay.relay.on('pcm', (data) => received.push(Buffer.from(data)));
    const client = await connectClient(relay.port);

    const welcome = await client.waitJson((m) => m.type === 'welcome');
    assert.equal(welcome.protocol, 1);
    assert.equal(welcome.session.code, CODE);
    assert.equal(welcome.session.vr.connected, true);
    assert.deepEqual(welcome.state, { volume: 0.8, muted: false, transport: 'stopped', track: null, loop: false, positionMs: 0, durationMs: 0 });

    client.sendJson({ type: 'hello', name: 'Test Phone' });
    await client.waitJsonCount(1, (m) => m.type === 'welcome');

    const pcm = new Uint8Array(PCM_FORMAT.payloadBytes);
    for (let i = 0; i < pcm.length; i += 1) pcm[i] = (i * 7 + 3) & 0xff;
    const packet = Buffer.from(buildPcmPacket(123456, pcm.buffer));
    const start = performance.now();
    client.sendBinary(packet);

    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('No PCM forwarded')), 3000);
      relay.relay.once('pcm', () => {
        clearTimeout(timer);
        resolve();
      });
    });
    const elapsed = performance.now() - start;

    assert.equal(received.length, 1);
    assert.equal(received[0].byteLength, PCM_FORMAT.packetBytes);
    assert.equal(readPcmSequence(received[0]), 123456);
    assert.equal(Buffer.compare(received[0], packet), 0, 'relay must not modify audio bytes');
    assert.equal(elapsed < 1000, true, `loopback forward took ${elapsed.toFixed(1)} ms`);

    // Malformed binary frames are ignored.
    client.sendBinary(Buffer.from([1, 2, 3]));
    await sleep(80);
    assert.equal(received.length, 1);

    client.ws.close();
  });
});

test('forwards commands and status, and answers ping with pong', async () => {
  await withRelay(async (relay) => {
    const commands = [];
    relay.relay.on('command', (message) => commands.push(message));
    const syncedPads = [];
    relay.relay.on('soundboard', (pads) => syncedPads.push(pads));
    const client = await connectClient(relay.port);
    await client.waitJson((m) => m.type === 'welcome');

    client.sendJson({ type: 'command', action: 'volume', value: 0.42 });
    client.sendJson({ type: 'command', action: 'mute', value: true });
    await waitUntil(() => commands.length >= 2);

    assert.equal(commands[0].action, 'volume');
    assert.equal(commands[0].value, 0.42);
    assert.equal(commands[1].value, true);
    assert.equal(relay.relay.state.volume, 0.42);
    assert.equal(relay.relay.state.muted, true);

    client.sendJson({ type: 'status', transport: 'playing', track: 'meme.mp3', loop: true, positionMs: 1500.4, durationMs: 42000 });
    await waitUntil(() => relay.relay.state.transport === 'playing');
    assert.equal(relay.relay.state.track, 'meme.mp3');
    assert.equal(relay.relay.state.loop, true);
    assert.equal(relay.relay.state.positionMs, 1500);
    assert.equal(relay.relay.state.durationMs, 42000);

    client.sendJson({
      type: 'soundboard',
      pads: [
        { id: 'builtin-ding', label: 'Ding', emoji: '🔔', color: 4, kind: 'builtin' },
        { id: 'pad-1', label: 'My Meme', emoji: '😂', color: 12, kind: 'custom' },
        { id: '', label: 'Bad pad' },
      ],
    });
    await waitUntil(() => syncedPads.length === 1);
    assert.equal(syncedPads[0].length, 2);
    assert.deepEqual(syncedPads[0][0], { id: 'builtin-ding', label: 'Ding', emoji: '🔔', color: 4, kind: 'builtin' });
    assert.equal(syncedPads[0][1].color, 4);
    assert.equal(syncedPads[0][1].kind, 'custom');

    client.sendJson({ type: 'ping', t: 1234.5 });
    const pong = await client.waitJson((m) => m.type === 'pong');
    assert.equal(pong.t, 1234.5);

    // Out-of-range values are clamped rather than trusted.
    client.sendJson({ type: 'command', action: 'volume', value: 99 });
    await sleep(50);
    assert.equal(relay.relay.state.volume, 1);

    client.ws.close();
  });
});

test('a new controller replaces the old one, and a dropped controller can reconnect', async () => {
  await withRelay(async (relay) => {
    const pcmEvents = [];
    relay.relay.on('pcm', (data) => pcmEvents.push(readPcmSequence(data)));

    const first = await connectClient(relay.port);
    await first.waitJson((m) => m.type === 'welcome');

    const second = await connectClient(relay.port);
    const welcome = await second.waitJson((m) => m.type === 'welcome');
    assert.equal(welcome.session.code, CODE);
    assert.equal((await first.waitClosed()).code, 4001);

    const packet = (seq) => Buffer.from(buildPcmPacket(seq, new Uint8Array(PCM_FORMAT.payloadBytes).buffer));
    first.sendBinary(packet(1));
    second.sendBinary(packet(2));
    await new Promise((resolve) => setTimeout(resolve, 80));
    assert.deepEqual(pcmEvents, [2], 'only the active controller may stream');

    // Simulate a network drop, then a fresh connection with the same code.
    second.ws.terminate();
    await second.waitClosed();
    await sleep(40);

    const third = await connectClient(relay.port);
    await third.waitJson((m) => m.type === 'welcome');
    third.sendBinary(packet(3));
    await waitUntil(() => pcmEvents.includes(3));
    assert.deepEqual(pcmEvents, [2, 3]);

    // The welcome state still carries the last volume/mute/status values.
    third.sendJson({ type: 'command', action: 'volume', value: 0.25 });
    third.ws.terminate();
    await third.waitClosed();
    await sleep(40);
    const fourth = await connectClient(relay.port);
    const nextWelcome = await fourth.waitJson((m) => m.type === 'welcome');
    assert.equal(nextWelcome.state.volume, 0.25);
    fourth.ws.close();
  });
});

test('disconnecting from the headset closes the active controller with code 4002', async () => {
  await withRelay(async (relay) => {
    const client = await connectClient(relay.port);
    await client.waitJson((m) => m.type === 'welcome');
    relay.relay.disconnectController();
    const closed = await client.waitClosed();
    assert.equal(closed.code, 4002);

    const again = await connectClient(relay.port);
    const welcome = await again.waitJson((m) => m.type === 'welcome');
    assert.equal(welcome.session.code, CODE);
    again.ws.close();
  });
});
