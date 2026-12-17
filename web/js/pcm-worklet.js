// AudioWorklet that converts the mixed stereo signal into 20 ms s16le stereo frames.
// The controller runs its AudioContext at 48 kHz, so 960 frames are exactly 20 ms.
const FRAMES_PER_PACKET = 960;
const CHANNELS = 2;

class PcmCaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.left = new Float32Array(FRAMES_PER_PACKET);
    this.right = new Float32Array(FRAMES_PER_PACKET);
    this.fill = 0;
  }

  flush() {
    const pcm = new Int16Array(FRAMES_PER_PACKET * CHANNELS);
    for (let i = 0; i < FRAMES_PER_PACKET; i += 1) {
      let l = this.left[i];
      let r = this.right[i];
      l = l > 1 ? 1 : l < -1 ? -1 : l;
      r = r > 1 ? 1 : r < -1 ? -1 : r;
      pcm[i * 2] = l < 0 ? l * 0x8000 : l * 0x7fff;
      pcm[i * 2 + 1] = r < 0 ? r * 0x8000 : r * 0x7fff;
    }
    this.port.postMessage(pcm.buffer, [pcm.buffer]);
    this.fill = 0;
  }

  process(inputs, outputs) {
    const output = outputs[0];
    if (output) {
      for (const channel of output) channel.fill(0);
    }

    const input = inputs[0];
    if (!input || input.length === 0) return true;

    const left = input[0];
    const right = input[1] || input[0];
    let offset = 0;

    while (offset < left.length) {
      const room = FRAMES_PER_PACKET - this.fill;
      const take = Math.min(room, left.length - offset);
      this.left.set(left.subarray(offset, offset + take), this.fill);
      this.right.set(right.subarray(offset, offset + take), this.fill);
      this.fill += take;
      offset += take;
      if (this.fill === FRAMES_PER_PACKET) this.flush();
    }

    return true;
  }
}

registerProcessor('pcm-capture', PcmCaptureProcessor);
