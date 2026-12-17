// Pairing session and WebSocket relay. The browser controller connects here.
// On Android, a Kotlin implementation of the same protocol acts as the headset side.
import { EventEmitter } from 'node:events';
import { randomInt, timingSafeEqual } from 'node:crypto';
import { isValidPcmPacket, normalizeCode, PROTOCOL_VERSION, CODE_ALPHABET, CODE_LENGTH } from '../web/js/protocol.js';

export function generateCode() {
  let code = '';
  for (let i = 0; i < CODE_LENGTH; i += 1) code += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  return code;
}

function codeEquals(expected, actual) {
  const a = Buffer.from(normalizeCode(expected));
  const b = Buffer.from(normalizeCode(actual));
  return a.length === b.length && timingSafeEqual(a, b);
}

/** State and routing for one pairing session. No sockets are created here. */
export class RelayCore extends EventEmitter {
  constructor({ code = generateCode(), vr = { name: 'VR headset', connected: true }, log = () => {} } = {}) {
    super();
    this.code = normalizeCode(code);
    this.vr = { ...vr };
    this.log = log;
    this.controller = null;
    this.state = {
      volume: 0.8,
      muted: false,
      transport: 'stopped',
      track: null,
      loop: false,
      positionMs: 0,
      durationMs: 0,
    };
    this.pads = [];
    this.stats = { pcmPackets: 0, pcmBytes: 0 };
  }

  /** Throw away a pending or current controller because the headset disconnected. */
  disconnectController() {
    const peer = this.controller;
    this.controller = null;
    if (peer) peer.close(4002, 'Disconnected by headset');
    this.emit('controller', null);
  }

  attachController(peer) {
    const previous = this.controller;
    this.controller = peer;
    if (previous) previous.close(4001, 'Replaced by a new controller');
    this.log('controller connected');
    this.emit('controller', { name: 'pending' });
    peer.sendText(
      JSON.stringify({
        type: 'welcome',
        protocol: PROTOCOL_VERSION,
        session: { code: this.code, vr: this.vr },
        state: this.state,
      }),
    );
  }

  detachController(peer) {
    if (this.controller !== peer) return;
    this.controller = null;
    this.log('controller disconnected');
    this.emit('controller', null);
  }

  handleText(peer, raw) {
    if (peer !== this.controller) return;
    let message;
    try {
      message = JSON.parse(String(raw));
    } catch {
      return;
    }
    if (!message || typeof message.type !== 'string') return;

    switch (message.type) {
      case 'hello': {
        const name = typeof message.name === 'string' ? message.name.trim().slice(0, 80) : '';
        this.vr.controller = name || 'Browser controller';
        this.emit('controller', { name: this.vr.controller });
        break;
      }
      case 'command': {
        const action = message.action;
        if (action === 'volume') {
          const value = Number(message.value);
          if (Number.isFinite(value)) this.state.volume = Math.max(0, Math.min(1, value));
        } else if (action === 'mute') {
          this.state.muted = Boolean(message.value);
        }
        this.emit('command', { ...message });
        break;
      }
      case 'status': {
        if (['playing', 'paused', 'stopped'].includes(message.transport)) this.state.transport = message.transport;
        if (typeof message.track === 'string' || message.track === null) this.state.track = message.track;
        if (typeof message.loop === 'boolean') this.state.loop = message.loop;
        if (Number.isFinite(Number(message.positionMs))) this.state.positionMs = Math.max(0, Math.round(Number(message.positionMs)));
        if (Number.isFinite(Number(message.durationMs))) this.state.durationMs = Math.max(0, Math.round(Number(message.durationMs)));
        this.emit('status', { ...this.state });
        break;
      }
      case 'soundboard': {
        const pads = Array.isArray(message.pads) ? message.pads.slice(0, 64) : [];
        this.pads = pads
          .filter((pad) => pad && typeof pad.id === 'string' && pad.id.trim())
          .map((pad) => ({
            id: pad.id.slice(0, 64),
            label: typeof pad.label === 'string' ? pad.label.slice(0, 40) || 'Pad' : 'Pad',
            emoji: typeof pad.emoji === 'string' ? pad.emoji.slice(0, 8) || '✨' : '✨',
            color: Number.isFinite(Number(pad.color)) ? Math.abs(Math.trunc(Number(pad.color))) % 8 : 0,
            kind: ['builtin', 'custom', 'missing'].includes(pad.kind) ? pad.kind : 'custom',
          }));
        this.emit('soundboard', this.pads);
        break;
      }
      case 'ping':
        peer.sendText(JSON.stringify({ type: 'pong', t: message.t }));
        break;
      default:
        break;
    }
  }

  handleBinary(peer, data) {
    if (peer !== this.controller) return;
    if (!isValidPcmPacket(data)) return;
    this.stats.pcmPackets += 1;
    this.stats.pcmBytes += data.byteLength;
    this.emit('pcm', data);
  }

  /** Used by the web controller to check a code before opening the WebSocket. */
  checkCode(code) {
    return codeEquals(this.code, code);
  }

  nextCode() {
    this.code = generateCode();
    this.disconnectController();
    return this.code;
  }
}
