/**
 * Ask Dilly live voice proxy (/ws/ask-dilly), offline: a stand-in agents service answers the WebSocket handshake,
 * so no model is called. Checks the token is added for the agents service and never needed from the browser,
 * that the socket is refused when the agents service is not connected, and that other upgrade paths are refused.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const net = require('net');
const config = require('../src/config');
const { startServer, stopServer } = require('../src/server');

const PORT = 8087;

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

// The real app server: startServer attaches the /ws/ask-dilly proxy
test.before(async () => { await startServer(PORT); });
test.after(async () => { await stopServer(); });

// A stand-in agents service: completes the handshake, records the headers, then sends {"type":"ready"}
function fakeAgents() {
  const seen = [];
  const sockets = new Set();
  const server = net.createServer(sock => {
    sockets.add(sock);
    let buf = '';
    sock.on('data', chunk => {
      if (buf.includes('\r\n\r\n')) return;
      buf += chunk.toString('latin1');
      if (!buf.includes('\r\n\r\n')) return;
      const headers = Object.fromEntries(buf.split('\r\n').slice(1).filter(Boolean).map(l => [l.slice(0, l.indexOf(':')).toLowerCase(), l.slice(l.indexOf(':') + 1).trim()]));
      seen.push({ line: buf.split('\r\n')[0], headers });
      const accept = crypto.createHash('sha1').update(headers['sec-websocket-key'] + GUID).digest('base64');
      sock.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
      const payload = Buffer.from(JSON.stringify({ type: 'ready', model: 'stand-in' }));
      sock.write(Buffer.concat([Buffer.from([0x81, payload.length]), payload]));
    });
    sock.on('error', () => {});
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve({ seen, port: server.address().port, close: () => { sockets.forEach(s => s.destroy()); server.close(); } })));
}

const open = url => new Promise(resolve => {
  const ws = new WebSocket(url);
  const timer = setTimeout(() => { resolve({ ok: false, timeout: true }); try { ws.close(); } catch (e) {} }, 5000);
  ws.onmessage = ev => { clearTimeout(timer); resolve({ ok: true, data: JSON.parse(ev.data) }); ws.close(); };
  ws.onerror = () => { clearTimeout(timer); resolve({ ok: false }); };
  ws.onclose = () => { clearTimeout(timer); resolve({ ok: false }); };
});

test('live voice socket is proxied to the agents service with the shared token', async () => {
  const agents = await fakeAgents();
  const before = { url: config.agentsServiceUrl, token: config.agentsInternalToken };
  config.agentsServiceUrl = `http://127.0.0.1:${agents.port}`;
  config.agentsInternalToken = 'live-test-token';
  try {
    const out = await open(`ws://127.0.0.1:${PORT}/ws/ask-dilly`);
    assert.equal(out.ok, true);
    assert.equal(out.data.type, 'ready');
    assert.equal(agents.seen.length, 1);
    assert.equal(agents.seen[0].line, 'GET /ws/ask-dilly HTTP/1.1');
    assert.equal(agents.seen[0].headers['x-internal-token'], 'live-test-token');
  } finally {
    Object.assign(config, { agentsServiceUrl: before.url, agentsInternalToken: before.token });
    agents.close();
  }
});

test('live voice socket is refused when the agents service is not connected, and other paths are refused', async () => {
  const before = config.agentsServiceUrl;
  config.agentsServiceUrl = '';
  try {
    assert.equal((await open(`ws://127.0.0.1:${PORT}/ws/ask-dilly`)).ok, false);
    assert.equal((await open(`ws://127.0.0.1:${PORT}/ws/other`)).ok, false);
  } finally {
    config.agentsServiceUrl = before;
  }
});
