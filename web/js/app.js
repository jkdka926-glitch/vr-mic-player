import { AudioEngine } from './audio-engine.js';
import { getAllTracks, putTrack, removeTrack as removeTrackFromDb } from './db.js';
import {
  buildPcmPacket,
  fileKind,
  formatBytes,
  formatTime,
  isValidCode,
  normalizeCode,
} from './protocol.js';

const $ = (id) => document.getElementById(id);

const MAX_FILE_BYTES = 300 * 1024 * 1024;
const WS_CLOSE_INVALID = 4003;
const WS_CLOSE_REPLACED = 4001;
const WS_CLOSE_BY_HEADSET = 4002;

const STORAGE = {
  settings: 'vrmic.settings.v1',
  playlist: 'vrmic.playlist.v1',
  pads: 'vrmic.pads.v1',
};

const BUILTIN_SOUNDS = [
  { file: 'airhorn.wav', label: 'Air Horn', emoji: '📣' },
  { file: 'rimshot.wav', label: 'Rimshot', emoji: '🥁' },
  { file: 'drumroll.wav', label: 'Drum Roll', emoji: '🌀' },
  { file: 'boing.wav', label: 'Boing', emoji: '🚀' },
  { file: 'ding.wav', label: 'Ding', emoji: '🔔' },
  { file: 'applause.wav', label: 'Applause', emoji: '👏' },
  { file: 'sad-trombone.wav', label: 'Sad Trombone', emoji: '😢' },
  { file: 'victory.wav', label: 'Victory', emoji: '🏆' },
];

function defaultPads() {
  return BUILTIN_SOUNDS.map((sound, index) => ({
    id: `builtin-${sound.file.replace('.wav', '')}`,
    label: sound.label,
    emoji: sound.emoji,
    color: index,
    source: { builtin: sound.file },
  }));
}

