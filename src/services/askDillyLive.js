/**
 * Ask Dilly by voice: the browser opens wss://<app>/ws/ask-dilly and this proxies it to the agents service
 * (/ws/ask-dilly, Gemini Live through ADK run_live), adding the shared token and, on Cloud Run, an identity token.
 * The browser never sees either. Same gate as POST /api/pond-guard/ask: signed in, agents connected, Demo workspace.
 * When the gate says no, the handshake is refused and the browser falls back to Web Speech + /api/pond-guard/ask.
 * No WebSocket library: after the agents service answers 101 the two sockets are piped byte for byte.
 */
const net = require('net');
const tls = require('tls');
const config = require('../config');
const agentsClient = require('./agentsClient');
const { authenticate } = require('../middleware/auth');

const PATH = '/ws/ask-dilly';

function refuse(socket, code, text) {
  try { socket.end(`HTTP/1.1 ${code} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`); } catch (e) { socket.destroy(); }
}

/** Runs the Express authenticate middleware on an upgrade request. Resolves to req.user or null. */
function signedInUser(req) {
  const url = new URL(req.url, 'http://localhost');
  req.query = Object.fromEntries(url.searchParams);
  return new Promise(resolve => {
    const res = { status() { return this; }, json() { resolve(null); return this; } };
    Promise.resolve(authenticate(req, res, () => resolve(req.user || null))).catch(() => resolve(null));
  });
}

async function proxy(req, socket, head) {
  const user = await signedInUser(req);
  if (!user) return refuse(socket, 401, 'Unauthorized');
  if (!agentsClient.configured()) return refuse(socket, 503, 'Service Unavailable');
  if (!user.workspace || !user.workspace.isDemo) return refuse(socket, 403, 'Forbidden');
  const key = req.headers['sec-websocket-key'];
  if (!key) return refuse(socket, 400, 'Bad Request');

  let target, auth;
  try {
    target = new URL(config.agentsServiceUrl);
    auth = await agentsClient.headers();
  } catch (err) {
    console.error('[Ask Dilly live] agents service not reachable:', err.message);
    return refuse(socket, 502, 'Bad Gateway');
  }
  const secure = target.protocol === 'https:';
  const port = Number(target.port) || (secure ? 443 : 80);
  const upstream = secure
    ? tls.connect({ host: target.hostname, port, servername: target.hostname })
    : net.connect({ host: target.hostname, port });

  const lines = [
    `GET ${PATH} HTTP/1.1`,
    `Host: ${target.host}`,
    'Upgrade: websocket',
    'Connection: Upgrade',
    `Sec-WebSocket-Key: ${key}`,
    'Sec-WebSocket-Version: 13',
    `x-internal-token: ${auth['x-internal-token'] || ''}`,
  ];
  Object.entries(auth).forEach(([k, v]) => {
    if (!/^(content-type|x-internal-token)$/i.test(k)) lines.push(`${k}: ${v}`);
  });

  let connected = false;
  upstream.once(secure ? 'secureConnect' : 'connect', () => {
    connected = true;
    upstream.write(lines.join('\r\n') + '\r\n\r\n');
    if (head && head.length) upstream.write(head);
    socket.pipe(upstream);
    upstream.pipe(socket);
  });
  upstream.on('error', err => {
    console.error('[Ask Dilly live] upstream error:', err.message);
    if (!connected) refuse(socket, 502, 'Bad Gateway');
    else socket.destroy();
  });
  socket.on('error', () => upstream.destroy());
  socket.on('close', () => upstream.destroy());
  upstream.on('close', () => socket.destroy());
}

/** Adds the /ws/ask-dilly upgrade handler to the app's HTTP server. Other upgrade paths are refused. */
function attach(server) {
  server.on('upgrade', (req, socket, head) => {
    const path = String(req.url || '').split('?')[0];
    if (path !== PATH) return refuse(socket, 404, 'Not Found');
    proxy(req, socket, head).catch(err => {
      console.error('[Ask Dilly live] proxy failed:', err.message);
      refuse(socket, 500, 'Internal Server Error');
    });
  });
}

module.exports = { attach, PATH };
