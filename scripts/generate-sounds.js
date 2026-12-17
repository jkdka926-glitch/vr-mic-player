// Generates the built-in, original, CC0 soundboard clips in web/sounds.
// Run with: npm run generate:sounds
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'web', 'sounds');
const RATE = 48000;
mkdirSync(OUT, { recursive: true });

function writeWav(name, samples) {
  const data = Buffer.alloc(samples.length * 2);
  for (let i = 0; i < samples.length; i += 1) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    data.writeInt16LE(Math.round(s * 32767), i * 2);
  }
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + data.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(RATE, 24);
  header.writeUInt32LE(RATE * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(data.length, 40);
  writeFileSync(join(OUT, name), Buffer.concat([header, data]));
  console.log(`wrote sounds/${name} (${(samples.length / RATE).toFixed(2)} s)`);
}

function synth(duration, fn) {
  const out = new Float32Array(Math.floor(duration * RATE));
  for (let i = 0; i < out.length; i += 1) out[i] = fn(i / RATE, i);
  return out;
}

// Deterministic noise so regenerated files stay identical.
function noise(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return (s / 0xffffffff) * 2 - 1;
  };
}

const attack = (t, a) => Math.min(1, t / a);
const decay = (t, d) => Math.exp(-t / d);
const square = (p) => Math.sin(2 * Math.PI * p);
const saw = (p) => 2 * (p - Math.floor(p + 0.5));
const clamp = (x) => Math.max(-1, Math.min(1, x));

writeWav(
  'airhorn.wav',
  synth(1.45, (t) => {
    const env = attack(t, 0.03) * Math.min(1, (1.45 - t) / 0.12);
    const pitch = 220 - 18 * Math.min(1, t / 1.3) + 5 * Math.sin(2 * Math.PI * 6 * t);
    const pulse = 0.72 + 0.28 * Math.sin(2 * Math.PI * 22 * t);
    const a = saw(t * pitch) + 0.5 * saw(t * pitch * 1.26) + 0.22 * square(t * pitch * 2);
    return clamp(a * 0.48 * env * pulse);
  }),
);

writeWav(
  'rimshot.wav',
  synth(0.5, (t) => {
    const rnd = noise(11);
    const hit = (at, amp) => {
      const dt = t - at;
      if (dt < 0) return 0;
      return amp * (0.55 * square(dt * 190) * decay(dt, 0.035) + 0.75 * rnd() * decay(dt, 0.025));
    };
    return clamp((hit(0, 1) + hit(0.16, 0.55) + hit(0.28, 1.1)) * 0.9);
  }),
);

writeWav(
  'drumroll.wav',
  synth(1.6, (t) => {
    const rnd = noise(23);
    const env = Math.min(1, t / 0.08) * Math.min(1, Math.max(0, (1.6 - t) / 0.25));
    const roll = 0.5 + 0.5 * Math.pow(Math.abs(Math.sin(Math.PI * 24 * t)), 3);
    const body = 0.35 * square(t * 92) + 0.8 * rnd() * roll;
    return clamp(body * env * 0.65);
  }),
);

writeWav(
  'boing.wav',
  synth(0.95, (t) => {
    const env = attack(t, 0.005) * decay(t, 0.34) * Math.min(1, (0.95 - t) / 0.08);
    const bend = 150 + 260 * Math.exp(-t * 4.5) + 34 * Math.sin(2 * Math.PI * 13 * t) * Math.exp(-t * 2.4);
    return clamp((0.85 * Math.sin(2 * Math.PI * t * bend) + 0.18 * saw(t * bend)) * env);
  }),
);

writeWav(
  'ding.wav',
  synth(1.1, (t) => {
    const env = attack(t, 0.002);
    const a = Math.sin(2 * Math.PI * 1320 * t) * decay(t, 0.3);
    const b = 0.6 * Math.sin(2 * Math.PI * 1760 * t) * decay(t, 0.24);
    const c = 0.3 * Math.sin(2 * Math.PI * 2640 * t) * decay(t, 0.12);
    return clamp((a + b + c) * 0.45 * env);
  }),
);

writeWav(
  'applause.wav',
  synth(1.8, (t) => {
    const rnd = noise(37);
    let value = 0;
    const density = Math.max(0, Math.min(1, (1.8 - t) / 0.35)) * Math.min(1, t / 0.1);
    for (let k = 0; k < 7; k += 1) {
      const phase = (t * (17 + k * 5.3) + k * 0.37) % 1;
      value += rnd() * Math.exp(-phase * 7) * density;
    }
    return clamp(value * 0.22 + rnd() * 0.035 * density);
  }),
);

writeWav(
  'sad-trombone.wav',
  synth(2.25, (t) => {
    const notes = [392, 370, 349, 330, 294, 262];
    const step = 2.0 / notes.length;
    const idx = Math.min(notes.length - 1, Math.floor(t / step));
    const local = t - idx * step;
    const wobble = 1 + 0.018 * Math.sin(2 * Math.PI * 5.5 * t) * Math.min(1, local / 0.08);
    const freq = notes[idx] * wobble * (1 - 0.012 * local);
    const env = attack(local, 0.035) * Math.exp(-local * 1.7) * Math.min(1, (2.25 - t) / 0.12);
    const tone = 0.65 * saw(local * freq) + 0.3 * Math.sin(2 * Math.PI * local * freq) + 0.12 * saw(local * freq * 2);
    return clamp(tone * env * 0.55);
  }),
);

writeWav(
  'victory.wav',
  synth(1.3, (t) => {
    const notes = [523.25, 659.25, 783.99, 1046.5];
    const starts = [0, 0.16, 0.32, 0.5];
    let value = 0;
    for (let i = 0; i < notes.length; i += 1) {
      const dt = t - starts[i];
      if (dt < 0) continue;
      const hold = i === notes.length - 1 ? 1.8 : 0.4;
      const env = attack(dt, 0.012) * Math.exp(-dt * hold) * Math.min(1, (1.3 - t) / 0.12);
      const f = notes[i];
      value += env * (0.55 * square(dt * f) + 0.25 * Math.sin(2 * Math.PI * dt * f * 2) + 0.15 * saw(dt * f));
    }
    return clamp(value * 0.4);
  }),
);