function makeId(prefix = 'id') {
  if (globalThis.crypto?.randomUUID) return `${prefix}-${crypto.randomUUID()}`;
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`;
}

function el(tag, options = {}, children = []) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(options)) {
    if (value === undefined || value === null) continue;
    if (key === 'className') node.className = value;
    else if (key === 'text') node.textContent = value;
    else if (key === 'dataset') Object.assign(node.dataset, value);
    else if (key === 'attrs') {
      for (const [attr, attrValue] of Object.entries(value)) node.setAttribute(attr, attrValue);
    } else node[key] = value;
  }
  for (const child of [].concat(children)) {
    if (child === null || child === undefined || child === false) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return node;
}

// ---------- DOM ----------
const dom = {
  connPill: $('connPill'),
  connText: $('connText'),
  pairBtn: $('pairBtn'),
  playerCard: $('playerCard'),
  trackTitle: $('trackTitle'),
  trackMeta: $('trackMeta'),
  seek: $('seek'),
  timeCur: $('timeCur'),
  timeDur: $('timeDur'),
  prevBtn: $('prevBtn'),
  stopBtn: $('stopBtn'),
  playBtn: $('playBtn'),
  pauseBtn: $('pauseBtn'),
  nextBtn: $('nextBtn'),
  loopBtn: $('loopBtn'),
  muteBtn: $('muteBtn'),
  volume: $('volume'),
  volumeValue: $('volumeValue'),
  monitorToggle: $('monitorToggle'),
  sinkSelect: $('sinkSelect'),
  sinkHint: $('sinkHint'),
  streamPill: $('streamPill'),
  streamStats: $('streamStats'),
  disconnectBtn: $('disconnectBtn'),
  soundGrid: $('soundGrid'),
  padHint: $('padHint'),
  editPadsBtn: $('editPadsBtn'),
  addPadBtn: $('addPadBtn'),
  resetPadsBtn: $('resetPadsBtn'),
  trackCount: $('trackCount'),
  dropzone: $('dropzone'),
  fileInput: $('fileInput'),
  trackList: $('trackList'),
  emptyLibrary: $('emptyLibrary'),
  playlistCount: $('playlistCount'),
  clearPlaylistBtn: $('clearPlaylistBtn'),
  playlistList: $('playlistList'),
  emptyPlaylist: $('emptyPlaylist'),
  routingInfoBtn: $('routingInfoBtn'),
  pairModal: $('pairModal'),
  pairForm: $('pairForm'),
  codeInput: $('codeInput'),
  pairError: $('pairError'),
  pairCancel: $('pairCancel'),
  pairDisconnect: $('pairDisconnect'),
  routingModal: $('routingModal'),
  routingCloseBtn: $('routingCloseBtn'),
  padDialog: $('padDialog'),
  padForm: $('padForm'),
  padEmoji: $('padEmoji'),
  padLabel: $('padLabel'),
  padSource: $('padSource'),
  padError: $('padError'),
  padCancelBtn: $('padCancelBtn'),
  padDeleteBtn: $('padDeleteBtn'),
  padSaveBtn: $('padSaveBtn'),
  toasts: $('toasts'),
};

// ---------- State ----------
const state = {
  code: '',
  ws: null,
  connection: 'idle',
  manualClose: false,
  reconnectAttempts: 0,
  reconnectTimer: null,
  pingTimer: null,
  rttMs: null,
  vrName: 'VR headset',

  tracks: [],
  playlist: [],
  pads: [],
  editingPads: false,
  editingPadId: null,

  currentTrackId: null,
  currentElement: null,
  playlistContext: false,
  playing: false,
  loopTrack: false,
  duration: 0,

  volume: 0.8,
  muted: false,
  monitor: false,
  sinkId: '',

  seq: 0,
  framesSent: 0,
  framesDropped: 0,
};

// ---------- Small UI helpers ----------
function toast(message, type = 'info', duration = 3200) {
  if (!message) return;
  const node = el('div', { className: `toast${type === 'error' ? ' toast--error' : type === 'good' ? ' toast--good' : ''}`, text: message });
  dom.toasts.append(node);
  const remove = () => {
    node.classList.add('is-leaving');
    setTimeout(() => node.remove(), 220);
  };
  setTimeout(remove, duration);
}

function browserLabel() {
  const ua = navigator.userAgent;
  const browser = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  const os = /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS' : /Windows/.test(ua) ? 'Windows' : /Mac OS X/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : '';
  return os ? `${browser} on ${os}` : browser;
}

function readJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function writeJson(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* Private mode or full storage: keep working for this session. */
  }
}

function formatType(track) {
  const match = /\.([a-z0-9]+)$/i.exec(track.name || '');
  const ext = match ? match[1].toUpperCase() : '';
  if (ext) return track.kind === 'video' ? `${ext} · video audio` : ext;
  return track.kind === 'video' ? 'Video audio' : 'Audio';
}

// ---------- Settings ----------
function loadSettings() {
  const saved = readJson(STORAGE.settings, {});
  if (Number.isFinite(Number(saved.volume))) state.volume = Math.max(0, Math.min(1, Number(saved.volume)));
  state.muted = Boolean(saved.muted);
  state.loopTrack = Boolean(saved.loopTrack);
  state.monitor = Boolean(saved.monitor);
  state.sinkId = typeof saved.sinkId === 'string' ? saved.sinkId : '';
}

function saveSettings() {
  writeJson(STORAGE.settings, {
    volume: state.volume,
    muted: state.muted,
    loopTrack: state.loopTrack,
    monitor: state.monitor,
    sinkId: state.sinkId,
  });
}

// ---------- Audio engine ----------
const engine = new AudioEngine({ onPacket: handlePcmPacket });

function handlePcmPacket(pcm) {
  state.seq = (state.seq + 1) >>> 0;
  const ws = state.ws;
  if (!ws || ws.readyState !== WebSocket.OPEN || state.connection !== 'connected') {
    state.framesDropped += 1;
    return;
  }
  // Never queue stale audio: dropping a frame is better than growing delay.
  if (ws.bufferedAmount > 96 * 1024) {
    state.framesDropped += 1;
    return;
  }
  ws.send(buildPcmPacket(state.seq, pcm));
  state.framesSent += 1;
}

function monitorGainValue() {
  return state.monitor && !state.muted ? state.volume : 0;
}

function syncMonitor() {
  if (engine.initialized) engine.setMonitorGain(monitorGainValue());
}

async function ensureEngine() {
  try {
    await engine.ensureRunning();
    syncMonitor();
    await refreshSinkOptions();
    updateMonitorUi();
    return true;
  } catch (error) {
    toast(error.message || 'Audio could not start.', 'error', 5000);
    return false;
  }
}

async function applySink() {
  if (!engine.initialized || !engine.canChooseOutput) return;
  try {
    await engine.setOutputDevice(state.sinkId);
  } catch (error) {
    toast(error.message || 'Could not switch the monitor output.', 'error');
  }
}

async function refreshSinkOptions() {
  if (!engine.initialized || !engine.canChooseOutput) {
    updateMonitorUi();
    return;
  }
  let devices = [];
  try {
    devices = await engine.listOutputDevices();
  } catch {
    devices = [];
  }
  const current = state.sinkId;
  dom.sinkSelect.replaceChildren(el('option', { value: '', text: 'System default output' }));
  for (const device of devices) {
    dom.sinkSelect.append(el('option', { value: device.deviceId, text: device.label }));
  }
  const known = devices.some((device) => device.deviceId === current);
  if (!known && current) {
    state.sinkId = '';
    saveSettings();
  }
  dom.sinkSelect.value = state.sinkId;
  dom.sinkSelect.disabled = !engine.canChooseOutput;
  updateMonitorUi();
}

function updateMonitorUi() {
  dom.monitorToggle.checked = state.monitor;
  if (dom.sinkSelect) {
    dom.sinkSelect.disabled = !engine.initialized || !engine.canChooseOutput;
    if (!state.sinkId) dom.sinkSelect.value = '';
  }
  if (!engine.initialized) {
    dom.sinkHint.textContent = 'Turn it on to hear the mix here. On a computer, Chrome or Edge can send the monitor to a virtual audio cable.';
  } else if (!engine.canChooseOutput) {
    dom.sinkHint.textContent = 'Output selection needs Chrome or Edge in a secure page (localhost or HTTPS). This page uses the system output.';
  } else if (state.monitor) {
    dom.sinkHint.textContent = 'For PCVR, pick a virtual cable input here, then pick that cable\'s output as the microphone in your game.';
  } else {
    dom.sinkHint.textContent = 'Local playback is off. Turn it on to hear what you send.';
  }
}

// ---------- Connection ----------
function setConnection(status, detail = '') {
  state.connection = status;
  dom.connPill.className = `conn-pill is-${status}`;
  let text = detail;
  if (status === 'idle' || status === 'disconnected') text = 'Not connected';
  else if (status === 'connecting') text = 'Connecting…';
  else if (status === 'reconnecting') text = 'Reconnecting…';
  else if (status === 'connected') text = `Connected to ${state.vrName}`;
  else if (status === 'error') text = detail || 'Connection error';
  dom.connText.textContent = text;
  const active = status === 'connected' || status === 'connecting' || status === 'reconnecting';
  dom.pairBtn.textContent = status === 'connected' ? 'Pairing' : 'Pair';
  dom.pairBtn.disabled = status === 'connecting' || status === 'reconnecting';
  dom.disconnectBtn.hidden = !active;
  dom.pairDisconnect.hidden = status !== 'connected';
  updateStreamUi();
}

function sendJson(message) {
  const ws = state.ws;
  if (!ws || ws.readyState !== WebSocket.OPEN) return false;
  try {
    ws.send(JSON.stringify(message));
    return true;
  } catch {
    return false;
  }
}

function closeSocketSilently() {
  const ws = state.ws;
  state.ws = null;
  if (!ws) return;
  ws.onopen = null;
  ws.onmessage = null;
  ws.onclose = null;
  ws.onerror = null;
  try {
    ws.close(1000, 'reconnect');
  } catch {
    /* ignore */
  }
}

function openSocket() {
  clearTimeout(state.reconnectTimer);
  state.reconnectTimer = null;
  if (!state.code) return;
  closeSocketSilently();
  stopPing();

  let ws;
  try {
    const scheme = location.protocol === 'https:' ? 'wss:' : 'ws:';
    ws = new WebSocket(`${scheme}//${location.host}/ws?role=controller&code=${encodeURIComponent(state.code)}`);
  } catch {
    setConnection('error', 'Cannot open the connection');
    return;
  }
  state.ws = ws;
  setConnection(state.reconnectAttempts > 0 ? 'reconnecting' : 'connecting');

  ws.onopen = () => {
    if (state.ws !== ws) return;
    ws.send(JSON.stringify({ type: 'hello', name: browserLabel() }));
  };

  ws.onmessage = (event) => {
    if (state.ws !== ws) return;
    if (typeof event.data !== 'string') return;
    let message;
    try {
      message = JSON.parse(event.data);
    } catch {
      return;
    }
    handleServerMessage(message);
  };

  ws.onerror = () => {
    /* onclose reports the failure and triggers reconnect. */
  };

  ws.onclose = (event) => {
    if (state.ws !== ws) return;
    state.ws = null;
    stopPing();
    onSocketClosed(event);
  };
}

