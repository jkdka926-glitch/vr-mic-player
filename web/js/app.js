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
  recent: 'vrmic.recent.v1',
  target: 'vrmic.target.v1',
};

const VIEW_META = {
  dashboard: { title: 'Dashboard', eyebrow: 'Control center' },
  soundboard: { title: 'Soundboard', eyebrow: 'Instant sounds' },
  library: { title: 'Music Library', eyebrow: 'Your uploads' },
  playlists: { title: 'Playlists', eyebrow: 'Queue and auto-advance' },
  video: { title: 'Video Audio', eyebrow: 'Audio from video files' },
  connection: { title: 'Connection Settings', eyebrow: 'Pair your headset' },
};
const VIEWS = Object.keys(VIEW_META);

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

// Keyboard shortcuts for the first 10 pads: keys 1-9, then 0.
const PAD_KEY_LABELS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'];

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
  sideConnDot: $('sideConnDot'),
  sideVrName: $('sideVrName'),
  sideTarget: $('sideTarget'),
  pageEyebrow: $('pageEyebrow'),
  pageTitle: $('pageTitle'),
  content: $('content'),
  views: [...document.querySelectorAll('.view')],
  navItems: [...document.querySelectorAll('.nav-item[data-view]')],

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
  streamPill: $('streamPill'),
  streamStats: $('streamStats'),
  disconnectBtn: $('disconnectBtn'),

  dashTitle: $('dashTitle'),
  dashSub: $('dashSub'),
  dashConnectBtn: $('dashConnectBtn'),
  quickOpenBtn: $('quickOpenBtn'),
  quickPads: $('quickPads'),
  quickPadsEmpty: $('quickPadsEmpty'),
  recentList: $('recentList'),
  emptyRecent: $('emptyRecent'),
  recentClearBtn: $('recentClearBtn'),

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
  videoCount: $('videoCount'),
  videoDropzone: $('videoDropzone'),
  videoFileInput: $('videoFileInput'),
  videoTrackList: $('videoTrackList'),
  emptyVideo: $('emptyVideo'),
  playlistCount: $('playlistCount'),
  clearPlaylistBtn: $('clearPlaylistBtn'),
  playlistList: $('playlistList'),
  emptyPlaylist: $('emptyPlaylist'),

  headsetHost: $('headsetHost'),
  hostFieldGroup: $('hostFieldGroup'),
  targetHint: $('targetHint'),
  connDetail: $('connDetail'),
  codeInput: $('codeInput'),
  pairError: $('pairError'),
  pairSubmit: $('pairSubmit'),
  pairDisconnect: $('pairDisconnect'),
  scanBlock: $('scanBlock'),
  scanBtn: $('scanBtn'),
  scanStatus: $('scanStatus'),
  deviceList: $('deviceList'),

  monitorToggle: $('monitorToggle'),
  sinkSelect: $('sinkSelect'),
  sinkHint: $('sinkHint'),

  miniPlayer: $('miniPlayer'),
  miniOpenBtn: $('miniOpenBtn'),
  miniTrack: $('miniTrack'),
  miniMeta: $('miniMeta'),
  miniToggleBtn: $('miniToggleBtn'),
  miniPlayIcon: $('miniPlayIcon'),
  miniPauseIcon: $('miniPauseIcon'),
  miniStopBtn: $('miniStopBtn'),

  routingInfoBtns: [...document.querySelectorAll('[data-routing-info]')],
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
  statusTimer: null,
  rttMs: null,
  vrName: 'VR headset',
  lastServerError: '',

  embedded: false,
  standalone: false,
  target: null,
  devices: [],
  scanning: false,
  view: 'dashboard',
  everConnected: false,

  tracks: [],
  playlist: [],
  pads: [],
  editingPads: false,
  editingPadId: null,
  recent: [],

  currentTrackId: null,
  currentElement: null,
  playlistContext: false,
  playing: false,
  loopTrack: false,
  duration: 0,
  activePads: new Set(),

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

// ---------- Navigation ----------
function showView(name, { animate = true } = {}) {
  const next = VIEWS.includes(name) ? name : 'dashboard';
  const changed = state.view !== next;
  state.view = next;
  for (const section of dom.views) section.hidden = section.dataset.view !== next;
  for (const button of dom.navItems) {
    const active = button.dataset.view === next;
    button.classList.toggle('is-active', active);
    if (active) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  }
  dom.pageTitle.textContent = VIEW_META[next].title;
  dom.pageEyebrow.textContent = VIEW_META[next].eyebrow;
  if (changed) {
    try {
      const url = new URL(location.href);
      url.hash = next;
      history.replaceState(null, '', url);
    } catch { /* ignore */ }
    if (animate) {
      const section = dom.views.find((item) => item.dataset.view === next);
      if (section) {
        section.classList.remove('view-enter');
        void section.offsetWidth;
        section.classList.add('view-enter');
      }
    }
    window.scrollTo({ top: 0, behavior: animate ? 'smooth' : 'auto' });
  }
  updateMiniPlayer();
}

