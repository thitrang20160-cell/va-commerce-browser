import http from 'node:http';
import net from 'node:net';
import { once } from 'node:events';
import { randomBytes, timingSafeEqual } from 'node:crypto';

const failure = () => new Error('Proxy transport unavailable');
async function readBytes(socket, size) {
  while (true) {
    const value = socket.read(size);
    if (value) return value;
    if (socket.destroyed || socket.readableEnded) throw failure();
    await new Promise((resolve, reject) => {
      const cleanup = () => { socket.removeListener('close', closed); socket.removeListener('readable', readable); socket.removeListener('error', closed); };
      const closed = () => { cleanup(); reject(failure()); };
      const readable = () => { cleanup(); resolve(); };
      socket.once('close', closed); socket.once('readable', readable); socket.once('error', closed);
    });
  }
}

// Chromium uses an ephemeral local HTTP challenge; upstream credentials are
// retrieved only for this profile and used in the standard SOCKS handshake.
export async function createProxyAuthBridge({ endpoint, readCredential, onFailure = () => {} }) {
  const username = randomBytes(16).toString('hex'), password = randomBytes(24).toString('hex');
  const expected = Buffer.from('Basic ' + Buffer.from(username + ':' + password).toString('base64'));
  const sockets = new Set();
  const track = socket => { sockets.add(socket); socket.once('close', () => sockets.delete(socket)); socket.on('error', () => {}); return socket; };
  const authorized = request => {
    const actual = Buffer.from(String(request.headers['proxy-authorization'] || ''));
    return actual.length === expected.length && timingSafeEqual(actual, expected);
  };
  async function connect(host, port) {
    const credential = await readCredential();
    const user = Buffer.from(credential?.username || ''), pass = Buffer.from(credential?.password || '');
    if (!user.length || !pass.length || user.length > 255 || pass.length > 255) throw failure();
    const upstream = track(net.connect({ host: endpoint.host.replace(/^\[|\]$/g, ''), port: endpoint.port }));
    upstream.setTimeout(10000, () => upstream.destroy(failure()));
    try {
      await once(upstream, 'connect');
      upstream.write(Buffer.from([5, 1, 2]));
      const greeting = await readBytes(upstream, 2);
      if (greeting[0] !== 5 || greeting[1] !== 2) throw failure();
      upstream.write(Buffer.concat([Buffer.from([1, user.length]), user, Buffer.from([pass.length]), pass]));
      const auth = await readBytes(upstream, 2);
      if (auth[0] !== 1 || auth[1] !== 0) throw failure();
      const destination = Buffer.from(host.replace(/^\[|\]$/g, ''));
      if (!destination.length || destination.length > 255 || !Number.isInteger(port) || port < 1 || port > 65535) throw failure();
      const suffix = Buffer.alloc(2); suffix.writeUInt16BE(port);
      upstream.write(Buffer.concat([Buffer.from([5, 1, 0, 3, destination.length]), destination, suffix]));
      const reply = await readBytes(upstream, 4);
      if (reply[0] !== 5 || reply[1] !== 0) throw failure();
      const length = reply[3] === 1 ? 4 : reply[3] === 4 ? 16 : reply[3] === 3 ? (await readBytes(upstream, 1))[0] : 0;
      if (!length) throw failure();
      await readBytes(upstream, length + 2);
      upstream.setTimeout(0);
      return upstream;
    } catch { upstream.destroy(); throw failure(); }
  }
  const server = http.createServer(async (request, response) => {
    if (!authorized(request)) { response.writeHead(407, { 'Proxy-Authenticate': 'Basic realm="local-profile"', Connection: 'close' }); response.end(); return; }
    try {
      const target = new URL(request.url);
      if (target.protocol !== 'http:' || target.username || target.password) throw failure();
      const socket = await connect(target.hostname, Number(target.port || 80));
      if (request.destroyed || response.destroyed) { socket.destroy(); return; }
      const agent = new http.Agent({ keepAlive: false });
      agent.createConnection = () => socket;
      const headers = { ...request.headers }; delete headers['proxy-authorization']; delete headers['proxy-connection'];
      const upstream = http.request({ host: target.hostname, port: Number(target.port || 80), method: request.method,
        path: target.pathname + target.search, headers, agent }, result => {
        response.writeHead(result.statusCode, result.headers); result.pipe(response); result.once('end', () => agent.destroy());
      });
      upstream.on('error', () => { onFailure(); response.destroy(); agent.destroy(); });
      request.pipe(upstream);
    } catch { onFailure(); response.writeHead(502); response.end('Proxy transport unavailable'); }
  });
  server.on('connection', track);
  server.on('connect', async (request, socket, head) => {
    if (!authorized(request)) { socket.end('HTTP/1.1 407 Proxy Authentication Required\r\nProxy-Authenticate: Basic realm="local-profile"\r\nConnection: close\r\n\r\n'); return; }
    try {
      const target = new URL('https://' + request.url);
      if (target.username || target.password || target.pathname !== '/') throw failure();
      const upstream = await connect(target.hostname, Number(target.port || 443));
      if (socket.destroyed) { upstream.destroy(); return; }
      socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      if (head.length) upstream.write(head);
      upstream.pipe(socket); socket.pipe(upstream);
      socket.once('close', () => upstream.destroy()); upstream.once('close', () => socket.destroy());
    } catch { onFailure(); socket.end('HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\n\r\n'); }
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  return { host: '127.0.0.1', port: server.address().port, username, password,
    close() { for (const socket of sockets) socket.destroy(); server.close(); },
    toJSON() { return { transport: 'local-proxy' }; } };
}
