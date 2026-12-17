// Local-network discovery for VR Mic Player.
// The PC relay sends a small UDP request to port 41234. The Android app answers
// with its name and port. The reply never contains the pairing code.
import dgram from 'node:dgram';
import { networkInterfaces } from 'node:os';

export const DISCOVERY_PORT = 41234;
export const DISCOVERY_REQUEST = 'VRMIC_DISCOVER_V1';
export const DISCOVERY_REPLY_PREFIX = 'VRMIC_HERE_V1';

function ipToInt(ip) {
  return ip.split('.').reduce((acc, part) => ((acc << 8) | (Number(part) & 0xff)) >>> 0, 0);
}

function intToIp(value) {
  return [24, 16, 8, 0].map((shift) => (value >>> shift) & 0xff).join('.');
}

/** Directed broadcast addresses of every IPv4 network on this computer. */
export function getBroadcastAddresses() {
  const result = [];
  for (const entries of Object.values(networkInterfaces())) {
    for (const entry of entries || []) {
      if (entry.family !== 'IPv4' || entry.internal || !entry.netmask) continue;
      const ip = ipToInt(entry.address);
      const mask = ipToInt(entry.netmask);
      result.push(intToIp(((ip & mask) | (~mask >>> 0)) >>> 0));
    }
  }
  return [...new Set(result)];
}

/** Parse a TSV reply from the headset: VRMIC_HERE_V1\tName\tPort */
export function parseDiscoveryReply(text) {
  const parts = String(text || '').trim().split('\t');
  if (parts.length < 3 || parts[0] !== DISCOVERY_REPLY_PREFIX) return null;
  const name = parts[1].trim().slice(0, 80) || 'VR headset';
  const port = Number(parts[2]);
  if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
  return { name, port };
}

/**
 * Broadcast a discovery request and collect headset replies.
 * @param {{port?: number, timeoutMs?: number, broadcastAddresses?: string[], broadcast?: boolean}} options
 */
export function discoverHeadsets(options = {}) {
  const port = options.port ?? DISCOVERY_PORT;
  const timeoutMs = Math.max(100, Math.min(Number(options.timeoutMs) || 1500, 4000));
  const addresses = options.broadcastAddresses ?? [...getBroadcastAddresses(), '255.255.255.255'];
  const useBroadcast = options.broadcast ?? true;

  return new Promise((resolve) => {
    const found = new Map();
    const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    let finished = false;

    const finish = () => {
      if (finished) return;
      finished = true;
      try { socket.close(); } catch { /* already closed */ }
      const devices = [...found.values()].sort((a, b) => a.name.localeCompare(b.name));
      resolve(devices);
    };

    const timer = setTimeout(finish, timeoutMs);

    socket.on('error', () => {
      clearTimeout(timer);
      finish();
    });

    socket.on('message', (message, rinfo) => {
      const reply = parseDiscoveryReply(message.toString('utf8'));
      if (!reply) return;
      const key = `${rinfo.address}:${reply.port}`;
      if (!found.has(key)) {
        found.set(key, { name: reply.name, host: rinfo.address, port: reply.port });
      }
    });

    socket.bind(0, () => {
      try {
        socket.setBroadcast(useBroadcast);
      } catch { /* best effort */ }
      const request = Buffer.from(DISCOVERY_REQUEST, 'utf8');
      for (const address of [...new Set(addresses)]) {
        socket.send(request, port, address, () => {});
      }
    });
  });
}