function updateMiniPlayer() {
  const track = currentTrack();
  const show = Boolean(state.currentElement && state.view !== 'dashboard');
  dom.miniPlayer.hidden = !show;
  if (!show) return;
  dom.miniTrack.textContent = track ? track.name : 'Nothing playing';
  dom.miniMeta.textContent = state.playing ? 'Playing now · open dashboard' : 'Paused · open dashboard';
  dom.miniPlayIcon.toggleAttribute('hidden', state.playing);
  dom.miniPauseIcon.toggleAttribute('hidden', !state.playing);
  dom.miniToggleBtn.setAttribute('aria-label', state.playing ? 'Pause' : 'Play');
  dom.miniToggleBtn.title = state.playing ? 'Pause' : 'Play';
  dom.miniPlayer.classList.toggle('is-playing', state.playing);
}

// ---------- Connection ----------
function sameOriginTarget(kind = 'headset') {
  const secure = location.protocol === 'https:';
  const port = location.port ? Number(location.port) : (secure ? 443 : 80);
  return { host: location.hostname.replace(/^\[|\]$/g, ''), port, secure, kind };
}

/** Parse "192.168.1.50", "192.168.1.50:8765" or a full URL. */
function parseHostInput(raw) {
  let value = String(raw || '').trim();
  if (!value) return null;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) value = `http://${value}`;
  try {
    const url = new URL(value);
    const secure = url.protocol === 'https:' || url.protocol === 'wss:';
    if (!['http:', 'https:', 'ws:', 'wss:'].includes(url.protocol)) return null;
    let host = url.hostname;
    if (!host) return null;
    if (host.startsWith('[') && host.endsWith(']')) host = host.slice(1, -1);
    if (/\s/.test(host)) return null;
    const port = url.port ? Number(url.port) : (secure ? 443 : 8765);
    if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
    return { host, port, secure };
  } catch {
    return null;
  }
}

function hostForUrl(host) {
  return host.includes(':') && !host.startsWith('[') ? `[${host}]` : host;
}

function formatHostPort(target) {
  return `${hostForUrl(target.host)}:${target.port}`;
}

function targetLabel() {
  if (!state.target) return 'no target';
  if (state.target.kind === 'relay') return 'the local PC relay';
  return formatHostPort(state.target);
}

function wsUrlFor(target) {
  const scheme = target.secure ? 'wss' : 'ws';
  return `${scheme}://${hostForUrl(target.host)}:${target.port}/ws?role=controller&code=${encodeURIComponent(state.code)}`;
}

function showConnectionError(message) {
  dom.pairError.textContent = message || '';
}

function refreshConnCopy() {
  const status = state.connection;
  const target = targetLabel();
  const rtt = Number.isFinite(state.rttMs) ? `${Math.round(state.rttMs)} ms ping` : '';
  let title = 'No headset connected';
  let sub = 'Use Connection Settings to pair with the VR app.';
  let detail = 'No headset connected. Open VR Mic Player on the Quest, then connect from this page.';

  if (status === 'connected') {
    title = state.vrName;
    if (state.standalone || state.target?.kind === 'relay') {
      sub = 'Connected to the local PC relay. Monitor-only mode: this is not a VR headset.';
      detail = `Connected to ${state.vrName} at ${target}. Audio plays in this browser only. Scan Wi-Fi or enter a headset address to control VR audio.`;
    } else if (state.embedded) {
      sub = `Direct link to this headset · ${target}${rtt ? ` · ${rtt}` : ''}`;
      detail = `Connected to ${state.vrName} at ${target}. This page is served by the VR app, so the link is direct.`;
    } else {
      sub = `Connected over Wi-Fi · ${target}${rtt ? ` · ${rtt}` : ''}`;
      detail = `Connected to ${state.vrName} at ${target}. Soundboard pads and audio are sent directly to the headset.`;
    }
  } else if (status === 'connecting') {
    title = 'Connecting…';
    sub = `Opening a WebSocket to ${target}.`;
    detail = `Connecting to ${target}… Keep the VR app open on the headset.`;
  } else if (status === 'reconnecting') {
    title = 'Connection lost — retrying';
    sub = `Trying ${target} again. Check Wi-Fi, the headset address, and that the VR app is open.`;
    detail = `Cannot reach ${target} right now. Retrying automatically. Check that both devices use the same Wi-Fi and the headset app is still running.`;
  } else if (status === 'error') {
    title = 'Connection problem';
    sub = state.lastServerError || dom.pairError.textContent || 'Check the address and pairing code, then try again.';
    detail = sub;
  } else if (status === 'disconnected' && state.standalone) {
    title = 'PC relay disconnected';
    sub = 'Monitor-only mode is off. Open Connection Settings to connect again or find a headset.';
    detail = 'The local PC relay connection is closed. Use Connection Settings to reconnect or connect a real headset.';
  }
  dom.dashTitle.textContent = title;
  dom.dashSub.textContent = sub;
  dom.connDetail.textContent = detail;
  dom.dashConnectBtn.textContent = status === 'connected' || status === 'connecting' || status === 'reconnecting'
    ? 'Connection settings'
    : 'Connect headset';
  if (status !== 'error') {
    // Keep an explicit wrong-code message until the user edits the fields.
  }
}