function handleServerMessage(message) {
  if (!message || typeof message.type !== 'string') return;

  if (message.type === 'welcome') {
    const wasReconnect = state.reconnectAttempts > 0 || state.everConnected;
    state.everConnected = true;
    state.reconnectAttempts = 0;
    state.vrName = message.session?.vr?.name || 'VR headset';
    setConnection('connected');
    startPing();
    // Re-send the full control state after every (re)connect.
    applyVolumeAndSend(false);
    sendJson({ type: 'command', action: 'mute', value: state.muted });
    sendStatus();
    if (wasReconnect) toast(`Reconnected to ${state.vrName}.`, 'good');
    else toast(`Connected to ${state.vrName}.`, 'good');
    return;
  }

  if (message.type === 'pong') {
    const rtt = performance.now() - Number(message.t);
    if (Number.isFinite(rtt) && rtt >= 0 && rtt < 60000) state.rttMs = rtt;
    return;
  }

  if (message.type === 'error') {
    return;
  }

  if (message.type === 'command') {
    if (message.action === 'pause') pauseMain();
    else if (message.action === 'stop') stopMain();
    else if (message.action === 'toggle') {
      if (state.playing) pauseMain();
      else onPlayClick();
    }
  }
}

function onSocketClosed(event) {
  stopPing();
  if (state.manualClose) {
    if (state.connection !== 'error') setConnection('disconnected');
    return;
  }
  if (event.code === WS_CLOSE_INVALID) {
    state.manualClose = true;
    setConnection('error', 'Wrong pairing code');
    showPairModal('That code is not valid. Check the 6-character code in the headset app and try again.');
    return;
  }
  if (event.code === WS_CLOSE_REPLACED) {
    state.manualClose = true;
    setConnection('error', 'Replaced by another controller');
    toast('Another tab or device connected with this code. This tab stopped streaming.', 'error', 5000);
    showPairModal('Another controller took this pairing. Connect again to take it back.');
    return;
  }
  if (event.code === WS_CLOSE_BY_HEADSET) {
    state.manualClose = true;
    setConnection('disconnected');
    toast('The headset closed this connection. Press Pair to connect again.', 'info', 4500);
    return;
  }
  scheduleReconnect();
}

function scheduleReconnect() {
  if (state.manualClose || !state.code) {
    setConnection('disconnected');
    return;
  }
  const attempt = state.reconnectAttempts;
  state.reconnectAttempts += 1;
  const delay = Math.min(6000, 500 * 2 ** Math.min(attempt, 4));
  setConnection('reconnecting');
  if (attempt === 0) toast('Connection lost. Reconnecting…', 'info');
  clearTimeout(state.reconnectTimer);
  state.reconnectTimer = setTimeout(() => {
    if (!state.manualClose && state.code) openSocket();
  }, delay);
}

function connect(rawCode) {
  const code = normalizeCode(rawCode);
  if (!isValidCode(code)) {
    dom.pairError.textContent = 'Enter all 6 letters and digits shown in the headset app.';
    dom.codeInput.focus();
    return;
  }
  clearTimeout(state.reconnectTimer);
  state.reconnectTimer = null;
  state.code = code;
  state.manualClose = false;
  state.reconnectAttempts = 0;
  state.everConnected = false;
  state.framesSent = 0;
  state.framesDropped = 0;
  state.rttMs = null;
  dom.pairError.textContent = '';
  dom.codeInput.value = code;
  try {
    const url = new URL(location.href);
    url.searchParams.set('code', code);
    history.replaceState(null, '', url);
  } catch {
    /* ignore */
  }
  hidePairModal();
  openSocket();
}

function disconnect({ silent = false } = {}) {
  state.manualClose = true;
  state.everConnected = false;
  clearTimeout(state.reconnectTimer);
  state.reconnectTimer = null;
  stopPing();
  closeSocketSilently();
  setConnection('disconnected');
  if (!silent) toast('Disconnected from the headset.', 'info');
}

function startPing() {
  stopPing();
  state.pingTimer = setInterval(() => {
    sendJson({ type: 'ping', t: performance.now() });
  }, 2000);
}

function stopPing() {
  if (state.pingTimer) clearInterval(state.pingTimer);
  state.pingTimer = null;
}

function showPairModal(errorText = '') {
  dom.pairError.textContent = errorText;
  dom.pairModal.hidden = false;
  dom.pairDisconnect.hidden = state.connection !== 'connected';
  if (!dom.codeInput.value && state.code) dom.codeInput.value = state.code;
  setTimeout(() => {
    dom.codeInput.focus();
    dom.codeInput.select();
  }, 30);
}

function hidePairModal() {
  dom.pairModal.hidden = true;
}

function updateStreamUi() {
  const connected = state.connection === 'connected';
  const live = connected && engine.initialized;
  dom.streamPill.textContent = live ? 'Streaming · 48 kHz stereo' : connected ? 'Connected · waiting for audio' : 'Stream idle';
  dom.streamPill.classList.toggle('is-live', live);
  const rtt = Number.isFinite(state.rttMs) ? ` · ${Math.round(state.rttMs)} ms ping` : '';
  dom.streamStats.textContent = `${state.framesSent.toLocaleString()} frames · ${state.framesDropped} dropped${rtt}`;
}

// ---------- Metadata sent to the headset ----------
function sendStatus() {
  const hasTrack = Boolean(state.currentElement);
  const transport = state.playing ? 'playing' : hasTrack ? 'paused' : 'stopped';
  const track = state.tracks.find((item) => item.id === state.currentTrackId);
  sendJson({ type: 'status', transport, track: track ? track.name : null, loop: state.loopTrack });
}

// ---------- Main player ----------
function currentTrack() {
  return state.tracks.find((track) => track.id === state.currentTrackId) || null;
}

function disposeCurrentElement() {
  const element = state.currentElement;
  if (!element) return;
  element.onended = null;
  element.ontimeupdate = null;
  element.onloadedmetadata = null;
  element.ondurationchange = null;
  element.onerror = null;
  try {
    element.pause();
  } catch {
    /* ignore */
  }
  engine.detachElement(element);
  if (element.tagName === 'VIDEO') {
    element.removeAttribute('src');
    try { element.load(); } catch { /* ignore */ }
    element.remove();
  }
  state.currentElement = null;
}

