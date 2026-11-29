#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

const PLUGIN_VERSION = '1.2.1';
const CLIENT_NAME = 'antigravity-plugin';
const RELEASES_URL = 'https://github.com/thitrang20160-cell/va-commerce-browser/releases';
const here = path.dirname(fileURLToPath(import.meta.url));
const fallbackTools = JSON.parse(fs.readFileSync(path.join(here, 'oss-tools.json'), 'utf8'));

export function systemAppDataDir(platform = process.platform, env = process.env, home = os.homedir()) {
  if (platform === 'win32') return env.APPDATA || path.join(home, 'AppData', 'Roaming');
  if (platform === 'darwin') return path.join(home, 'Library', 'Application Support');
  return env.XDG_CONFIG_HOME || path.join(home, '.config');
}

export function candidateRuntimePaths({ env = process.env, platform = process.platform, home = os.homedir() } = {}) {
  const dirs = [];
  if (env.VA_BROWSER_DATA_DIR && path.isAbsolute(env.VA_BROWSER_DATA_DIR)) {
    dirs.push(env.VA_BROWSER_DATA_DIR);
  }
  const appData = systemAppDataDir(platform, env, home);
  dirs.push(path.join(appData, 'VA Commerce Browser OSS'));
  dirs.push(path.join(appData, 'VaMoon Browser'));
  return [...new Set(dirs)].map(dir => path.join(dir, 'runtime.json'));
}

export function parseLoopbackRuntime(raw) {
  const data = JSON.parse(raw);
  if (!data || typeof data.endpoint !== 'string' || typeof data.token !== 'string' || !data.token) {
    throw new Error('INVALID_RUNTIME');
  }
  const url = new URL(data.endpoint);
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || !url.port) {
    throw new Error('INVALID_LOOPBACK_ENDPOINT');
  }
  return { endpoint: url.origin, token: data.token };
}

export async function discoverLiveRuntime(options = {}) {
  const paths = candidateRuntimePaths(options);
  const fetchImpl = options.fetchImpl || fetch;
  for (const runtimeFile of paths) {
    try {
      if (!fs.existsSync(runtimeFile)) continue;
      const runtime = parseLoopbackRuntime(fs.readFileSync(runtimeFile, 'utf8'));
      const res = await fetchImpl(runtime.endpoint + '/health', {
        signal: AbortSignal.timeout(options.healthTimeoutMs || 1000),
      });
      if (!res.ok) continue;
      const health = await res.json();
      if (health?.app === 'vamoon-browser') {
        return { ...runtime, health, runtimeFile };
      }
    } catch {}
  }
  return null;
}

async function parseMcpHttpResponse(res) {
  const contentType = res.headers.get('content-type') || '';
  const raw = await res.text();
  if (!raw.trim()) return null;
  if (contentType.includes('text/event-stream')) {
    const lines = raw.split(/\r?\n/);
    let lastJson = null;
    for (const line of lines) {
      if (line.startsWith('data:')) {
        const payload = line.slice(5).trim();
        if (payload) {
          try { lastJson = JSON.parse(payload); } catch {}
        }
      }
    }
    return lastJson;
  }
  return JSON.parse(raw);
}

export async function forwardToLiveMcp(runtime, message, { timeoutMs = 60000, fetchImpl = fetch } = {}) {
  const res = await fetchImpl(runtime.endpoint + '/mcp', {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + runtime.token,
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      'X-Agent-Client': CLIENT_NAME,
    },
    body: JSON.stringify(message),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const body = await parseMcpHttpResponse(res);
  if (!res.ok) {
    const detail = body?.error?.message || body?.message || body?.error || ('HTTP ' + res.status);
    throw new Error(String(detail));
  }
  return body;
}

export async function handleJsonRpcMessage(message, options = {}) {
  if (!message || typeof message !== 'object' || message.jsonrpc !== '2.0' || typeof message.method !== 'string') {
    return {
      jsonrpc: '2.0',
      id: message?.id ?? null,
      error: { code: -32600, message: 'Invalid Request' },
    };
  }

  const isNotification = !Object.prototype.hasOwnProperty.call(message, 'id');
  const id = message.id;

  if (isNotification) {
    return null;
  }

  if (message.method === 'ping') {
    return { jsonrpc: '2.0', id, result: {} };
  }

  if (message.method === 'initialize') {
    const runtime = await discoverLiveRuntime({ ...options, healthTimeoutMs: 800 });
    if (runtime) {
      try {
        const live = await forwardToLiveMcp(runtime, message, { ...options, timeoutMs: 3000 });
        if (live && live.result) return { ...live, id };
      } catch {}
    }
    return {
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: message.params?.protocolVersion || '2025-03-26',
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'va-commerce-browser', version: PLUGIN_VERSION },
      },
    };
  }

  if (message.method === 'tools/list') {
    const runtime = await discoverLiveRuntime({ ...options, healthTimeoutMs: 1000 });
    if (runtime) {
      try {
        const live = await forwardToLiveMcp(runtime, message, { ...options, timeoutMs: 4000 });
        if (live && live.result && Array.isArray(live.result.tools)) return { ...live, id };
      } catch {}
    }
    return { jsonrpc: '2.0', id, result: { tools: fallbackTools } };
  }

  if (message.method === 'tools/call') {
    const runtime = await discoverLiveRuntime(options);
    if (!runtime) {
      return {
        jsonrpc: '2.0',
        id,
        result: {
          isError: true,
          content: [
            {
              type: 'text',
              text:
                'VA Commerce Browser is not running on this machine. Launch VA Commerce Browser (or download the latest release at ' +
                RELEASES_URL +
                ') and retry. If you use a custom profile folder, set VA_BROWSER_DATA_DIR.',
            },
          ],
        },
      };
    }
    try {
      // Never auto-replay a failed tool call; return any transport error directly.
      const live = await forwardToLiveMcp(runtime, message, { ...options, timeoutMs: 60000 });
      if (live) return { ...live, id };
      throw new Error('Empty MCP response from VA Commerce Browser');
    } catch (error) {
      return {
        jsonrpc: '2.0',
        id,
        result: {
          isError: true,
          content: [{ type: 'text', text: 'VA Commerce Browser request failed: ' + error.message }],
        },
      };
    }
  }

  const runtime = await discoverLiveRuntime({ ...options, healthTimeoutMs: 800 });
  if (runtime) {
    try {
      const live = await forwardToLiveMcp(runtime, message, { ...options, timeoutMs: 10000 });
      if (live) return { ...live, id };
    } catch {}
  }
  return {
    jsonrpc: '2.0',
    id,
    error: { code: -32601, message: 'Method not found: ' + message.method },
  };
}

function send(msg) {
  if (msg) process.stdout.write(JSON.stringify(msg) + '\n');
}

const isEntrypoint = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isEntrypoint) {
  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  rl.on('line', line => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let parsed;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
      return;
    }
    void handleJsonRpcMessage(parsed)
      .then(send)
      .catch(error => {
        if (parsed && Object.prototype.hasOwnProperty.call(parsed, 'id')) {
          send({ jsonrpc: '2.0', id: parsed.id, error: { code: -32603, message: error.message } });
        }
      });
  });
}
