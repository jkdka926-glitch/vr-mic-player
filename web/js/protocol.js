// Shared protocol helpers. This file has no DOM dependencies and is also used by Node tests.

export const PROTOCOL_VERSION = 1;

export const PCM_FORMAT = Object.freeze({
  sampleRate: 48000,
  channels: 2,
  bitsPerSample: 16,
  frameMs: 20,
  framesPerPacket: 960,
  samplesPerPacket: 1920,
  payloadBytes: 3840,
  headerBytes: 4,
  packetBytes: 3844,
});

export const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const CODE_LENGTH = 6;

const AUDIO_EXTENSIONS = /\.(mp3|wav|wave|ogg|oga|opus|m4a|aac|flac|weba)$/i;
const VIDEO_EXTENSIONS = /\.(mp4|m4v|webm|mov|mkv|ogv)$/i;

/** Remove spaces and punctuation and upper-case a pairing code. */
export function normalizeCode(value) {
  return String(value ?? '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, CODE_LENGTH);
}

export function isValidCode(value) {
  return normalizeCode(value).length === CODE_LENGTH;
}

/** Classify an uploaded file as audio, video or null (unsupported). */
export function fileKind(name, mime = '') {
  const cleanName = String(name ?? '');
  const cleanMime = String(mime ?? '').toLowerCase();
  if (cleanMime.startsWith('video/') || VIDEO_EXTENSIONS.test(cleanName)) return 'video';
  if (cleanMime.startsWith('audio/') || AUDIO_EXTENSIONS.test(cleanName)) return 'audio';
  return null;
}

/** Build one binary PCM packet: 4-byte big-endian sequence number + s16le stereo PCM. */
export function buildPcmPacket(sequence, pcmBuffer) {
  const pcm = new Uint8Array(pcmBuffer);
  const packet = new Uint8Array(PCM_FORMAT.headerBytes + pcm.byteLength);
  new DataView(packet.buffer).setUint32(0, sequence >>> 0, false);
  packet.set(pcm, PCM_FORMAT.headerBytes);
  return packet;
}

export function readPcmSequence(buffer) {
  const view = new DataView(buffer instanceof ArrayBuffer ? buffer : buffer.buffer, buffer.byteOffset ?? 0, 4);
  return view.getUint32(0, false);
}

/** Validate a binary audio packet received by a relay. */
export function isValidPcmPacket(buffer) {
  if (!(buffer instanceof Uint8Array)) return false;
  if (buffer.byteLength <= PCM_FORMAT.headerBytes) return false;
  const payload = buffer.byteLength - PCM_FORMAT.headerBytes;
  return payload % (PCM_FORMAT.channels * 2) === 0;
}

export function formatTime(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const whole = Math.floor(seconds);
  const hours = Math.floor(whole / 3600);
  const minutes = Math.floor((whole % 3600) / 60);
  const secs = whole % 60;
  if (hours > 0) return `${hours}:${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  return `${minutes}:${String(secs).padStart(2, '0')}`;
}

export function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10240 ? 1 : 0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
