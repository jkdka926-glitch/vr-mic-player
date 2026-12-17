// Node relay and static web server for VR Mic Player.
// This is the computer-hosted option. The Android app embeds the same web UI
// and speaks the same protocol without needing this server.
import http from 'node:http';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { dirname, extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { RelayCore, generateCode } from './relay.js';
import { DISCOVERY_PORT, discoverHeadsets } from './discovery.js';
import { isValidCode, normalizeCode, PROTOCOL_VERSION } from '../web/js/protocol.js';

const HERE = dirname(fileURLToPath(import.meta.url));
export const DEFAULT_WEB_ROOT = resolve(HERE, '..', 'web');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.webmanifest': 'application/manifest+json',
};

function securityHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Frame-Options', 'DENY');
}

function safeFilePath(webRoot, rawPath) {
  let pathname;
  try {
    pathname = decodeURIComponent(rawPath.split('?')[0]);
  } catch {
    return null;
  }
  if (pathname.includes('\0')) return null;
  if (pathname.split(/[\\/]+/).includes('..')) return null;
  if (pathname === '/') pathname = '/index.html';
  const relative = normalize(pathname).replace(/^([/\\])+/, '');
  const target = resolve(webRoot, relative);
  const root = resolve(webRoot);
  if (target !== root && !target.startsWith(root + sep)) return null;
  return target;
}

/**
 * Start the relay HTTP + WebSocket server.
 * @param {{port?: number, host?: string, code?: string, webRoot?: string, vrName?: string, quiet?: boolean}} options
 */
export function startRelay(options = {}) {
  const port = options.port ?? 8765;
  const host = options.host ?? '0.0.0.0';
  const webRoot = resolve(options.webRoot ?? DEFAULT_WEB_ROOT);
  const relay = new RelayCore({
    code: options.code && isValidCode(options.code) ? normalizeCode(options.code) : generateCode(),
    vr: { name: options.vrName ?? 'VR headset', connected: true },
    log: options.quiet ? () => {} : (line) => console.log(`[relay] ${line}`),
  });

  const server = http.createServer(async (req, res) => {
    securityHeaders(res);
    let url;
    try {
      url = new URL(req.url, 'http://localhost');
    } catch {
      res.writeHead(400).end('Bad request');
      return;
    }
    const pathname = url.pathname;

    if (pathname === '/api/health') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({
        ok: true,
        service: 'vr-mic-player-relay',
        protocol: PROTOCOL_VERSION,
        // false tells the controller this page is hosted on a PC relay, not inside the headset app.
        embedded: false,
        discoveryPort: DISCOVERY_PORT,
      }));
      return;
    }

    if (pathname === '/api/discover') {
      if (req.method !== 'GET') {
        res.writeHead(405, { Allow: 'GET' }).end('Method not allowed');
        return;
      }
      const timeoutMs = Math.max(300, Math.min(Number(url.searchParams.get('timeout')) || 1500, 3000));
      try {
        const devices = await discoverHeadsets({ timeoutMs });
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ devices, discoveryPort: DISCOVERY_PORT }));
      } catch (error) {
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ devices: [], error: error.message }));
      }
      return;
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { Allow: 'GET, HEAD' }).end('Method not allowed');
      return;
    }

    const filePath = safeFilePath(webRoot, pathname);
    if (!filePath) {
      res.writeHead(403).end('Forbidden');
      return;
    }
    let info;
    try {
      info = statSync(filePath);
    } catch {
      info = null;
    }
    if (!info || !info.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Not found');
      return;
    }

    const ext = extname(filePath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Content-Length': info.size,
      'Cache-Control': ext === '.html' || ext === '.js' || ext === '.css' ? 'no-store' : 'public, max-age=3600',
    });
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    createReadStream(filePath).on('error', () => res.destroy()).pipe(res);
  });

  const wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });

  server.on('upgrade', (req, socket, head) => {
    let url;
    try {
      url = new URL(req.url, 'http://localhost');
    } catch {
      socket.destroy();
      return;
    }
    if (url.pathname !== '/ws') {
      socket.destroy();
      return;
    }

    wss.handleUpgrade(req, socket, head, (ws) => {
      const role = url.searchParams.get('role') || 'controller';
      const suppliedCode = url.searchParams.get('code') || '';
      const peer = {
        sendText: (text) => {
          if (ws.readyState === ws.OPEN) ws.send(text);
        },
        sendBinary: (data) => {
          if (ws.readyState === ws.OPEN) ws.send(data, { binary: true });
        },
        close: (code, reason) => {
          if (ws.readyState === ws.OPEN || ws.readyState === ws.CONNECTING) ws.close(code, reason);
        },
        terminate: () => ws.terminate(),
      };

      if (role !== 'controller' || !relay.checkCode(suppliedCode)) {
        peer.sendText(
          JSON.stringify({
            type: 'error',
            code: role !== 'controller' ? 'bad_role' : 'bad_code',
            message: role !== 'controller' ? 'Only browser controllers can connect.' : 'Invalid pairing code.',
          }),
        );
        ws.close(role !== 'controller' ? 4003 : 4003, 'Invalid pairing code');
        return;
      }

      ws.isAlive = true;
      ws.on('pong', () => {
        ws.isAlive = true;
      });
      relay.attachController(peer);

      ws.on('message', (data, isBinary) => {
        if (isBinary) {
          relay.handleBinary(peer, Buffer.isBuffer(data) ? data : Buffer.from(data));
        } else {
          relay.handleText(peer, data.toString());
        }
      });
      ws.on('close', () => relay.detachController(peer));
      ws.on('error', () => relay.detachController(peer));
    });
  });

  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (!ws.isAlive) {
        ws.terminate();
        continue;
      }
      ws.isAlive = false;
      try {
        ws.ping();
      } catch {
        ws.terminate();
      }
    }
  }, 15000);
  heartbeat.unref?.();

  const close = () =>
    new Promise((resolveClose) => {
      clearInterval(heartbeat);
      relay.disconnectController();
      for (const ws of wss.clients) ws.terminate();
      wss.close(() => {
        server.close(() => resolveClose());
        server.closeAllConnections?.();
      });
    });

  const ready = new Promise((resolveReady, rejectReady) => {
    server.once('error', rejectReady);
    server.listen(port, host, () => {
      server.off('error', rejectReady);
      resolveReady();
    });
  });

  return {
    ready,
    server,
    wss,
    relay,
    close,
    get port() {
      const address = server.address();
      return address && typeof address === 'object' ? address.port : port;
    },
  };
}