function createCurrentElement(track) {
  disposeCurrentElement();
  state.currentTrackId = track.id;
  state.duration = 0;
  state.playlistContext = state.playlist.includes(track.id);

  let element;
  if (track.kind === 'video') {
    element = document.createElement('video');
    element.playsInline = true;
    element.setAttribute('playsinline', '');
    element.setAttribute('aria-hidden', 'true');
    element.tabIndex = -1;
    // Keep it in the document (some browsers pause detached video) but invisible.
    Object.assign(element.style, {
      position: 'fixed',
      left: '-2px',
      bottom: '-2px',
      width: '1px',
      height: '1px',
      opacity: '0',
      pointerEvents: 'none',
    });
    document.body.append(element);
  } else {
    element = new Audio();
  }
  element.preload = 'auto';
  element.loop = false;
  element.volume = 1;
  element.muted = false;

  element.onloadedmetadata = () => {
    if (state.currentElement !== element) return;
    state.duration = Number.isFinite(element.duration) ? element.duration : 0;
    updateNowPlaying();
    updateSeekUi();
  };
  element.ondurationchange = () => {
    if (state.currentElement !== element) return;
    state.duration = Number.isFinite(element.duration) ? element.duration : 0;
    updateSeekUi();
  };
  element.ontimeupdate = () => {
    if (state.currentElement === element) updateSeekUi();
  };
  element.onended = handleTrackEnded;
  element.onerror = () => {
    if (state.currentElement !== element) return;
    state.playing = false;
    toast(`Cannot play "${track.name}" in this browser. Try MP3, WAV, OGG or M4A in Chrome or Edge.`, 'error', 5200);
    updateTransportUi();
    sendStatus();
  };

  element.addEventListener('loadedmetadata', element.onloadedmetadata);
  element.addEventListener('durationchange', element.ondurationchange);
  element.addEventListener('timeupdate', element.ontimeupdate);
  element.addEventListener('ended', element.onended);
  element.addEventListener('error', element.onerror);

  element.src = track.url;
  state.currentElement = element;
  engine.attachElement(element);
  syncMonitor();
  updateNowPlaying();
  updateTransportUi();
}

async function playTrack(trackId, { fromPlaylist = null } = {}) {
  const track = state.tracks.find((item) => item.id === trackId);
  if (!track) {
    toast('That file is no longer in your library.', 'error');
    return false;
  }
  if (!(await ensureEngine())) return false;

  try {
    const isNew = state.currentTrackId !== trackId || !state.currentElement;
    if (isNew) {
      createCurrentElement(track);
      if (fromPlaylist === true) state.playlistContext = true;
      else if (fromPlaylist === false) state.playlistContext = false;
    } else if (fromPlaylist === true) {
      state.playlistContext = true;
    }

    const element = state.currentElement;
    if (element.ended || (element.currentTime >= state.duration - 0.02 && state.duration > 0)) element.currentTime = 0;
    element.loop = false;
    await element.play();
    state.playing = true;
    updateTransportUi();
    sendStatus();
    return true;
  } catch (error) {
    state.playing = false;
    const message = error?.name === 'NotAllowedError'
      ? 'The browser blocked playback. Tap Play again to allow sound.'
      : `Cannot play "${track.name}". This browser may not support its audio format.`;
    toast(message, 'error', 5000);
    updateTransportUi();
    sendStatus();
    return false;
  }
}

async function playMain() {
  const element = state.currentElement;
  if (!element) return;
  if (!(await ensureEngine())) return;
  try {
    if (element.ended) element.currentTime = 0;
    await element.play();
    state.playing = true;
    updateTransportUi();
    sendStatus();
  } catch {
    toast('The browser blocked playback. Tap Play again.', 'error');
  }
}

function pauseMain() {
  const element = state.currentElement;
  if (!element) return;
  element.pause();
  state.playing = false;
  updateTransportUi();
  sendStatus();
}

function stopMain() {
  const element = state.currentElement;
  if (!element) return;
  element.pause();
  try { element.currentTime = 0; } catch { /* ignore */ }
  state.playing = false;
  state.playlistContext = false;
  updateTransportUi();
  updateSeekUi();
  sendStatus();
}

async function onPlayClick() {
  if (state.currentElement) {
    if (!state.playing) await playMain();
    return;
  }
  const firstId = state.playlist.find((id) => state.tracks.some((track) => track.id === id)) || state.tracks[0]?.id;
  if (!firstId) {
    toast('Upload a file or pick a track from your library first.', 'info');
    return;
  }
  await playTrack(firstId, { fromPlaylist: state.playlist.includes(firstId) });
}

async function stepPlaylist(delta) {
  const list = state.playlist.filter((id) => state.tracks.some((track) => track.id === id));
  if (list.length === 0) {
    toast('Add files to your playlist first. Use "+ Playlist" in your library.', 'info');
    return;
  }
  const index = list.indexOf(state.currentTrackId);
  let next;
  if (index < 0) next = delta > 0 ? 0 : list.length - 1;
  else next = list[(index + delta + list.length) % list.length];
  if (next === state.currentTrackId) {
    const element = state.currentElement;
    if (element) {
      try { element.currentTime = 0; } catch { /* ignore */ }
      await playMain();
    }
    return;
  }
  await playTrack(next, { fromPlaylist: true });
}

function handleTrackEnded() {
  const element = state.currentElement;
  if (!element) return;
  if (state.loopTrack) {
    try { element.currentTime = 0; } catch { /* ignore */ }
    element.play().catch(() => {
      state.playing = false;
      updateTransportUi();
    });
    return;
  }
  if (state.playlistContext) {
    const list = state.playlist.filter((id) => state.tracks.some((track) => track.id === id));
    if (list.length > 0) {
      const index = list.indexOf(state.currentTrackId);
      const next = list[(index + 1) % list.length];
      if (next === state.currentTrackId) {
        try { element.currentTime = 0; } catch { /* ignore */ }
        element.play().catch(() => {});
      } else {
        playTrack(next, { fromPlaylist: true });
      }
      return;
    }
  }
  state.playing = false;
  updateTransportUi();
  sendStatus();
}

function toggleLoop() {
  state.loopTrack = !state.loopTrack;
  saveSettings();
  updateTransportUi();
  sendStatus();
  toast(state.loopTrack ? 'Loop is on for the current track.' : 'Loop is off.', 'info', 1800);
}

function updateNowPlaying() {
  const track = currentTrack();
  if (track) {
    dom.trackTitle.textContent = track.name;
    const durationText = state.duration > 0 ? ` · ${formatTime(state.duration)}` : '';
    dom.trackMeta.textContent = `${formatType(track)} · ${formatBytes(track.size)}${durationText}`;
  } else {
    dom.trackTitle.textContent = 'Nothing playing';
    dom.trackMeta.textContent = 'Choose a file from your library, or tap a soundboard pad.';
  }
  for (const item of dom.trackList.querySelectorAll('.track-item')) {
    item.classList.toggle('is-current', item.dataset.id === state.currentTrackId);
  }
  for (const item of dom.playlistList.querySelectorAll('.playlist-item')) {
    item.classList.toggle('is-current', item.dataset.id === state.currentTrackId);
  }
}