function applyModeUi() {
  const embedded = state.embedded;
  dom.scanBlock.hidden = embedded;
  dom.hostFieldGroup.hidden = embedded;
  if (embedded) {
    dom.targetHint.textContent = 'This controller page is served by the VR app in your headset. Type the 6-character code shown on the headset, then press Connect.';
    dom.pairSubmit.textContent = 'Connect to this headset';
  } else if (state.standalone && state.target?.kind === 'relay') {
    dom.targetHint.textContent = 'Monitor-only mode: this page is connected to the local PC relay, not to a VR headset. To control VR audio, disconnect, scan Wi-Fi, or enter the headset address and its pairing code.';
    dom.pairSubmit.textContent = 'Connect to headset';
  } else {
    dom.targetHint.textContent = 'This page is served by the PC relay. It connects directly to the headset app over Wi-Fi. Press Scan Wi-Fi or type the headset address, then enter the pairing code.';
    dom.pairSubmit.textContent = 'Connect to headset';
  }
}

function setConnection(status, detail = '') {
  state.connection = status;
  dom.connPill.className = `conn-pill is-${status}`;
  let text = detail;
  if (status === 'idle' || status === 'disconnected') text = state.standalone ? 'PC relay disconnected' : 'Not connected';
  else if (status === 'connecting') text = 'Connecting…';
  else if (status === 'reconnecting') text = 'Reconnecting…';
  else if (status === 'connected') text = `Connected to ${state.vrName}`;
  else if (status === 'error') text = detail || 'Connection error';
  dom.connText.textContent = text;
  dom.sideConnDot.className = `side-dot is-${status}`;
  dom.sideVrName.textContent = status === 'connected' ? state.vrName : (status === 'connecting' ? 'Connecting…' : status === 'reconnecting' ? 'Reconnecting…' : 'No headset connected');
  dom.sideTarget.textContent = status === 'connected'
    ? (state.standalone ? 'Local PC relay (monitor only)' : formatHostPort(state.target || sameOriginTarget()))
    : status === 'reconnecting' || status === 'connecting'
      ? `Target: ${targetLabel()}`
      : 'Open Connection Settings';
  const active = status === 'connected' || status === 'connecting' || status === 'reconnecting';
  dom.pairBtn.textContent = active ? 'Connection' : 'Connect';
  dom.disconnectBtn.hidden = !active;
  dom.pairDisconnect.hidden = !active;
  refreshConnCopy();
  updateStreamUi();
}

