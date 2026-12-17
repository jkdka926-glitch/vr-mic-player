// Generates temporary media fixtures for browser tests. Not committed.
// Requires ffmpeg-static. Usage: npm run generate:fixtures
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import ffmpegPath from 'ffmpeg-static';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const FIXTURE_DIR = join(ROOT, '.tmp', 'fixtures');

function ffmpeg(args) {
  execFileSync(ffmpegPath, ['-hide_banner', '-loglevel', 'error', '-y', ...args], { stdio: 'inherit' });
}

export function generateFixtures({ force = false } = {}) {
  if (!ffmpegPath || !existsSync(ffmpegPath)) {
    throw new Error('ffmpeg-static is not installed. Run: npm install, then: node node_modules/ffmpeg-static/install.js');
  }
  mkdirSync(FIXTURE_DIR, { recursive: true });
  const out = (name) => join(FIXTURE_DIR, name);
  const files = {
    wav: out('test-tone.wav'),
    mp3: out('test-tone.mp3'),
    ogg: out('test-tone.ogg'),
    m4a: out('test-tone.m4a'),
    webm: out('test-video.webm'),
    mp4: out('test-video.mp4'),
  };
  if (!force && Object.values(files).every((file) => existsSync(file))) return files;

  // ffmpeg's sine source is quiet (about -26 dB at volume 0.55), so raise it to a clear, non-clipping level.
  const tone = 'sine=frequency=523.25:duration=1.35,volume=6.0';
  ffmpeg(['-f', 'lavfi', '-i', tone, '-ac', '2', '-ar', '48000', '-c:a', 'pcm_s16le', files.wav]);
  ffmpeg(['-f', 'lavfi', '-i', tone, '-ac', '2', '-ar', '44100', '-c:a', 'libmp3lame', '-b:a', '128k', files.mp3]);
  ffmpeg(['-f', 'lavfi', '-i', tone, '-ac', '2', '-ar', '44100', '-c:a', 'libvorbis', '-q:a', '4', files.ogg]);
  ffmpeg(['-f', 'lavfi', '-i', tone, '-ac', '2', '-ar', '44100', '-c:a', 'aac', '-b:a', '128k', files.m4a]);

  // Tiny video with an audio track. Only the audio track should reach the stream.
  ffmpeg([
    '-f', 'lavfi', '-i', 'testsrc=size=320x240:rate=15:duration=1.35',
    '-f', 'lavfi', '-i', 'sine=frequency=659.25:duration=1.35,volume=6.0',
    '-c:v', 'libvpx', '-b:v', '160k', '-c:a', 'libvorbis', '-ac', '2', '-ar', '48000', '-shortest', files.webm,
  ]);
  ffmpeg([
    '-f', 'lavfi', '-i', 'color=c=0x3344aa:size=320x240:rate=15:duration=1.35',
    '-f', 'lavfi', '-i', 'sine=frequency=783.99:duration=1.35,volume=6.0',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '128k', '-ac', '2', '-ar', '48000', '-shortest', files.mp4,
  ]);
  return files;
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  try {
    const files = generateFixtures({ force: process.argv.includes('--force') });
    console.log('Fixtures ready:');
    for (const [key, file] of Object.entries(files)) console.log(`  ${key}: ${file}`);
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