function updateTransportUi() {
  const hasTrack = Boolean(state.currentElement);
  dom.playerCard.classList.toggle('is-playing', state.playing);
  dom.playBtn.classList.toggle('is-active', state.playing);
  dom.pauseBtn.classList.toggle('is-active', hasTrack && !state.playing && dom.timeCur.textContent !== '0:00');
  dom.loopBtn.setAttribute('aria-pressed', String(state.loopTrack));
  dom.loopBtn.title = state.loopTrack ? 'Loop is on' : 'Loop current audio';
  dom.seek.disabled = !hasTrack;
  dom.playBtn.setAttribute('aria-pressed', String(state.playing));
  dom.pauseBtn.setAttribute('aria-pressed', String(hasTrack && !state.playing));
}

function updateSeekUi() {
  const element = state.currentElement;
  const duration = Number.isFinite(element?.duration) && element.duration > 0 ? element.duration : state.duration;
  const current = element ? Math.max(0, element.currentTime || 0) : 0;
  state.duration = duration || 0;
  dom.timeCur.textContent = formatTime(current);
  dom.timeDur.textContent = duration > 0 ? formatTime(duration) : '0:00';
  const ratio = duration > 0 ? Math.min(1, current / duration) : 0;
  dom.seek.value = String(Math.round(ratio * 1000));
  dom.seek.style.setProperty('--fill', `${(ratio * 100).toFixed(1)}%`);
  if (element && state.playing) updateTransportUi();
}

function seekToSlider() {
  const element = state.currentElement;
  const duration = element && Number.isFinite(element.duration) ? element.duration : 0;
  if (!element || duration <= 0) return;
  const target = (Number(dom.seek.value) / 1000) * duration;
  try { element.currentTime = target; } catch { /* ignore */ }
  updateSeekUi();
}

// ---------- Volume / mute ----------
function applyVolumeAndSend(send = true) {
  dom.volume.value = String(Math.round(state.volume * 100));
  dom.volumeValue.textContent = `${Math.round(state.volume * 100)}%`;
  dom.volume.style.setProperty('--fill', `${Math.round(state.volume * 100)}%`);
  dom.muteBtn.setAttribute('aria-pressed', String(state.muted));
  dom.muteBtn.setAttribute('aria-label', state.muted ? 'Unmute headset and monitor' : 'Mute headset and monitor');
  dom.muteBtn.title = state.muted ? 'Unmute' : 'Mute';
  syncMonitor();
  if (send) {
    sendJson({ type: 'command', action: 'volume', value: state.volume });
    sendJson({ type: 'command', action: 'mute', value: state.muted });
  }
}

// ---------- Soundboard ----------
function resolvePadSource(pad) {
  const source = pad?.source;
  if (!source) return null;
  if (typeof source.builtin === 'string') {
    const sound = BUILTIN_SOUNDS.find((item) => item.file === source.builtin);
    return sound ? { url: `sounds/${sound.file}` } : null;
  }
  if (typeof source.trackId === 'string') {
    const track = state.tracks.find((item) => item.id === source.trackId);
    return track && track.kind === 'audio' ? { url: track.url } : null;
  }
  return null;
}

function renderPads() {
  const nodes = state.pads.map((pad) => {
    const missing = !resolvePadSource(pad);
    const button = el('button', {
      type: 'button',
      className: `pad pad--c${Math.abs(Number(pad.color) || 0) % 8}${missing ? ' is-missing' : ''}`,
      dataset: { padId: pad.id },
      attrs: { 'aria-label': `${state.editingPads ? 'Edit' : 'Play'} pad: ${pad.label}`, title: missing ? 'No sound assigned. Use Edit pads to fix it.' : pad.label },
    });
    button.append(
      el('span', { className: 'pad-emoji', text: pad.emoji || '✨', attrs: { 'aria-hidden': 'true' } }),
      el('span', { className: 'pad-label', text: pad.label }),
    );
    return button;
  });
  dom.soundGrid.replaceChildren(...nodes);
  dom.soundGrid.classList.toggle('is-editing', state.editingPads);
  dom.editPadsBtn.setAttribute('aria-pressed', String(state.editingPads));
  dom.editPadsBtn.textContent = state.editingPads ? 'Done' : 'Edit pads';
  dom.addPadBtn.hidden = !state.editingPads;
  dom.resetPadsBtn.hidden = !state.editingPads;
  dom.padHint.innerHTML = state.editingPads
    ? 'Tap a pad to change its label, icon or sound. Use <strong>+ Add pad</strong> for a new one, then tap <strong>Done</strong>.'
    : 'Tap a pad to play it for everyone. Use <strong>Edit pads</strong> to rename pads or assign your own uploads.';
}

function flashPad(padId) {
  const button = dom.soundGrid.querySelector(`[data-pad-id="${CSS.escape(padId)}"]`);
  if (!button) return;
  button.classList.add('is-playing');
  setTimeout(() => button.classList.remove('is-playing'), 330);
}

async function playPad(padId) {
  const pad = state.pads.find((item) => item.id === padId);
  if (!pad) return;
  if (state.editingPads) {
    openPadDialog(padId);
    return;
  }
  const source = resolvePadSource(pad);
  if (!source) {
    toast(`"${pad.label}" has no sound. Edit the pad to pick a new sound.`, 'error');
    return;
  }
  if (!(await ensureEngine())) return;

  const audio = new Audio();
  audio.preload = 'auto';
  audio.src = source.url;
  audio.volume = 1;
  engine.attachElement(audio);
  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    engine.detachElement(audio);
  };
  audio.addEventListener('ended', cleanup, { once: true });
  audio.addEventListener('error', () => {
    cleanup();
    toast(`Could not play "${pad.label}". Check that its file is still in your library.`, 'error');
  }, { once: true });
  try {
    await audio.play();
    flashPad(padId);
  } catch (error) {
    cleanup();
    const message = error?.name === 'NotAllowedError'
      ? 'The browser blocked sound. Tap the pad again to allow audio.'
      : `Could not play "${pad.label}".`;
    toast(message, 'error');
  }
}

function populatePadSources(selected = '') {
  dom.padSource.replaceChildren();
  const builtinGroup = el('optgroup', { label: 'Built-in sounds' });
  for (const sound of BUILTIN_SOUNDS) {
    builtinGroup.append(el('option', { value: `builtin:${sound.file}`, text: `${sound.label}` }));
  }
  dom.padSource.append(builtinGroup);

  const uploads = state.tracks.filter((track) => track.kind === 'audio');
  if (uploads.length) {
    const uploadGroup = el('optgroup', { label: 'Your uploads' });
    for (const track of uploads) uploadGroup.append(el('option', { value: `track:${track.id}`, text: track.name }));
    dom.padSource.append(uploadGroup);
  }

  let found = [...dom.padSource.options].some((option) => option.value === selected);
  if (!found && selected) {
    const missing = el('option', { value: '', text: 'Missing sound — choose another', disabled: true, selected: true });
    dom.padSource.prepend(missing);
    found = true;
  }
  if (!found) dom.padSource.value = `builtin:${BUILTIN_SOUNDS[0].file}`;
  else dom.padSource.value = selected;
}