function updateStreamUi() {
  const connected = state.connection === 'connected';
  const live = connected && engine.initialized;
  dom.streamPill.textContent = live ? 'Streaming · 48 kHz stereo' : connected ? 'Connected · waiting for audio' : 'Stream idle';
  dom.streamPill.classList.toggle('is-live', live);
  const rtt = Number.isFinite(state.rttMs) ? ` · ${Math.round(state.rttMs)} ms ping` : '';
  dom.streamStats.textContent = `${state.framesSent.toLocaleString()} frames · ${state.framesDropped} dropped${rtt}`;
  if (connected) refreshConnCopy();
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
  if (!state.target) {
    setConnection('idle');
    showView('connection');
    showConnectionError('Choose a headset first. Press Scan Wi-Fi or enter its address.');
    return;
  }
  closeSocketSilently();
  stopPing();

  let ws;
  try {
    ws = new WebSocket(wsUrlFor(state.target));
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

function sendSoundboard() {
  if (!state.ws || state.ws.readyState !== WebSocket.OPEN) return;
  const pads = state.pads.slice(0, 64).map((pad) => {
    const resolved = resolvePadSource(pad);
    const kind = !resolved ? 'missing' : pad.source?.builtin ? 'builtin' : 'custom';
    return {
      id: String(pad.id).slice(0, 64),
      label: String(pad.label || 'Pad').slice(0, 40),
      emoji: String(pad.emoji || '✨').slice(0, 8),
      color: Math.abs(Number(pad.color) || 0) % 8,
      kind,
    };
  });
  sendJson({ type: 'soundboard', pads });
}

function handleHeadsetCommand(message) {
  const action = message.action;
  if (action === 'pause') {
    pauseMain();
  } else if (action === 'resume') {
    if (state.playing) return;
    if (state.currentElement) playMain();
    else onPlayClick();
  } else if (action === 'toggle') {
    if (state.playing) pauseMain();
    else if (state.currentElement) playMain();
    else onPlayClick();
  } else if (action === 'stop' || action === 'stop_all') {
    stopMain();
  } else if (action === 'next') {
    stepPlaylist(1);
  } else if (action === 'prev') {
    stepPlaylist(-1);
  } else if (action === 'loop') {
    const value = Boolean(message.value);
    if (state.loopTrack !== value) {
      state.loopTrack = value;
      saveSettings();
      updateTransportUi();
    }
    sendStatus();
  } else if (action === 'trigger_pad' && typeof message.padId === 'string') {
    playPad(message.padId, { force: true });
  }
}

function handleServerMessage(message) {
  if (!message || typeof message.type !== 'string') return;

  if (message.type === 'welcome') {
    const wasReconnect = state.reconnectAttempts > 0 || state.everConnected;
    state.everConnected = true;
    state.reconnectAttempts = 0;
    state.lastServerError = '';
    state.vrName = message.session?.vr?.name || 'VR headset';
    setConnection('connected');
    startPing();
    // Re-send the full control state after every (re)connect.
    applyVolumeAndSend(false);
    sendJson({ type: 'command', action: 'mute', value: state.muted });
    sendSoundboard();
    sendStatus();
    if (state.view === 'connection') showView('dashboard');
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
    state.lastServerError = message.message || (message.code === 'bad_code' ? 'Invalid pairing code.' : 'The headset refused the connection.');
    return;
  }

  if (message.type === 'command') {
    handleHeadsetCommand(message);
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
    state.lastServerError = 'Wrong pairing code';
    setConnection('error', 'Wrong pairing code');
    const reason = state.lastServerError === 'Invalid pairing code.' ? 'That code is not valid.' : 'That code is not valid.';
    showConnectionError(`${reason} Check the 6-character code in the headset app and try again.`);
    toast('The headset rejected the pairing code.', 'error', 4500);
    showView('connection');
    setTimeout(() => { dom.codeInput.focus(); dom.codeInput.select(); }, 60);
    return;
  }
  if (event.code === WS_CLOSE_REPLACED) {
    state.manualClose = true;
    setConnection('error', 'Replaced by another controller');
    showConnectionError('Another controller took this pairing. Press Connect to take it back.');
    toast('Another tab or device connected with this code. This tab stopped streaming.', 'error', 5000);
    showView('connection');
    return;
  }
  if (event.code === WS_CLOSE_BY_HEADSET) {
    state.manualClose = true;
    setConnection('disconnected');
    toast('The headset closed this connection. Press Connect to pair again.', 'info', 4500);
    return;
  }
  scheduleReconnect();
}

function scheduleReconnect() {
  if (state.manualClose || !state.code || !state.target) {
    setConnection('disconnected');
    return;
  }
  const attempt = state.reconnectAttempts;
  state.reconnectAttempts += 1;
  const delay = Math.min(6000, 500 * 2 ** Math.min(attempt, 4));
  setConnection('reconnecting');
  if (attempt === 0) toast(`Connection lost. Reconnecting to ${targetLabel()}…`, 'info');
  clearTimeout(state.reconnectTimer);
  state.reconnectTimer = setTimeout(() => {
    if (!state.manualClose && state.code && state.target) openSocket();
  }, delay);
}

function connect(rawCode) {
  const code = normalizeCode(rawCode);
  if (!isValidCode(code)) {
    showConnectionError('Enter all 6 letters and digits shown in the headset app.');
    dom.codeInput.focus();
    return;
  }
  if (!state.target) {
    setConnection('idle');
    showView('connection');
    showConnectionError('Choose a headset first. Press Scan Wi-Fi or enter its address.');
    return;
  }
  clearTimeout(state.reconnectTimer);
  state.reconnectTimer = null;
  state.code = code;
  state.manualClose = false;
  state.reconnectAttempts = 0;
  state.everConnected = false;
  state.lastServerError = '';
  state.framesSent = 0;
  state.framesDropped = 0;
  state.rttMs = null;
  showConnectionError('');
  dom.codeInput.value = code;
  if (state.embedded || state.standalone) {
    try {
      const url = new URL(location.href);
      url.searchParams.set('code', code);
      if (state.standalone) url.searchParams.set('standalone', '1');
      else url.searchParams.delete('standalone');
      history.replaceState(null, '', url);
    } catch { /* ignore */ }
  }
  openSocket();
}

async function connectHeadset() {
  showConnectionError('');
  const code = normalizeCode(dom.codeInput.value);
  dom.codeInput.value = code;
  if (!isValidCode(code)) {
    showConnectionError('Enter all 6 letters and digits shown in the headset app.');
    dom.codeInput.focus();
    return;
  }
  let target;
  if (state.embedded) {
    target = sameOriginTarget('headset');
  } else if (state.standalone && state.target?.kind === 'relay' && !dom.headsetHost.value.trim()) {
    target = state.target;
  } else {
    const rawHost = dom.headsetHost.value.trim();
    if (!rawHost) {
      showConnectionError('Scan Wi-Fi for a headset, or enter its address from the VR app (for example 192.168.1.50).');
      dom.headsetHost.focus();
      return;
    }
    const parsed = parseHostInput(rawHost);
    if (!parsed) {
      showConnectionError('That address is not valid. Use an address like 192.168.1.50 or 192.168.1.50:8765.');
      dom.headsetHost.focus();
      return;
    }
    target = { ...parsed, kind: 'headset' };
    writeJson(STORAGE.target, { host: target.host, port: target.port, secure: target.secure, code });
  }
  state.target = target;
  state.standalone = false;
  applyModeUi();
  await ensureEngine();
  connect(code);
}

function disconnect({ silent = false } = {}) {
  state.manualClose = true;
  state.everConnected = false;
  clearTimeout(state.reconnectTimer);
  state.reconnectTimer = null;
  stopPing();
  closeSocketSilently();
  setConnection('disconnected');
  if (!silent) {
    toast(state.target?.kind === 'relay' ? 'Disconnected from the PC relay.' : 'Disconnected from the headset.', 'info');
  }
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

// ---------- Metadata sent to the headset ----------
function sendStatus() {
  const hasTrack = Boolean(state.currentElement);
  const transport = state.playing ? 'playing' : hasTrack ? 'paused' : 'stopped';
  const track = state.tracks.find((item) => item.id === state.currentTrackId);
  const positionMs = Math.max(0, Math.round((state.currentElement?.currentTime || 0) * 1000));
  const durationMs = Math.max(0, Math.round((state.duration || 0) * 1000));
  sendJson({
    type: 'status',
    transport,
    track: track ? track.name : null,
    loop: state.loopTrack,
    positionMs,
    durationMs,
  });
}

// ---------- Recent sounds ----------
function renderRecent() {
  if (!Array.isArray(state.recent) || state.recent.length === 0) {
    dom.recentList.replaceChildren();
    dom.emptyRecent.hidden = false;
    dom.recentClearBtn.hidden = true;
    return;
  }
  dom.emptyRecent.hidden = true;
  dom.recentClearBtn.hidden = false;
  const nodes = state.recent.map((item) => {
    const kindLabel = item.type === 'pad' ? 'Soundboard pad' : 'Music track';
    const li = el('li');
    li.append(
      el('button', {
        type: 'button',
        className: 'recent-item',
        dataset: { recentType: item.type, recentId: item.id },
        attrs: { 'aria-label': `Play ${item.name} again` },
      }, [
        el('span', { className: 'recent-emoji', text: item.emoji || '♪', attrs: { 'aria-hidden': 'true' } }),
        el('span', { className: 'recent-copy' }, [
          el('strong', { text: item.name }),
          el('small', { text: kindLabel }),
        ]),
        el('span', { className: 'recent-play', text: 'Play' }),
      ]),
    );
    return li;
  });
  dom.recentList.replaceChildren(...nodes);
}

function addRecent(entry) {
  state.recent = [entry, ...state.recent.filter((item) => !(item.type === entry.type && item.id === entry.id))].slice(0, 8);
  writeJson(STORAGE.recent, state.recent);
  renderRecent();
}

function loadRecent() {
  const saved = readJson(STORAGE.recent, []);
  if (!Array.isArray(saved)) return [];
  return saved
    .filter((item) => item && (item.type === 'pad' || item.type === 'track') && typeof item.id === 'string' && typeof item.name === 'string')
    .slice(0, 8)
    .map((item) => ({ type: item.type, id: item.id, name: item.name.slice(0, 120), emoji: typeof item.emoji === 'string' ? item.emoji.slice(0, 8) : '♪' }));
}

function clearRecent() {
  state.recent = [];
  writeJson(STORAGE.recent, state.recent);
  renderRecent();
  toast('Recently played list cleared.', 'info', 1800);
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
    updateNowPlaying();
    sendStatus();
    addRecent({ type: 'track', id: track.id, name: track.name, emoji: track.kind === 'video' ? '🎬' : '🎵' });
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

function stopAllPads() {
  for (const stop of [...state.activePads]) {
    try { stop(); } catch { /* ignore */ }
  }
  state.activePads.clear();
}

function stopMain() {
  const element = state.currentElement;
  if (element) {
    element.pause();
    try { element.currentTime = 0; } catch { /* ignore */ }
  }
  stopAllPads();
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
    toast('Add files to your playlist or library first.', 'info');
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
  for (const list of [dom.trackList, dom.videoTrackList]) {
    for (const item of list.querySelectorAll('.track-item')) {
      item.classList.toggle('is-current', item.dataset.id === state.currentTrackId);
    }
  }
  for (const item of dom.playlistList.querySelectorAll('.playlist-item')) {
    item.classList.toggle('is-current', item.dataset.id === state.currentTrackId);
  }
  updateMiniPlayer();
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
  updateMiniPlayer();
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
  const nodes = state.pads.map((pad, index) => {
    const missing = !resolvePadSource(pad);
    const key = PAD_KEY_LABELS[index];
    const keyHint = key ? ` (key ${key})` : '';
    const button = el('button', {
      type: 'button',
      className: `pad pad--c${Math.abs(Number(pad.color) || 0) % 8}${missing ? ' is-missing' : ''}`,
      dataset: { padId: pad.id },
      attrs: { 'aria-label': `${state.editingPads ? 'Edit' : 'Play'} pad: ${pad.label}${keyHint}`, title: missing ? 'No sound assigned. Use Edit pads to fix it.' : `${pad.label}${keyHint}` },
    });
    if (key) button.append(el('span', { className: 'pad-key', text: key, attrs: { 'aria-hidden': 'true' } }));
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
    ? 'Tap a pad to change its label, icon, color or sound. Use <strong>+ Add pad</strong> for a new one, then tap <strong>Done</strong>.'
    : 'Tap a pad to play it on the headset and monitor. Press keys <strong>1–9</strong> and <strong>0</strong> to play the first ten pads. Use <strong>Edit pads</strong> to rename pads, pick a color, choose an icon, or assign your own uploads.';
  renderQuickPads();
  sendSoundboard();
}

function renderQuickPads() {
  const pads = state.pads.slice(0, 8);
  const nodes = pads.map((pad, index) => {
    const missing = !resolvePadSource(pad);
    const key = PAD_KEY_LABELS[index];
    const button = el('button', {
      type: 'button',
      className: `pad pad--c${Math.abs(Number(pad.color) || 0) % 8}${missing ? ' is-missing' : ''}`,
      dataset: { padId: pad.id },
      attrs: { 'aria-label': `Play pad: ${pad.label}${key ? ` (key ${key})` : ''}`, title: missing ? 'No sound assigned.' : `${pad.label}${key ? ` (key ${key})` : ''}` },
    });
    if (key) button.append(el('span', { className: 'pad-key', text: key, attrs: { 'aria-hidden': 'true' } }));
    button.append(
      el('span', { className: 'pad-emoji', text: pad.emoji || '✨', attrs: { 'aria-hidden': 'true' } }),
      el('span', { className: 'pad-label', text: pad.label }),
    );
    return button;
  });
  dom.quickPads.replaceChildren(...nodes);
  dom.quickPadsEmpty.hidden = pads.length > 0;
}

function flashPad(padId) {
  const selector = `[data-pad-id="${CSS.escape(padId)}"]`;
  for (const button of [dom.soundGrid.querySelector(selector), dom.quickPads.querySelector(selector)]) {
    if (!button) continue;
    button.classList.add('is-playing');
    setTimeout(() => button.classList.remove('is-playing'), 360);
  }
}

async function playPad(padId, { force = false } = {}) {
  const pad = state.pads.find((item) => item.id === padId);
  if (!pad) {
    toast('That pad no longer exists. Reload the pad list on the headset.', 'error');
    return;
  }
  if (state.editingPads && !force) {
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
  const stop = () => {
    if (cleaned) return;
    cleaned = true;
    state.activePads.delete(stop);
    try { audio.pause(); } catch { /* ignore */ }
    engine.detachElement(audio);
  };
  state.activePads.add(stop);
  audio.addEventListener('ended', stop, { once: true });
  audio.addEventListener('error', () => {
    stop();
    toast(`Could not play "${pad.label}". Check that its file is still in your library.`, 'error');
  }, { once: true });
  try {
    await audio.play();
    flashPad(padId);
    addRecent({ type: 'pad', id: pad.id, name: pad.label, emoji: pad.emoji || '✨' });
  } catch (error) {
    stop();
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
  const color = Math.abs(Number(pad.color) || 0) % 8;
  const colorInput = dom.padDialog.querySelector(`input[name="padColor"][value="${color}"]`);
  if (colorInput) colorInput.checked = true;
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
  const color = Math.abs(Number(dom.padDialog.querySelector('input[name="padColor"]:checked')?.value) || 0) % 8;
  let source = null;
  if (value.startsWith('builtin:')) source = { builtin: value.slice('builtin:'.length) };
  else if (value.startsWith('track:')) source = { trackId: value.slice('track:'.length) };
  if (!source) {
    dom.padError.textContent = 'Choose a built-in sound or one of your uploads.';
    return;
  }

  if (state.editingPadId === 'new') {
    state.pads.push({ id: makeId('pad'), label, emoji, color, source });
  } else {
    const pad = state.pads.find((item) => item.id === state.editingPadId);
    if (pad) {
      pad.label = label;
      pad.emoji = emoji;
      pad.color = color;
      pad.source = source;
    }
  }
  writeJson(STORAGE.pads, state.pads);
  dom.padDialog.close();
  renderPads();
  toast('Pad saved and synced to the headset.', 'good', 1800);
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
function trackNodes(list) {
  return list.map((track) => {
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
}

function renderLibrary() {
  const audioTracks = state.tracks.filter((track) => track.kind !== 'video');
  const videoTracks = state.tracks.filter((track) => track.kind === 'video');
  dom.trackList.replaceChildren(...trackNodes(audioTracks));
  dom.videoTrackList.replaceChildren(...trackNodes(videoTracks));
  dom.emptyLibrary.hidden = audioTracks.length > 0;
  dom.emptyVideo.hidden = videoTracks.length > 0;
  dom.trackCount.textContent = `${audioTracks.length} file${audioTracks.length === 1 ? '' : 's'}`;
  dom.videoCount.textContent = `${videoTracks.length} video${videoTracks.length === 1 ? '' : 's'}`;
}

async function addFiles(fileList, expectedKind = 'any') {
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
    if (expectedKind === 'audio' && kind === 'video') {
      rejected.push(`${file.name} (use Video Audio for videos)`);
      continue;
    }
    if (expectedKind === 'video' && kind !== 'video') {
      rejected.push(`${file.name} (not a video)`);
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
  state.recent = state.recent.filter((item) => !(item.type === 'track' && item.id === id));
  writeJson(STORAGE.recent, state.recent);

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

  renderLibrary();
  renderPlaylist();
  renderPads();
  renderRecent();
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

// ---------- Local-network discovery ----------
function updateScanUi(message) {
  if (message !== undefined) dom.scanStatus.textContent = message;
  dom.scanBtn.disabled = state.scanning;
  dom.scanBtn.textContent = state.scanning ? 'Scanning…' : 'Scan Wi-Fi';
}

function renderDeviceList() {
  const nodes = state.devices.map((device) => {
    const li = el('li', { className: 'device-item' });
    const address = `${hostForUrl(device.host)}:${device.port}`;
    const icon = el('span', { className: 'device-icon', attrs: { 'aria-hidden': 'true' } });
    icon.innerHTML = '<svg viewBox="0 0 24 24"><rect x="3" y="7" width="18" height="11" rx="4"/><path d="M8 11.5h2.5M13.5 11.5H16"/></svg>';
    li.append(
      icon,
      el('div', { className: 'device-copy' }, [
        el('strong', { text: device.name || 'VR headset' }),
        el('small', { text: address }),
      ]),
      el('button', {
        type: 'button',
        className: 'chip-btn chip-btn--play device-use',
        text: 'Use',
        dataset: { useHost: device.host, usePort: String(device.port) },
        attrs: { 'aria-label': `Use ${device.name || 'VR headset'} at ${address}` },
      }),
    );
    return li;
  });
  dom.deviceList.replaceChildren(...nodes);
}

async function scanNetwork() {
  if (state.scanning || state.embedded) return;
  state.scanning = true;
  state.devices = [];
  renderDeviceList();
  updateScanUi('Searching your Wi-Fi for VR Mic Player…');
  try {
    const response = await fetch('/api/discover?timeout=2000', { cache: 'no-store' });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json();
    state.devices = Array.isArray(data.devices) ? data.devices.filter((item) => item && typeof item.host === 'string' && Number.isInteger(Number(item.port))) : [];
    renderDeviceList();
    if (state.devices.length > 0) {
      updateScanUi(`Found ${state.devices.length} headset${state.devices.length === 1 ? '' : 's'}. Select Use, then type the pairing code from the headset screen.`);
    } else {
      updateScanUi('No headset answered. Check the same Wi-Fi and that the VR app is open. You can also enter the headset address by hand.');
    }
  } catch {
    state.devices = [];
    renderDeviceList();
    updateScanUi('Network scan is not available on this page. Enter the headset address by hand.');
  } finally {
    state.scanning = false;
    updateScanUi();
  }
}

// ---------- Events ----------
function bindUploadZone(zone, input, kind) {
  zone.addEventListener('click', () => input.click());
  zone.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      input.click();
    }
  });
  input.addEventListener('change', async () => {
    await addFiles(input.files, kind);
    input.value = '';
  });
  const stop = (event) => {
    event.preventDefault();
    event.stopPropagation();
  };
  for (const type of ['dragenter', 'dragover']) {
    zone.addEventListener(type, (event) => {
      stop(event);
      zone.classList.add('is-drag');
    });
  }
  zone.addEventListener('dragleave', (event) => {
    if (event.target === zone) zone.classList.remove('is-drag');
  });
  zone.addEventListener('drop', async (event) => {
    stop(event);
    zone.classList.remove('is-drag');
    await addFiles(event.dataTransfer?.files, kind);
  });
}

function bindEvents() {
  // Navigation
  for (const button of dom.navItems) {
    button.addEventListener('click', () => showView(button.dataset.view));
  }
  dom.pairBtn.addEventListener('click', () => showView('connection'));
  dom.dashConnectBtn.addEventListener('click', () => showView('connection'));
  dom.quickOpenBtn.addEventListener('click', () => showView('soundboard'));
  dom.miniOpenBtn.addEventListener('click', () => showView('dashboard'));
  dom.miniToggleBtn.addEventListener('click', async () => {
    if (state.playing) pauseMain();
    else if (state.currentElement) await playMain();
    else await onPlayClick();
  });
  dom.miniStopBtn.addEventListener('click', stopMain);

  // Connection settings
  dom.pairSubmit.addEventListener('click', connectHeadset);
  dom.pairDisconnect.addEventListener('click', () => disconnect());
  dom.disconnectBtn.addEventListener('click', () => disconnect());
  dom.codeInput.addEventListener('input', () => {
    const clean = normalizeCode(dom.codeInput.value);
    if (dom.codeInput.value !== clean) dom.codeInput.value = clean;
    showConnectionError('');
  });
  dom.codeInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      connectHeadset();
    }
  });
  dom.headsetHost.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      connectHeadset();
    }
  });
  dom.headsetHost.addEventListener('input', () => showConnectionError(''));
  dom.scanBtn.addEventListener('click', scanNetwork);
  dom.deviceList.addEventListener('click', (event) => {
    const button = event.target.closest('[data-use-host]');
    if (!button) return;
    const host = button.dataset.useHost;
    const port = button.dataset.usePort;
    dom.headsetHost.value = `${host.includes(':') ? `[${host}]` : host}:${port}`;
    showConnectionError('');
    if (isValidCode(dom.codeInput.value)) {
      connectHeadset();
    } else {
      toast('Now type the 6-character code from the headset screen.', 'info', 2600);
      dom.codeInput.focus();
    }
  });

  // Player
  dom.playBtn.addEventListener('click', onPlayClick);
  dom.pauseBtn.addEventListener('click', pauseMain);
  dom.stopBtn.addEventListener('click', stopMain);
  dom.prevBtn.addEventListener('click', () => stepPlaylist(-1));
  dom.nextBtn.addEventListener('click', () => stepPlaylist(1));
  dom.loopBtn.addEventListener('click', toggleLoop);
  dom.seek.addEventListener('input', seekToSlider);
  dom.seek.addEventListener('change', sendStatus);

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
  dom.quickPads.addEventListener('click', (event) => {
    const button = event.target.closest('[data-pad-id]');
    if (button) playPad(button.dataset.padId, { force: true });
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

  // Recent
  dom.recentClearBtn.addEventListener('click', clearRecent);
  dom.recentList.addEventListener('click', (event) => {
    const button = event.target.closest('[data-recent-id]');
    if (!button) return;
    const { recentType, recentId } = button.dataset;
    if (recentType === 'pad') {
      playPad(recentId, { force: true });
    } else if (recentType === 'track') {
      playTrack(recentId, { fromPlaylist: state.playlist.includes(recentId) });
    }
  });

  // Library + video upload
  bindUploadZone(dom.dropzone, dom.fileInput, 'audio');
  bindUploadZone(dom.videoDropzone, dom.videoFileInput, 'video');
  window.addEventListener('dragover', (event) => event.preventDefault());
  window.addEventListener('drop', (event) => event.preventDefault());

  const onTrackListClick = (event) => {
    const button = event.target.closest('button[data-action]');
    if (!button) return;
    const { action, id } = button.dataset;
    if (action === 'play') playTrack(id, { fromPlaylist: state.playlist.includes(id) });
    else if (action === 'queue') addToPlaylist(id);
    else if (action === 'delete') deleteTrack(id);
  };
  dom.trackList.addEventListener('click', onTrackListClick);
  dom.videoTrackList.addEventListener('click', onTrackListClick);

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
  for (const button of dom.routingInfoBtns) {
    button.addEventListener('click', () => {
      dom.routingModal.hidden = false;
      setTimeout(() => dom.routingCloseBtn.focus(), 20);
    });
  }
  const closeRouting = () => {
    dom.routingModal.hidden = true;
    dom.routingInfoBtns[0]?.focus();
  };
  dom.routingCloseBtn.addEventListener('click', closeRouting);
  dom.routingModal.addEventListener('click', (event) => {
    if (event.target === dom.routingModal) closeRouting();
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !dom.routingModal.hidden && !dom.padDialog.open) closeRouting();

    // Number keys play the first ten pads, except while typing or editing.
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const target = event.target;
    const tag = target && target.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (target && target.isContentEditable)) return;
    if (!dom.routingModal.hidden || dom.padDialog.open || state.editingPads) return;
    if (event.key.length !== 1) return;
    const slot = PAD_KEY_LABELS.indexOf(event.key);
    const pad = slot >= 0 ? state.pads[slot] : null;
    if (!pad) return;
    event.preventDefault();
    playPad(pad.id);
  });

  // Connection recovery
  window.addEventListener('online', () => {
    if (!state.manualClose && state.code && state.target && (!state.ws || state.ws.readyState > WebSocket.OPEN)) {
      state.reconnectAttempts = 0;
      openSocket();
    }
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && !state.manualClose && state.code && state.target && (!state.ws || state.ws.readyState > WebSocket.OPEN)) {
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

async function detectMode() {
  let health = null;
  try {
    const response = await fetch('/api/health', { cache: 'no-store' });
    if (response.ok) health = await response.json();
  } catch {
    /* fall back to host name below */
  }
  if (health && typeof health.embedded === 'boolean') return health.embedded;
  const host = location.hostname.replace(/^\[|\]$/g, '');
  return !(host === 'localhost' || host === '127.0.0.1' || host === '::1');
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
  state.recent = loadRecent();

  applyVolumeAndSend(false);
  renderLibrary();
  renderPlaylist();
  renderPads();
  renderRecent();
  updateNowPlaying();
  updateTransportUi();
  updateSeekUi();
  updateMonitorUi();

  const params = new URLSearchParams(location.search);
  const urlCode = normalizeCode(params.get('code') || '');
  const embedded = await detectMode();
  state.embedded = embedded;

  if (embedded) {
    state.target = sameOriginTarget('headset');
  } else {
    state.code = urlCode;
  }

  const hash = location.hash.replace('#', '');
  const preferredView = VIEWS.includes(hash) ? hash : null;
  const standaloneStart = !embedded && params.get('standalone') === '1' && isValidCode(urlCode);

  applyModeUi();
  setConnection('idle');
  setInterval(updateStreamUi, 500);
  setInterval(() => {
    if (state.connection === 'connected' && state.currentElement) sendStatus();
  }, 1000);

  if (embedded) {
    if (isValidCode(urlCode)) {
      dom.codeInput.value = urlCode;
      showView(preferredView || 'dashboard', { animate: false });
      connect(urlCode);
    } else {
      showView('connection', { animate: false });
    }
    return;
  }

  if (standaloneStart) {
    state.target = sameOriginTarget('relay');
    state.standalone = true;
    dom.codeInput.value = urlCode;
    applyModeUi();
    showView(preferredView || 'dashboard', { animate: false });
    connect(urlCode);
    return;
  }

  const savedTarget = readJson(STORAGE.target, null);
  if (savedTarget && typeof savedTarget.host === 'string' && savedTarget.host) {
    const port = Number(savedTarget.port) || 8765;
    dom.headsetHost.value = `${savedTarget.host.includes(':') ? `[${savedTarget.host}]` : savedTarget.host}:${port}`;
    dom.codeInput.value = isValidCode(urlCode) ? urlCode : normalizeCode(savedTarget.code || '');
  } else if (urlCode) {
    dom.codeInput.value = urlCode;
  }
  showView('connection', { animate: false });
  scanNetwork();
}

// Read-only diagnostics for automated tests and bug reports.
window.__vrmic = {
  snapshot() {
    return {
      connection: state.connection,
      code: state.code,
      vr: state.vrName,
      embedded: state.embedded,
      standalone: state.standalone,
      view: state.view,
      target: state.target ? { host: state.target.host, port: state.target.port, kind: state.target.kind } : null,
      devices: state.devices.length,
      tracks: state.tracks.length,
      pads: state.pads.length,
      recent: state.recent.length,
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
