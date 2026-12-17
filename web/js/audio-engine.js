// Web Audio engine for the controller.
// It mixes the main player and all soundboard one-shots into one stereo stream,
// packetizes it as 20 ms s16le frames, and exposes a local monitor output.
import { PCM_FORMAT } from './protocol.js';

const FRAMES_PER_PACKET = PCM_FORMAT.framesPerPacket;

function floatToPcm16(left, right) {
  const pcm = new Int16Array(FRAMES_PER_PACKET * 2);
  for (let i = 0; i < FRAMES_PER_PACKET; i += 1) {
    let l = left[i];
    let r = right[i];
    l = l > 1 ? 1 : l < -1 ? -1 : l;
    r = r > 1 ? 1 : r < -1 ? -1 : r;
    pcm[i * 2] = l < 0 ? l * 0x8000 : l * 0x7fff;
    pcm[i * 2 + 1] = r < 0 ? r * 0x8000 : r * 0x7fff;
  }
  return pcm;
}

export class AudioEngine {
  constructor({ onPacket, onError } = {}) {
    this.onPacket = onPacket || (() => {});
    this.onError = onError || (() => {});
    this.ctx = null;
    this.captureInput = null;
    this.captureNode = null;
    this.captureMode = 'none';
    this.monitorGain = null;
    this.sinkGain = null;
    this.sources = new Map();
    this.initPromise = null;

    // Reusable accumulator for the ScriptProcessor fallback.
    this._left = new Float32Array(FRAMES_PER_PACKET);
    this._right = new Float32Array(FRAMES_PER_PACKET);
    this._fill = 0;
  }

  get initialized() {
    return Boolean(this.ctx);
  }

  get sampleRate() {
    return this.ctx ? this.ctx.sampleRate : 0;
  }

  get canChooseOutput() {
    return Boolean(this.ctx && typeof this.ctx.setSinkId === 'function' && navigator.mediaDevices?.enumerateDevices);
  }

  async init() {
    if (this.initPromise) return this.initPromise;
    this.initPromise = this._init().catch((error) => {
      this.initPromise = null;
      throw error;
    });
    return this.initPromise;
  }

  async _init() {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) throw new Error('This browser does not support the Web Audio API. Use Chrome, Edge, Firefox or Safari.');

    let ctx;
    try {
      ctx = new Ctx({ sampleRate: PCM_FORMAT.sampleRate, latencyHint: 'interactive' });
    } catch {
      ctx = new Ctx();
    }
    if (ctx.sampleRate !== PCM_FORMAT.sampleRate) {
      await ctx.close().catch(() => {});
      throw new Error('This browser cannot open a 48 kHz audio stream. Use a recent version of Chrome, Edge, Firefox or Safari.');
    }
    this.ctx = ctx;

    this.monitorGain = ctx.createGain();
    this.monitorGain.gain.value = 0;
    this.monitorGain.connect(ctx.destination);

    this.sinkGain = ctx.createGain();
    this.sinkGain.gain.value = 0;
    this.sinkGain.connect(ctx.destination);

    await this._createCaptureNode();
    return this;
  }

  async _createCaptureNode() {
    const ctx = this.ctx;
    // AudioWorklet needs a secure context (HTTPS or localhost). On a plain
    // http://LAN-IP page, use the older ScriptProcessorNode so phones still work.
    if (window.isSecureContext && ctx.audioWorklet) {
      try {
        await ctx.audioWorklet.addModule(new URL('./pcm-worklet.js', import.meta.url));
        const node = new AudioWorkletNode(ctx, 'pcm-capture', {
          numberOfInputs: 1,
          numberOfOutputs: 1,
          channelCount: 2,
          channelCountMode: 'explicit',
          channelInterpretation: 'speakers',
        });
        node.port.onmessage = (event) => this.onPacket(new Uint8Array(event.data));
        node.connect(this.sinkGain);
        this.captureInput = node;
        this.captureNode = node;
        this.captureMode = 'worklet';
        return;
      } catch (error) {
        console.warn('AudioWorklet setup failed, using ScriptProcessor fallback:', error);
      }
    }

    const node = ctx.createScriptProcessor(2048, 2, 2);
    node.channelCountMode = 'explicit';
    node.channelInterpretation = 'speakers';
    node.onaudioprocess = (event) => {
      const out = event.outputBuffer;
      for (let c = 0; c < out.numberOfChannels; c += 1) out.getChannelData(c).fill(0);
      const left = event.inputBuffer.getChannelData(0);
      const right = event.inputBuffer.numberOfChannels > 1 ? event.inputBuffer.getChannelData(1) : left;
      this._pushFloatBlock(left, right);
    };
    node.connect(this.sinkGain);
    this.captureInput = node;
    this.captureNode = node;
    this.captureMode = 'script';
  }

  _pushFloatBlock(left, right) {
    let offset = 0;
    while (offset < left.length) {
      const take = Math.min(FRAMES_PER_PACKET - this._fill, left.length - offset);
      this._left.set(left.subarray(offset, offset + take), this._fill);
      this._right.set(right.subarray(offset, offset + take), this._fill);
      this._fill += take;
      offset += take;
      if (this._fill === FRAMES_PER_PACKET) {
        const pcm = floatToPcm16(this._left, this._right);
        this._fill = 0;
        this.onPacket(new Uint8Array(pcm.buffer));
      }
    }
  }

  async ensureRunning() {
    if (!this.ctx) await this.init();
    if (this.ctx.state !== 'running') {
      try {
        await this.ctx.resume();
      } catch {
        throw new Error('The browser blocked audio. Tap Play again to allow sound.');
      }
    }
    return this.ctx;
  }

  /** Connect a media element to the capture mix and the local monitor. */
  attachElement(element) {
    if (!this.ctx) throw new Error('Audio engine is not initialized.');
    if (this.sources.has(element)) return this.sources.get(element);
    const source = this.ctx.createMediaElementSource(element);
    source.connect(this.captureInput);
    source.connect(this.monitorGain);
    this.sources.set(element, source);
    return source;
  }

  detachElement(element) {
    const source = this.sources.get(element);
    if (!source) return;
    try {
      source.disconnect();
    } catch {
      /* already disconnected */
    }
    this.sources.delete(element);
  }

  /** Gain applied to the local monitor only. The streamed PCM stays at full scale. */
  setMonitorGain(value) {
    if (!this.ctx) return;
    const gain = Math.max(0, Math.min(1, Number(value) || 0));
    this.monitorGain.gain.setTargetAtTime(gain, this.ctx.currentTime, 0.008);
  }

  async setOutputDevice(deviceId) {
    if (!this.ctx) await this.init();
    if (typeof this.ctx.setSinkId !== 'function') {
      throw new Error('This browser cannot select an output device. Use Chrome or Edge on a computer.');
    }
    await this.ctx.setSinkId(deviceId || '');
  }

  async listOutputDevices() {
    if (!navigator.mediaDevices?.enumerateDevices) return [];
    const devices = await navigator.mediaDevices.enumerateDevices();
    return devices
      .filter((device) => device.kind === 'audiooutput')
      .map((device, index) => ({
        deviceId: device.deviceId,
        label: device.label || `Audio output ${index + 1}`,
      }));
  }
}