function openPadDialog(padId) {
  let pad;
  if (padId === 'new') {
    pad = {
      id: null,
      label: 'New pad',
      emoji: '✨',
      color: state.pads.length % 8,
      source: { builtin: BUILTIN_SOUNDS[0].file },
    };
  } else {
    pad = state.pads.find((item) => item.id === padId);
    if (!pad) return;
  }
  state.editingPadId = padId;
  dom.padLabel.value = pad.label;
  dom.padEmoji.value = pad.emoji || '✨';
  dom.padError.textContent = '';
  dom.padDeleteBtn.hidden = padId === 'new';
  dom.padDialog.querySelector('h2').textContent = padId === 'new' ? 'New pad' : 'Edit pad';
  let selected = '';
  if (pad.source?.builtin) selected = `builtin:${pad.source.builtin}`;
  else if (pad.source?.trackId) selected = `track:${pad.source.trackId}`;
  populatePadSources(selected);
  if (!dom.padDialog.open) dom.padDialog.showModal();
  setTimeout(() => dom.padLabel.focus(), 30);
}

function savePadFromDialog() {
  const label = dom.padLabel.value.trim();
  if (!label) {
    dom.padError.textContent = 'Give the pad a short label.';
    dom.padLabel.focus();
    return;
  }
  const emoji = dom.padEmoji.value.trim() || '✨';
  const value = dom.padSource.value;
  let source = null;
  if (value.startsWith('builtin:')) source = { builtin: value.slice('builtin:'.length) };
  else if (value.startsWith('track:')) source = { trackId: value.slice('track:'.length) };
  if (!source) {
    dom.padError.textContent = 'Choose a built-in sound or one of your uploads.';
    return;
  }

  if (state.editingPadId === 'new') {
    state.pads.push({ id: makeId('pad'), label, emoji, color: state.pads.length % 8, source });
  } else {
    const pad = state.pads.find((item) => item.id === state.editingPadId);
    if (pad) {
      pad.label = label;
      pad.emoji = emoji;
      pad.source = source;
    }
  }
  writeJson(STORAGE.pads, state.pads);
  dom.padDialog.close();
  renderPads();
  toast('Pad saved.', 'good', 1800);
}

function deletePadFromDialog() {
  if (state.editingPadId && state.editingPadId !== 'new') {
    state.pads = state.pads.filter((pad) => pad.id !== state.editingPadId);
    writeJson(STORAGE.pads, state.pads);
    renderPads();
    toast('Pad removed.', 'info', 1800);
  }
  dom.padDialog.close();
}

function toggleEditPads() {
  state.editingPads = !state.editingPads;
  renderPads();
}

function resetPads() {
  state.pads = defaultPads();
  writeJson(STORAGE.pads, state.pads);
  renderPads();
  toast('Soundboard reset to the default pads.', 'good', 2200);
}

function loadPads() {
  const saved = readJson(STORAGE.pads, null);
  if (!Array.isArray(saved)) return defaultPads();
  const clean = [];
  for (const raw of saved) {
    if (!raw || typeof raw !== 'object' || typeof raw.label !== 'string') continue;
    const source = raw.source && typeof raw.source === 'object'
      ? raw.source.builtin ? { builtin: String(raw.source.builtin) } : raw.source.trackId ? { trackId: String(raw.source.trackId) } : null
      : null;
    clean.push({
      id: typeof raw.id === 'string' ? raw.id : makeId('pad'),
      label: raw.label.slice(0, 40) || 'Pad',
      emoji: typeof raw.emoji === 'string' && raw.emoji ? raw.emoji.slice(0, 8) : '✨',
      color: Number.isFinite(Number(raw.color)) ? Math.abs(Number(raw.color)) % 8 : clean.length % 8,
      source,
    });
  }
  return clean;
}

// ---------- Library ----------
function renderLibrary() {
  const nodes = state.tracks.map((track) => {
    const current = track.id === state.currentTrackId;
    const li = el('li', { className: `track-item${current ? ' is-current' : ''}`, dataset: { id: track.id } });
    li.append(
      el('span', {
        className: `track-icon${track.kind === 'video' ? ' track-icon--video' : ''}`,
        text: track.kind === 'video' ? '🎬' : '🎵',
        attrs: { 'aria-hidden': 'true' },
      }),
      el('div', { className: 'track-info' }, [
        el('span', { className: 'track-name', text: track.name, title: track.name }),
        el('span', { className: 'track-sub', text: `${formatType(track)} · ${formatBytes(track.size)}` }),
      ]),
      el('div', { className: 'track-actions' }, [
        el('button', { type: 'button', className: 'chip-btn chip-btn--play', text: 'Play', dataset: { action: 'play', id: track.id }, attrs: { 'aria-label': `Play ${track.name}` } }),
        el('button', { type: 'button', className: 'chip-btn', text: '+ Playlist', dataset: { action: 'queue', id: track.id }, attrs: { 'aria-label': `Add ${track.name} to playlist` } }),
        el('button', { type: 'button', className: 'chip-btn chip-btn--icon', text: '✕', dataset: { action: 'delete', id: track.id }, attrs: { 'aria-label': `Remove ${track.name} from library`, title: 'Remove from library' } }),
      ]),
    );
    return li;
  });
  dom.trackList.replaceChildren(...nodes);
  dom.emptyLibrary.hidden = state.tracks.length > 0;
  dom.trackCount.textContent = `${state.tracks.length} file${state.tracks.length === 1 ? '' : 's'}`;
}

async function addFiles(fileList) {
  const files = Array.from(fileList || []);
  if (files.length === 0) return;
  let added = 0;
  const rejected = [];

  for (const file of files) {
    const kind = fileKind(file.name, file.type);
    if (!kind) {
      rejected.push(`${file.name} (unsupported type)`);
      continue;
    }
    if (file.size > MAX_FILE_BYTES) {
      rejected.push(`${file.name} (larger than 300 MB)`);
      continue;
    }
    const id = makeId('track');
    const record = {
      id,
      name: file.name || `Untitled ${kind}`,
      type: file.type || '',
      size: file.size,
      kind,
      addedAt: Date.now(),
      blob: file,
    };
    try {
      await putTrack(record);
    } catch {
      rejected.push(`${file.name} (could not save it in this browser)`);
      continue;
    }
    state.tracks.push({ ...record, url: URL.createObjectURL(file) });
    added += 1;
  }

  if (added > 0) {
    renderLibrary();
    updateNowPlaying();
    toast(`Added ${added} file${added === 1 ? '' : 's'} to your library.`, 'good');
  }
  if (rejected.length > 0) {
    const preview = rejected.slice(0, 3).join(', ');
    toast(`Skipped ${rejected.length} file${rejected.length === 1 ? '' : 's'}: ${preview}${rejected.length > 3 ? '…' : ''}`, 'error', 6000);
  }
}

