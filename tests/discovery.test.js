import test from 'node:test';
import assert from 'node:assert/strict';
import dgram from 'node:dgram';
import {
  DISCOVERY_PORT,
  DISCOVERY_REQUEST,
  discoverHeadsets,
  getBroadcastAddresses,
  parseDiscoveryReply,
} from '../server/discovery.js';

test('discovery protocol constants and reply parser', () => {
  assert.equal(DISCOVERY_PORT, 41234);
  assert.equal(DISCOVERY_REQUEST, 'VRMIC_DISCOVER_V1');
  assert.deepEqual(parseDiscoveryReply('VRMIC_HERE_V1\tMeta Quest 3\t8765'), { name: 'Meta Quest 3', port: 8765 });
  assert.equal(parseDiscoveryReply('VRMIC_HERE_V1\tMeta Quest 3\tnot-a-port'), null);
  assert.equal(parseDiscoveryReply('HELLO\tMeta Quest 3\t8765'), null);
  assert.equal(parseDiscoveryReply(''), null);
  assert.ok(Array.isArray(getBroadcastAddresses()));
});

test('discoverHeadsets sends a broadcast and collects unicast replies', async () => {
  const responder = dgram.createSocket('udp4');
  let receivedRequest = '';
  responder.on('message', (message, rinfo) => {
    receivedRequest = message.toString('utf8');
    if (receivedRequest === DISCOVERY_REQUEST) {
      const reply = Buffer.from('VRMIC_HERE_V1\tQuest Test\t8765', 'utf8');
      responder.send(reply, rinfo.port, rinfo.address);
    }
  });
  await new Promise((resolve) => responder.bind(0, '127.0.0.1', resolve));
  const port = responder.address().port;

  try {
    const devices = await discoverHeadsets({
      port,
      broadcastAddresses: ['127.0.0.1'],
      broadcast: false,
      timeoutMs: 600,
    });
    assert.equal(receivedRequest, DISCOVERY_REQUEST);
    assert.deepEqual(devices, [{ name: 'Quest Test', host: '127.0.0.1', port: 8765 }]);
  } finally {
    responder.close();
  }
});

test('discoverHeadsets returns an empty list when nobody answers', async () => {
  const devices = await discoverHeadsets({
    port: 41239,
    broadcastAddresses: ['127.0.0.1'],
    broadcast: false,
    timeoutMs: 150,
  });
  assert.deepEqual(devices, []);
});
