import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildPcmPacket,
  fileKind,
  formatBytes,
  formatTime,
  isValidCode,
  isValidPcmPacket,
  normalizeCode,
  PCM_FORMAT,
  readPcmSequence,
} from '../web/js/protocol.js';

test('pairing codes are normalized and checked', () => {
  assert.equal(normalizeCode(' ab-c 234 '), 'ABC234');
  assert.equal(normalizeCode('abc234extra'), 'ABC234');
  assert.equal(isValidCode('abc-234'), true);
  assert.equal(isValidCode('ABC23'), false);
  assert.equal(isValidCode(''), false);
});

test('audio and video formats are recognized by extension or MIME type', () => {
  for (const name of ['song.mp3', 'clip.WAV', 'loop.ogg', 'voice.m4a', 'sound.opus', 'thing.flac']) {
    assert.equal(fileKind(name, ''), 'audio', name);
  }
  for (const name of ['meme.mp4', 'clip.webm', 'phone.mov', 'movie.m4v', 'video.mkv']) {
    assert.equal(fileKind(name, ''), 'video', name);
  }
  assert.equal(fileKind('blob', 'audio/mpeg'), 'audio');
  assert.equal(fileKind('blob', 'video/mp4'), 'video');
  assert.equal(fileKind('notes.txt', 'text/plain'), null);
  assert.equal(fileKind('photo.png', 'image/png'), null);
});

test('PCM packets contain a big-endian sequence number and s16le stereo audio', () => {
  const pcm = new Int16Array([1000, -1000, 32767, -32768]);
  const packet = buildPcmPacket(0x01020304, pcm.buffer);
  assert.equal(packet.byteLength, PCM_FORMAT.headerBytes + 8);
  assert.deepEqual([...packet.slice(0, 4)], [1, 2, 3, 4]);
  assert.equal(readPcmSequence(packet), 0x01020304);
  assert.equal(isValidPcmPacket(packet), true);
  assert.equal(isValidPcmPacket(packet.slice(0, 4)), false);
  assert.equal(isValidPcmPacket(packet.slice(0, 7)), false);

  const full = buildPcmPacket(7, new Uint8Array(PCM_FORMAT.payloadBytes).buffer);
  assert.equal(full.byteLength, PCM_FORMAT.packetBytes);
  assert.equal(readPcmSequence(full), 7);
});

test('time and size formatting is readable', () => {
  assert.equal(formatTime(0), '0:00');
  assert.equal(formatTime(65), '1:05');
  assert.equal(formatTime(3725), '1:02:05');
  assert.equal(formatTime(NaN), '0:00');
  assert.equal(formatBytes(900), '900 B');
  assert.equal(formatBytes(1536), '1.5 KB');
  assert.equal(formatBytes(5 * 1024 * 1024), '5.0 MB');
});