async function deleteTrack(id) {
  const track = state.tracks.find((item) => item.id === id);
  if (!track) return;
  if (!window.confirm(`Remove "${track.name}" from your library?`)) return;

  if (state.currentTrackId === id) {
    disposeCurrentElement();
    state.currentTrackId = null;
    state.playing = false;
    state.duration = 0;
    state.playlistContext = false;
    updateNowPlaying();
    updateSeekUi();
    updateTransportUi();
    sendStatus();
  }

  state.playlist = state.playlist.filter((trackId) => trackId !== id);
  writeJson(STORAGE.playlist, state.playlist);

  let padsChanged = false;
  for (const pad of state.pads) {
    if (pad.source?.trackId === id) {
      pad.source = null;
      padsChanged = true;
    }
  }
  if (padsChanged) writeJson(STORAGE.pads, state.pads);

  try { URL.revokeObjectURL(track.url); } catch { /* ignore */ }
  try { await removeTrackFromDb(id); } catch { /* still remove from this session */ }
  state.tracks = state.tracks.filter((item) => item.id !== id);
  if (state.editingPadId === id) dom.padDialog.close();

  renderLibrary();
  renderPlaylist();
  renderPads();
  updateNowPlaying();
  toast(`Removed "${track.name}".`, 'info', 2400);
}

// ---------- Playlist ----------
function renderPlaylist() {
  const valid = state.playlist
    .map((id) => state.tracks.find((track) => track.id === id))
    .filter(Boolean);
  const nodes = valid.map((track, index) => {
    const current = track.id === state.currentTrackId;
    const li = el('li', { className: `playlist-item${current ? ' is-current' : ''}`, dataset: { id: track.id } });
    li.append(
      el('span', { className: 'playlist-index', text: String(index + 1) }),
      el('div', { className: 'track-info' }, [
        el('span', { className: 'track-name', text: track.name, title: track.name }),
        el('span', { className: 'track-sub', text: `${formatType(track)} · ${formatBytes(track.size)}` }),
      ]),
      el('div', { className: 'track-actions' }, [
        el('button', { type: 'button', className: 'chip-btn chip-btn--play', text: 'Play', dataset: { action: 'play', id: track.id }, attrs: { 'aria-label': `Play ${track.name} from playlist` } }),
        el('button', { type: 'button', className: 'chip-btn chip-btn--remove', text: 'Remove', dataset: { action: 'unqueue', id: track.id }, attrs: { 'aria-label': `Remove ${track.name} from playlist` } }),
      ]),
    );
    return li;
  });
  dom.playlistList.replaceChildren(...nodes);
  dom.emptyPlaylist.hidden = valid.length > 0;
  dom.playlistCount.textContent = `${valid.length} item${valid.length === 1 ? '' : 's'}`;
  dom.clearPlaylistBtn.hidden = valid.length === 0;
}

function addToPlaylist(id) {
  const track = state.tracks.find((item) => item.id === id);
  if (!track) return;
  if (state.playlist.includes(id)) {
    toast(`"${track.name}" is already in the playlist.`, 'info', 2200);
    return;
  }
  state.playlist.push(id);
  writeJson(STORAGE.playlist, state.playlist);
  renderPlaylist();
  updateNowPlaying();
  toast(`Added "${track.name}" to the playlist.`, 'good', 2000);
}

function removeFromPlaylist(id) {
  state.playlist = state.playlist.filter((trackId) => trackId !== id);
  writeJson(STORAGE.playlist, state.playlist);
  renderPlaylist();
  updateNowPlaying();
}

function clearPlaylist() {
  state.playlist = [];
  state.playlistContext = false;
  writeJson(STORAGE.playlist, state.playlist);
  renderPlaylist();
  updateNowPlaying();
  toast('Playlist cleared.', 'info', 1800);
}

