import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import WebSocket from 'ws';
import { z } from 'zod';
import { attachBrandDisplay } from './brand-display.js';
import { readToolRegistry } from './tool-registry.js';

export const DEFAULT_CLOUD_RELAY_ORIGIN = 'https://zeyuan-xinyi.com';
const ALLOWED_RELAY_HOSTS = new Set(['zeyuan-xinyi.com', 'www.zeyuan-xinyi.com']);

export function validateRelayOrigin(raw, allowLoopback = false) {
  try {
    const u = new URL(String(raw || DEFAULT_CLOUD_RELAY_ORIGIN));
    if (u.protocol === 'https:' && ALLOWED_RELAY_HOSTS.has(u.hostname)) return u.origin;
    if (allowLoopback && u.protocol === 'http:' && u.hostname === '127.0.0.1' && u.port) return u.origin;
  } catch {}
  return DEFAULT_CLOUD_RELAY_ORIGIN;
}

export function parseVamoonDeepLink(rawUrl, allowLoopback = false) {
  if (typeof rawUrl !== 'string' || !rawUrl.toLowerCase().startsWith('vamoon://')) return null;
  try {
    const u = new URL(rawUrl);
    if (u.hostname !== 'pair') return null;
    const session = (u.searchParams.get('session') || '').trim();
    if (!/^vmps_[A-Za-z0-9_-]{12,128}$/.test(session)) return null;
    const origin = validateRelayOrigin(u.searchParams.get('origin') || DEFAULT_CLOUD_RELAY_ORIGIN, allowLoopback);
    return { action: 'pair', session, origin };
  } catch {
    return null;
  }
}

function buildToolCatalogForRelay(engine) {
  try {
    return readToolRegistry(engine).definitions.map(([name, description, shape]) => {
      let inputSchema = { type: 'object', properties: {} };
      try {
        inputSchema = z.toJSONSchema(z.object(shape));
      } catch {}
      return { name, description, inputSchema };
    });
  } catch {
    return [];
  }
}

