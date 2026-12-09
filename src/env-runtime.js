import * as electron from 'electron';
import { sanitizeBrowserUserAgent } from './paths.js';
import { applyNetworkProxy, checkSessionEgress, toElectronProxyConfig, parseProxyEndpoint } from './network-proxy.js';
import { isValidSafeHttpUrl } from './module-schema.js';
import { createProxyAuthBridge } from './proxy-auth-bridge.js';

export function isLocalRuntimeUrl(raw) {
  try {
    const url = new URL(raw);
    return ['about:', 'data:', 'file:'].includes(url.protocol) ||
      (['http:', 'https:', 'ws:', 'wss:'].includes(url.protocol) && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname));
  } catch { return false; }
}

export class EnvironmentRuntime {
  async ensureSession() { throw new Error('Runtime session is not implemented'); }
  isFailClosedBlocked() { return false; }
}

export class LocalElectronRuntime extends EnvironmentRuntime {
  constructor({ sessionFactory = partition => electron.session.fromPartition(partition), appRef = null,
    secretVault = null, baseUserAgent = '', onSessionInit = () => {}, probeOptions = {} } = {}) {
    super();
    this.sessionFactory = sessionFactory; this.appRef = appRef; this.secretVault = secretVault;
    this.baseUserAgent = baseUserAgent; this.onSessionInit = onSessionInit; this.probeOptions = probeOptions;
    this.sessions = new Map(); this.loginAttempts = new WeakMap();
  }
  find(profileId) { return [...this.sessions.values()].find(row => row.profile.id === profileId); }
  isFailClosedBlocked(profileId) { return this.find(profileId)?.failClosedBlocked === true; }
  status(profileId) {
    const state = this.find(profileId);
    return { fail_closed_blocked: state?.failClosedBlocked === true, last_blocked_url: state?.lastBlockedUrl || null };
  }
  async ensureSession(profile) {
    let state = this.sessions.get(profile.partition);
    if (!state) {
      state = { profile, session: this.sessionFactory(profile.partition), failClosedBlocked: false, lastBlockedUrl: null, probeUrl: null };
      this.sessions.set(profile.partition, state);
      state.ready = this.initialize(state).catch(error => { this.sessions.delete(profile.partition); throw error; });
    }
    await state.ready;
    if (JSON.stringify(state.profile) !== JSON.stringify(profile)) await this.applyProxy(profile);
    return state.session;
  }
  async initialize(state) {
    const target = state.session;
    this.applyEnvironment(state);
    target.webRequest?.onBeforeSendHeaders?.((details, callback) => {
      const headers = { ...details.requestHeaders };
      const language = state.profile.env.accept_language || state.profile.env.locale;
      if (language) {
        for (const name of Object.keys(headers)) if (name.toLowerCase() === 'accept-language') delete headers[name];
        headers['Accept-Language'] = language;
      }
      callback({ requestHeaders: headers });
    });
    target.webRequest?.onBeforeRequest?.((details, callback) => {
      const blocked = state.failClosedBlocked && !isLocalRuntimeUrl(details.url) && details.url !== state.probeUrl;
      if (blocked) { try { const url = new URL(details.url); state.lastBlockedUrl = url.host + url.pathname; } catch {} }
      callback({ cancel: blocked });
    });
    target.webRequest?.onErrorOccurred?.(details => {
      if (state.profile.network.mode === 'fixed_servers' && state.profile.network.fail_closed &&
          /ERR_(?:PROXY|TUNNEL_CONNECTION_FAILED|SOCKS_CONNECTION_FAILED)/.test(details.error || '')) state.failClosedBlocked = true;
    });
    await this.setProxy(state, state.profile);
    await this.onSessionInit(target, state.profile);
  }
  applyEnvironment(state) {
    const { session: target, profile } = state;
    const ua = sanitizeBrowserUserAgent(this.baseUserAgent || target.getUserAgent?.() || '');
    if (ua) target.setUserAgent?.(ua, profile.env.accept_language || profile.env.locale || undefined);
    target.setWebRTCIPHandlingPolicy?.(profile.env.webrtc_policy || 'disable_non_proxied_udp');
  }
  async setProxy(state, profile) {
    const signature = JSON.stringify([toElectronProxyConfig(profile.network), profile.network.credential_ref]);
    const guard = profile.network.mode === 'fixed_servers' && profile.network.fail_closed;
    const changed = state.proxySignature !== signature || state.profile.network.fail_closed !== profile.network.fail_closed;
    state.profile = structuredClone(profile); this.applyEnvironment(state);
    if (!changed) return;
    state.failClosedBlocked = Boolean(guard);
    try {
      state.bridge?.close(); state.bridge = null;
      let network = profile.network;
      const endpoints = network.proxy_rules.split(/[;,]/).map(parseProxyEndpoint).filter(Boolean);
      if (network.mode === 'fixed_servers' && network.credential_ref && endpoints.some(row => row.scheme === 'socks5')) {
        const reference = 'vault://proxy/' + profile.id;
        if (endpoints.length !== 1 || network.credential_ref !== reference || !this.secretVault) throw new Error('Proxy credential scope invalid');
        state.bridge = await createProxyAuthBridge({ endpoint: endpoints[0],
          readCredential: () => {
            if (state.profile.network.credential_ref !== reference) throw new Error('Proxy credential scope changed');
            return this.secretVault.get(reference.slice('vault://'.length));
          }, onFailure: () => { if (state.profile.network.fail_closed) state.failClosedBlocked = true; } });
        network = { ...network, proxy_rules: `http://127.0.0.1:${state.bridge.port}` };
      }
      await applyNetworkProxy([state.session], network);
      state.proxySignature = signature;
      if (guard) await this.probe(state, this.probeOptions);
    } catch {
      if (guard) { state.failClosedBlocked = true; return; }
      throw Object.assign(new Error('Proxy configuration failed'), { code: 'PROXY_CONFIGURATION_FAILED' });
    }
  }
  async applyProxy(profile) {
    const state = this.sessions.get(profile.partition);
    if (!state) return this.ensureSession(profile);
    await this.setProxy(state, profile); return state.session;
  }
  async probe(state, options) {
    // One exact HTTPS probe may recover a blocked profile; redirects are rejected.
    if (state.probePromise) return state.probePromise;
    state.probeUrl = null;
    state.probePromise = (async () => {
      try {
        const result = await checkSessionEgress(state.session, {
          ...options,
          expectedCountry: state.profile.network.expected_country,
          fetchImpl: async (url, init) => {
            if (!isValidSafeHttpUrl(url)) throw new Error('EGRESS_PROBE_URL_INVALID');
            state.probeUrl = url;
            return options?.fetchImpl ? options.fetchImpl(url, init) : electron.net?.request ? this.fetchEgress(state, url, init) : state.session.fetch(url, init);
          },
        });
        if (state.profile.network.mode === 'fixed_servers' && state.profile.network.fail_closed) state.failClosedBlocked = !result.ok;
        return result;
      } finally { state.probeUrl = null; state.probePromise = null; }
    })();
    return state.probePromise;
  }
  async checkEgress(profile, options = {}) {
    await this.ensureSession(profile);
    return this.probe(this.sessions.get(profile.partition), { ...this.probeOptions, ...options });
  }
  fetchEgress(state, url, options) {
    // Main-process fetch has no WebContents identity at a login challenge.
    // A native request bound to this exact session supplies a scoped callback.
    return new Promise((resolve, reject) => {
      const request = electron.net.request({ url, session: state.session, method: 'GET',
        credentials: 'include', useSessionCookies: false, redirect: 'error' });
      const abort = () => { request.abort(); reject(new Error('Egress request canceled')); };
      options.signal?.addEventListener('abort', abort, { once: true });
      request.once('close', () => options.signal?.removeEventListener('abort', abort));
      request.on('login', (authInfo, callback) => {
        state.requestAuthAttempts ||= new WeakMap();
        const count = (state.requestAuthAttempts.get(request) || 0) + 1;
        state.requestAuthAttempts.set(request, count);
        void this.handleProxyLogin({ preventDefault() {} }, { session: state.session }, { url, firstAuthAttempt: count === 1 }, authInfo, callback);
      });
      request.on('response', response => {
        const chunks = []; let bytes = 0;
        response.on('data', chunk => { bytes += chunk.length; if (bytes > 65536) abort(); else chunks.push(chunk); });
        response.on('error', reject);
        response.on('end', () => resolve({ ok: response.statusCode >= 200 && response.statusCode < 300,
          json: async () => JSON.parse(Buffer.concat(chunks).toString()) }));
      });
      request.on('error', reject);
      if (options.signal?.aborted) abort(); else request.end();
    });
  }
  async handleProxyLogin(event, webContents, request, authInfo, callback) {
    if (!authInfo?.isProxy) return false;
    event.preventDefault();
    const state = [...this.sessions.values()].find(row => row.session === webContents?.session);
    const cancel = () => { callback(); return true; };
    if (!state || state.profile.network.mode !== 'fixed_servers') return cancel();
    if (state.bridge && authInfo.host === state.bridge.host && Number(authInfo.port) === state.bridge.port) {
      callback(state.bridge.username, state.bridge.password); return true;
    }
    const endpoints = state.profile.network.proxy_rules.split(/[;,]/).map(parseProxyEndpoint).filter(Boolean);
    const hostname = String(authInfo.host || '').replace(/^\[|\]$/g, '').toLowerCase();
    if (!endpoints.some(value => value.host.replace(/^\[|\]$/g, '').toLowerCase() === hostname && value.port === Number(authInfo.port))) return cancel();
    const reference = state.profile.network.credential_ref;
    if (!reference?.startsWith('vault://proxy/') || !this.secretVault) return cancel();
    // A profile may only consume its own credential namespace.
    if (reference !== 'vault://proxy/' + state.profile.id) return cancel();
    let attempts = this.loginAttempts.get(state.session);
    if (!attempts) { attempts = new Map(); this.loginAttempts.set(state.session, attempts); }
    const attemptKey = hostname + ':' + authInfo.port;
    const prior = request?.firstAuthAttempt ? null : attempts.get(attemptKey);
    const now = Date.now();
    const count = prior && now - prior.at < 30000 ? prior.count + 1 : 1;
    attempts.set(attemptKey, { at: now, count });
    if (count > 2) return cancel();
    try {
      const credential = await this.secretVault.get(reference.slice('vault://'.length));
      if (state.profile.network.credential_ref !== reference) return cancel();
      if (typeof credential?.username !== 'string' || typeof credential?.password !== 'string') return cancel();
      callback(credential.username, credential.password); return true;
    } catch { return cancel(); }
  }
  async applyTabCdpOverrides(webContents, profile) {
    // Electron exposes the effective per-page WebRTC setting on WebContents.
    webContents.setWebRTCIPHandlingPolicy?.(profile.env.webrtc_policy || 'disable_non_proxied_udp');
    if (!webContents.debugger?.isAttached()) return;
    const timezone = profile.env.timezone === 'auto' ? profile.egress_last_check?.timezone : profile.env.timezone;
    await webContents.debugger.sendCommand('Emulation.setTimezoneOverride', { timezoneId: timezone || '' }).catch(() => {});
    await webContents.debugger.sendCommand('Emulation.setLocaleOverride', { locale: profile.env.locale || '' }).catch(() => {});
    const size = { desktop: [1440, 900], compact: [1024, 768] }[profile.env.viewport_preset];
    const location = profile.env.geolocation_mode === 'auto' ? profile.egress_last_check : profile.env.geolocation_mode === 'manual' ? profile.env : null;
    if (location && Number.isFinite(location.latitude) && Number.isFinite(location.longitude) && Math.abs(location.latitude) <= 90 && Math.abs(location.longitude) <= 180)
      await webContents.debugger.sendCommand('Emulation.setGeolocationOverride', { latitude: location.latitude, longitude: location.longitude, accuracy: 150 }).catch(() => {});
    else await webContents.debugger.sendCommand('Emulation.clearGeolocationOverride').catch(() => {});
    await webContents.debugger.sendCommand('Emulation.setEmulatedMedia', { features: ['light','dark'].includes(profile.env.color_scheme) ? [{ name: 'prefers-color-scheme', value: profile.env.color_scheme }] : [] }).catch(() => {});
    if (size || profile.env.dpr) await webContents.debugger.sendCommand('Emulation.setDeviceMetricsOverride', { width: size?.[0] || 0, height: size?.[1] || 0, deviceScaleFactor: profile.env.dpr || 1, mobile: false }).catch(() => {});
    else await webContents.debugger.sendCommand('Emulation.clearDeviceMetricsOverride').catch(() => {});
  }
  async resetProxyAuth(profileId) {
    const state = this.find(profileId);
    if (state) { this.loginAttempts.delete(state.session); await state.session.closeAllConnections?.(); }
  }
  close() { for (const state of this.sessions.values()) state.bridge?.close(); }
}