// ---------- Events ----------
function bindEvents() {
  // Pairing
  dom.pairBtn.addEventListener('click', () => showPairModal(''));
  dom.pairCancel.addEventListener('click', hidePairModal);
  dom.pairDisconnect.addEventListener('click', () => {
    disconnect();
    hidePairModal();
  });
  dom.pairForm.addEventListener('submit', (event) => {
    event.preventDefault();
    connect(dom.codeInput.value);
  });
  dom.codeInput.addEventListener('input', () => {
    const clean = normalizeCode(dom.codeInput.value);
    if (dom.codeInput.value !== clean) dom.codeInput.value = clean;
    dom.pairError.textContent = '';
  });
  dom.pairModal.addEventListener('click', (event) => {
    if (event.target === dom.pairModal) hidePairModal();
  });
  dom.disconnectBtn.addEventListener('click', () => disconnect());

  // Player
  dom.playBtn.addEventListener('click', onPlayClick);
  dom.pauseBtn.addEventListener('click', pauseMain);
  dom.stopBtn.addEventListener('click', stopMain);
  dom.prevBtn.addEventListener('click', () => stepPlaylist(-1));
  dom.nextBtn.addEventListener('click', () => stepPlaylist(1));
  dom.loopBtn.addEventListener('click', toggleLoop);
  dom.seek.addEventListener('input', seekToSlider);

  // Volume and monitor
  dom.volume.addEventListener('input', () => {
    state.volume = Math.max(0, Math.min(1, Number(dom.volume.value) / 100));
    applyVolumeAndSend(true);
    saveSettings();
  });
  dom.muteBtn.addEventListener('click', () => {
    state.muted = !state.muted;
    applyVolumeAndSend(true);
    saveSettings();
    toast(state.muted ? 'Muted.' : 'Unmuted.', 'info', 1500);
  });
  dom.monitorToggle.addEventListener('change', async () => {
    const wanted = dom.monitorToggle.checked;
    if (wanted) {
      const ok = await ensureEngine();
      if (!ok) {
        dom.monitorToggle.checked = false;
        return;
      }
      await refreshSinkOptions();
      await applySink();
    }
    state.monitor = wanted;
    syncMonitor();
    saveSettings();
    updateMonitorUi();
    if (wanted) toast('Local monitor is on.', 'good', 1800);
  });
  dom.sinkSelect.addEventListener('change', async () => {
    state.sinkId = dom.sinkSelect.value;
    const ok = await ensureEngine();
    if (ok) await applySink();
    saveSettings();
    updateMonitorUi();
  });
  if (navigator.mediaDevices?.addEventListener) {
    navigator.mediaDevices.addEventListener('devicechange', () => {
      if (engine.initialized) refreshSinkOptions();
    });
  }

  // Soundboard
  dom.editPadsBtn.addEventListener('click', toggleEditPads);
  dom.addPadBtn.addEventListener('click', () => openPadDialog('new'));
  dom.resetPadsBtn.addEventListener('click', resetPads);
  dom.soundGrid.addEventListener('click', (event) => {
    const button = event.target.closest('[data-pad-id]');
    if (button) playPad(button.dataset.padId);
  });
  dom.padForm.addEventListener('submit', (event) => {
    event.preventDefault();
    savePadFromDialog();
  });
  dom.padCancelBtn.addEventListener('click', () => dom.padDialog.close());
  dom.padDeleteBtn.addEventListener('click', deletePadFromDialog);
  dom.padDialog.addEventListener('close', () => {
    state.editingPadId = null;
  });

  // Library upload
  dom.dropzone.addEventListener('click', () => dom.fileInput.click());
  dom.dropzone.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      dom.fileInput.click();
    }
  });
  dom.fileInput.addEventListener('change', async () => {
    await addFiles(dom.fileInput.files);
    dom.fileInput.value = '';
  });
  const stop = (event) => {
    event.preventDefault();
    event.stopPropagation();
  };
  for (const type of ['dragenter', 'dragover']) {
    dom.dropzone.addEventListener(type, (event) => {
      stop(event);
      dom.dropzone.classList.add('is-drag');
    });
    window.addEventListener(type, stop);
  }
  dom.dropzone.addEventListener('dragleave', (event) => {
    if (event.target === dom.dropzone) dom.dropzone.classList.remove('is-drag');
  });
  dom.dropzone.addEventListener('drop', async (event) => {
    stop(event);
    dom.dropzone.classList.remove('is-drag');
    await addFiles(event.dataTransfer?.files);
  });
  window.addEventListener('drop', stop);

  dom.trackList.addEventListener('click', (event) => {
    const button = event.target.closest('button[data-action]');
    if (!button) return;
    const { action, id } = button.dataset;
    if (action === 'play') playTrack(id, { fromPlaylist: state.playlist.includes(id) });
    else if (action === 'queue') addToPlaylist(id);
    else if (action === 'delete') deleteTrack(id);
  });

  // Playlist
  dom.playlistList.addEventListener('click', (event) => {
    const button = event.target.closest('button[data-action]');
    if (!button) return;
    const { action, id } = button.dataset;
    if (action === 'play') playTrack(id, { fromPlaylist: true });
    else if (action === 'unqueue') removeFromPlaylist(id);
  });
  dom.clearPlaylistBtn.addEventListener('click', clearPlaylist);

  // Routing info
  dom.routingInfoBtn.addEventListener('click', () => {
    dom.routingModal.hidden = false;
    setTimeout(() => dom.routingCloseBtn.focus(), 20);
  });
  const closeRouting = () => {
    dom.routingModal.hidden = true;
    dom.routingInfoBtn.focus();
  };
  dom.routingCloseBtn.addEventListener('click', closeRouting);
  dom.routingModal.addEventListener('click', (event) => {
    if (event.target === dom.routingModal) closeRouting();
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !dom.routingModal.hidden && !dom.padDialog.open) closeRouting();
  });

  // Connection recovery
  window.addEventListener('online', () => {
    if (!state.manualClose && state.code && (!state.ws || state.ws.readyState > WebSocket.OPEN)) {
      state.reconnectAttempts = 0;
      openSocket();
    }
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && !state.manualClose && state.code && (!state.ws || state.ws.readyState > WebSocket.OPEN)) {
      openSocket();
    }
  });
  window.addEventListener('pagehide', () => {
    closeSocketSilently();
    stopPing();
  });
}

// ---------- Init ----------
async function loadLibraryFromDb() {
  try {
    const rows = await getAllTracks();
    for (const row of rows) {
      if (!row || typeof row.id !== 'string' || !row.blob) continue;
      const kind = row.kind === 'video' || row.kind === 'audio' ? row.kind : fileKind(row.name, row.type);
      if (!kind) continue;
      state.tracks.push({
        id: row.id,
        name: String(row.name || 'Untitled'),
        type: String(row.type || ''),
        size: Number(row.size) || row.blob.size || 0,
        kind,
        addedAt: Number(row.addedAt) || Date.now(),
        url: URL.createObjectURL(row.blob),
      });
    }
  } catch (error) {
    console.warn('Could not load saved uploads:', error);
  }
}

async function init() {
  loadSettings();
  bindEvents();
  await loadLibraryFromDb();

  const ids = new Set(state.tracks.map((track) => track.id));
  const savedPlaylist = readJson(STORAGE.playlist, []);
  state.playlist = Array.isArray(savedPlaylist)
    ? [...new Set(savedPlaylist.filter((id) => typeof id === 'string' && ids.has(id)))]
    : [];
  state.pads = loadPads();

  if (new URLSearchParams(location.search).get('code')) {
    dom.codeInput.value = normalizeCode(new URLSearchParams(location.search).get('code'));
  }

  applyVolumeAndSend(false);
  renderLibrary();
  renderPlaylist();
  renderPads();
  updateNowPlaying();
  updateTransportUi();
  updateSeekUi();
  updateMonitorUi();
  setConnection('idle');
  setInterval(updateStreamUi, 500);

  const urlCode = new URLSearchParams(location.search).get('code');
  if (urlCode) {
    connect(urlCode);
  } else {
    setConnection('idle');
    showPairModal('');
  }
}

// Read-only diagnostics for automated tests and bug reports.
window.__vrmic = {
  snapshot() {
    return {
      connection: state.connection,
      code: state.code,
      vr: state.vrName,
      tracks: state.tracks.length,
      pads: state.pads.length,
      playlist: [...state.playlist],
      currentTrackId: state.currentTrackId,
      playing: state.playing,
      volume: state.volume,
      muted: state.muted,
      monitor: state.monitor,
      loopTrack: state.loopTrack,
      loopContext: state.playlistContext,
      framesSent: state.framesSent,
      framesDropped: state.framesDropped,
      seq: state.seq,
      rttMs: state.rttMs,
      engineReady: engine.initialized,
      captureMode: engine.captureMode,
      audioState: engine.ctx?.state || null,
      editingPads: state.editingPads,
    };
  },
  // Simulates a lost WebSocket the same way a Wi-Fi drop does, for tests.
  dropSocketForTest() {
    if (state.ws) state.ws.close(4000, 'test drop');
  },
};

init().catch((error) => {
  console.error(error);
  toast('The controller could not start. Reload the page.', 'error', 6000);
});