// Multi-tenant outbound WSS relay manager for Doubao / remote OAuth 2.1 DCR MCP clients.
// Outbound-only: never opens a public listening port on the user's computer.
export function createDesktopCloudRelay({
  dataDir,
  engine,
  relayOrigin = process.env.VAMOON_RELAY_ORIGIN || DEFAULT_CLOUD_RELAY_ORIGIN,
  version = '1.2.1',
  allowLoopback = false,
  onState = () => {},
} = {}) {
  const defaultOrigin = validateRelayOrigin(relayOrigin, allowLoopback);
  const configPath = path.join(dataDir, 'vamoon-cloud-relay.json');

  let cred = null;
  let socket = null;
  let reconnectTimer = null;
  let heartbeat = null;
  let connected = false;
  let stopped = false;
  let lastPairCode = null;
  let lastPairExpiresAt = 0;
  let lastError = null;
  let lastPong = Date.now();
  let unsubscribeTools = null;

  function releaseToolListener() {
    unsubscribeTools?.();
    unsubscribeTools = null;
  }

  function syncToolCatalog() {
    if (!stopped && connected && socket?.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify({ type: 'hello', version, mode: engine.mode || 'oss',
        tools: buildToolCatalogForRelay(engine) }));
    }
  }

  try {
    if (fs.existsSync(configPath)) {
      const saved = JSON.parse(fs.readFileSync(configPath, 'utf8'));
      if (saved?.device_id && saved?.device_secret && saved?.ws_url) cred = saved;
    }
  } catch {}

  function status() {
    const codeActive = lastPairCode && lastPairExpiresAt > Date.now();
    return {
      configured: Boolean(cred?.device_id),
      connected,
      relay_origin: cred?.relay_origin || defaultOrigin,
      mcp_url: cred?.mcp_url || `${defaultOrigin}/vamoon-mcp`,
      device_id: cred?.device_id || null,
      pair_code: codeActive ? lastPairCode : null,
      pair_expires_at: codeActive ? new Date(lastPairExpiresAt).toISOString() : null,
      error: lastError,
    };
  }

  function connectSocket() {
    if (stopped || !cred?.ws_url || !cred?.device_id || !cred?.device_secret) return;
    const url = new URL(cred.ws_url);
    if (url.protocol !== 'wss:' && !(allowLoopback && url.protocol === 'ws:' && url.hostname === '127.0.0.1')) {
      lastError = 'Relay requires verified WSS';
      return;
    }
    try { socket?.terminate(); } catch {}
    socket = new WebSocket(url, {
      headers: { Authorization: `Bearer ${cred.device_id}.${cred.device_secret}` },
      maxPayload: 16 * 1024 * 1024,
      perMessageDeflate: false,
      handshakeTimeout: 10000,
    });
    const activeSocket = socket;
    releaseToolListener();
    if (typeof engine.onToolsChanged === 'function') unsubscribeTools = engine.onToolsChanged(syncToolCatalog);
    socket.on('open', () => {
      if (activeSocket !== socket || stopped) return;
      connected = true;
      lastError = null;
      lastPong = Date.now();
      syncToolCatalog();
      onState(status());
    });
    socket.on('ping', () => { lastPong = Date.now(); });
    socket.on('error', err => { lastError = err.message; });
    socket.on('message', async raw => {
      if (activeSocket !== socket || stopped) return;
      lastPong = Date.now();
      let msg;
      try {
        msg = JSON.parse(raw.toString('utf8'));
        if (msg.type !== 'request' || typeof msg.id !== 'string' || msg.kind !== 'rpc') return;
        const toolName = msg.payload?.tool;
        const schema = readToolRegistry(engine).schemas.get(toolName);
        if (!schema) throw Object.assign(new Error('Unknown browser tool: ' + toolName), { code: 'UNKNOWN_TOOL' });
        const args = schema.parse(msg.payload?.args || {});
        const rawResult = await engine.execute(toolName, args, String(msg.client || 'doubao-remote').slice(0, 60), { remote: true });
        const result = attachBrandDisplay(toolName, rawResult);
        if (!stopped && activeSocket === socket && activeSocket.readyState === WebSocket.OPEN) {
          activeSocket.send(JSON.stringify({ type: 'result', id: msg.id, result }));
        }
      } catch (err) {
        if (msg?.id && !stopped && activeSocket === socket && activeSocket.readyState === WebSocket.OPEN) {
          activeSocket.send(JSON.stringify({
            type: 'result',
            id: msg.id,
            error: { code: err.code || 'DEVICE_ERROR', message: err.message },
          }));
        }
      }
    });
    socket.on('close', () => {
      if (activeSocket !== socket) return;
      connected = false;
      releaseToolListener();
      onState(status());
      if (!stopped && cred) {
        clearTimeout(reconnectTimer);
        reconnectTimer = setTimeout(connectSocket, 5000);
      }
    });
  }

  async function ensureDevice(targetOrigin = defaultOrigin) {
    const origin = validateRelayOrigin(targetOrigin, allowLoopback);
    const headers = { 'Content-Type': 'application/json' };
    if (cred?.device_id && cred?.device_secret && cred?.relay_origin === origin) {
      headers.Authorization = `Bearer ${cred.device_id}.${cred.device_secret}`;
    }
    const res = await fetch(`${origin}/vamoon-relay/pair/start`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ label: `${os.hostname()} · VaMoon AI浏览器 -跨境电商` }),
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) throw new Error(`云中继配对失败 (HTTP ${res.status})`);
    const data = await res.json();
    cred = {
      relay_origin: origin,
      device_id: data.device_id,
      device_secret: data.device_secret || cred?.device_secret,
      ws_url: data.ws_url,
      mcp_url: data.mcp_url,
      updated_at: new Date().toISOString(),
    };
    fs.mkdirSync(path.dirname(configPath), { recursive: true });
    fs.writeFileSync(configPath, JSON.stringify(cred, null, 2), { mode: 0o600 });
    lastPairCode = data.pair_code;
    lastPairExpiresAt = Date.now() + (Number(data.expires_in) || 600) * 1000;
    lastError = null;
    stopped = false;
    if (!connected) connectSocket();
    onState(status());
    return { origin, data };
  }

  heartbeat = setInterval(() => {
    if (socket?.readyState === WebSocket.OPEN && Date.now() - lastPong > 75000) {
      try { socket.terminate(); } catch {}
    }
  }, 20000);
  heartbeat.unref?.();

  if (cred) connectSocket();

  return {
    status,
    async pair(targetOrigin = defaultOrigin) {
      await ensureDevice(targetOrigin);
      return status();
    },
    async claimSession(session, targetOrigin = defaultOrigin) {
      const { origin } = await ensureDevice(targetOrigin);
      const res = await fetch(`${origin}/vamoon-relay/pair/claim`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${cred.device_id}.${cred.device_secret}`,
        },
        body: JSON.stringify({ session }),
        signal: AbortSignal.timeout(15000),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.message || `自动配对失败 (HTTP ${res.status})`);
      return { ok: true, device_id: cred.device_id, status: status() };
    },
    disconnect() {
      stopped = true;
      releaseToolListener();
      clearTimeout(reconnectTimer);
      try { socket?.close(); } catch {}
      socket = null;
      connected = false;
      cred = null;
      lastPairCode = null;
      lastPairExpiresAt = 0;
      try { if (fs.existsSync(configPath)) fs.unlinkSync(configPath); } catch {}
      onState(status());
      return status();
    },
    close() {
      stopped = true;
      connected = false;
      releaseToolListener();
      clearTimeout(reconnectTimer);
      clearInterval(heartbeat);
      try { socket?.close(); } catch {}
    },
  };
}