/** Private IPv4 addresses of this computer, best candidates first. */
export function getLanAddresses() {
  const preferred = [];
  const others = [];
  for (const entries of Object.values(networkInterfaces())) {
    for (const entry of entries || []) {
      if (entry.family !== 'IPv4' || entry.internal) continue;
      if (/^192\.168\./.test(entry.address) || /^10\./.test(entry.address) || /^172\.(1[6-9]|2\d|3[01])\./.test(entry.address)) {
        preferred.push(entry.address);
      } else {
        others.push(entry.address);
      }
    }
  }
  return [...new Set([...preferred, ...others])];
}

async function main() {
  const args = process.argv.slice(2);
  const getArg = (name) => {
    const index = args.indexOf(name);
    return index >= 0 ? args[index + 1] : undefined;
  };
  const port = Number(getArg('--port') || process.env.PORT || 8765);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    console.error('Invalid port.');
    process.exit(1);
  }
  let code = getArg('--code') || process.env.VR_MIC_CODE;
  if (code && !isValidCode(code)) {
    console.error('The pairing code must have 6 letters or digits.');
    process.exit(1);
  }
  if (!code) code = generateCode();

  const relay = startRelay({ port, code, vrName: 'Local PC relay (monitor only, no VR)' });
  try {
    await relay.ready;
  } catch (error) {
    if (error.code === 'EADDRINUSE') console.error(`Port ${port} is already in use. Try: npm start -- --port 8766`);
    else console.error('Could not start the relay:', error.message);
    process.exit(1);
  }

  console.log('\nVR Mic Player PC controller is running.');
  console.log(`  PC controller page:  http://localhost:${relay.port}/`);
  console.log('  -> Open that page, then use Connection Settings to scan Wi-Fi or enter your headset address.');
  console.log(`  Monitor-only mode:   http://localhost:${relay.port}/?standalone=1&code=${relay.relay.code}`);
  console.log('  -> Monitor-only plays in this PC browser (for PCVR virtual cables). It does not connect to a VR headset.');
  console.log('\nKeep this window open. Press Ctrl+C to stop.\n');

  const shutdown = async () => {
    await relay.close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) main();
