import { renderProfilePreflightHtml } from './profile-preflight.js';
import * as electron from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { resolveManagedExport } from './export-actions.js';

export const SURFACE_CSP = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:; connect-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
export const MAX_SURFACE_HTML_BYTES = 256 * 1024;
export const MAX_SURFACE_INPUT_BYTES = 64 * 1024;
const fault = code => Object.assign(new Error(code), { code });
const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[char]));
const label = value => String(value ?? '').replace(/[\x00-\x1f\x7f]/g, ' ').slice(0, 200);
export function parseSurfaceInput(encoded) {
  if (typeof encoded !== 'string' || Buffer.byteLength(encoded) > MAX_SURFACE_INPUT_BYTES) throw fault('SURFACE_INPUT_INVALID');
  try { return JSON.parse(encoded); } catch { throw fault('SURFACE_INPUT_INVALID'); }
}

export function sanitizeSurfaceSvg(raw) {
  if (typeof raw !== 'string' || raw.length > 512000 || /<!DOCTYPE|<!ENTITY|[\x00-\x08]/i.test(raw)) throw fault('SURFACE_SVG_INVALID');
  const names = ['svg','g','path','rect','circle','ellipse','line','polyline','polygon','text','tspan','defs','linearGradient','radialGradient','stop','clipPath','mask','title','desc','use'];
  const allowed = new Map(names.map(name => [name.toLowerCase(), name]));
  const stack = []; let output = '', cursor = 0, roots = 0;
  const tokens = /<!--[\s\S]*?-->|<\?[^>]*\?>|<\s*(\/?)\s*([a-zA-Z][a-zA-Z0-9:-]*)([^<>]*)>/g;
  for (const token of raw.matchAll(tokens)) {
    const active = stack.length && stack.every(row => row.allowed);
    if (active) output += escape(raw.slice(cursor, token.index));
    cursor = token.index + token[0].length;
    if (!token[2]) continue;
    const name = token[2].toLowerCase(), canonical = allowed.get(name);
    if (token[1]) {
      const current = stack.pop(); if (!current || current.name !== name) throw fault('SURFACE_SVG_INVALID');
      if (current.allowed && stack.every(row => row.allowed)) output += `</${current.canonical}>`;
      continue;
    }
    if (!stack.length && (name !== 'svg' || ++roots !== 1)) throw fault('SURFACE_SVG_INVALID');
    const visible = Boolean(canonical) && stack.every(row => row.allowed);
    const selfClosing = /\/\s*$/.test(token[3]);
    if (visible) {
      let attributes = name === 'svg' ? ' xmlns="http://www.w3.org/2000/svg"' : '';
      for (const attr of token[3].matchAll(/([a-zA-Z][\w:-]*)\s*=\s*(["'])(.*?)\2/g)) {
        const key = attr[1].toLowerCase(), value = attr[3]; let safe = false;
        if (['id','class'].includes(key)) safe = /^[\w -]{1,100}$/.test(value);
        else if (key === 'href' || key === 'xlink:href') safe = /^#[a-zA-Z][\w-]*$/.test(value);
        else if (['fill','stroke','stop-color','clip-path','mask'].includes(key)) safe = /^(?:none|transparent|currentColor|#[a-fA-F0-9]{3,8}|[a-zA-Z]{1,20}|url\(#[a-zA-Z][\w-]*\))$/.test(value);
        else if (key === 'd') safe = /^[MmZzLlHhVvCcSsQqTtAa0-9eE .,+-]+$/.test(value);
        else if (key === 'transform') safe = /^(?:(?:matrix|translate|scale|rotate|skewX|skewY)\([\d .,+eE-]+\)\s*)+$/.test(value);
        else if (['x','y','x1','x2','y1','y2','cx','cy','r','rx','ry','width','height','viewbox','points','opacity','fill-opacity','stroke-opacity','stroke-width','font-size','offset'].includes(key)) safe = /^[0-9eE .,%+-]+$/.test(value);
        if (safe) attributes += ` ${key === 'viewbox' ? 'viewBox' : key === 'xlink:href' ? 'href' : key}="${escape(value)}"`;
      }
      output += `<${canonical}${attributes}${selfClosing ? '/>' : '>'}`;
    }
    if (!selfClosing) stack.push({ name, canonical, allowed: visible });
  }
  if (stack.length || roots !== 1 || raw.slice(cursor).trim()) throw fault('SURFACE_SVG_INVALID');
  return output;
}

function documentHtml(content, title, csp, theme) {
  // frame-ancestors is supplied by the data protocol response header, not meta.
  const metaPolicy = csp.replace(/; frame-ancestors 'none'/, '');
  return `<!doctype html><html lang="en" data-theme="${theme === 'light' ? 'light' : 'dark'}"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${escape(metaPolicy)}"><title>${escape(title)}</title><style>html{color-scheme:dark;background:#20201e;color:#efede7;font:15px system-ui}html[data-theme=light]{color-scheme:light;background:#f8f7f4;color:#292925}body{margin:24px;overflow-wrap:anywhere}pre{white-space:pre-wrap}table{border-collapse:collapse;width:100%}td,th{padding:10px;border:1px solid #8886;text-align:left}img,svg{max-width:100%;height:auto}progress{width:100%}.node{border:1px solid #8886;border-radius:10px;padding:14px;margin:12px 0}.added{background:#32875b44}.removed{background:#c2505044}</style></head><body>${content}</body></html>`;
}

export class SurfaceRegistry {
  constructor({ viewFactory = options => new electron.WebContentsView(options), sessionFactory = partition => electron.session.fromPartition(partition),
    preloadPath = fileURLToPath(new URL('./surface-preload.cjs', import.meta.url)), managedRoots = [], onChange = () => {}, theme = () => 'dark' } = {}) {
    this.viewFactory = viewFactory; this.sessionFactory = sessionFactory; this.preloadPath = preloadPath;
    this.managedRoots = managedRoots; this.onChange = onChange; this.theme = theme; this.rows = new Map(); this.renderers = new Map();
    this.registerRenderer('profile_preflight', { label: 'Environment preflight', render: data => renderProfilePreflightHtml(data.report || data, data.locale) });
    this.registerRenderer('text', { label: 'Text', render: data => `<pre>${escape(typeof data === 'string' ? data : data?.text ?? JSON.stringify(data, null, 2))}</pre>` });
    this.registerRenderer('markdown', { label: 'Markdown', render: data => escape(typeof data === 'string' ? data : data?.text || '')
      .split('\n').map(line => /^#{1,3} /.test(line) ? `<h3>${line.replace(/^#{1,3} /, '')}</h3>` : `<p>${line.replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>').replace(/`([^`]+)`/g, '<code>$1</code>')}</p>`).join('') });
    this.registerRenderer('table', { label: 'Table', render: data => {
      const columns = (data?.columns || []).slice(0, 50), rows = (data?.rows || []).slice(0, 200);
      return `<table><thead><tr>${columns.map(value => `<th>${escape(value)}</th>`).join('')}</tr></thead><tbody>${rows.map(row => `<tr>${columns.map((key, index) => `<td>${escape(Array.isArray(row) ? row[index] : row?.[key])}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
    } });
    this.registerRenderer('diff', { label: 'Diff', render: data => `<pre>${String(typeof data === 'string' ? data : data?.text || '').split('\n').map(line => `<div class="${line.startsWith('+') ? 'added' : line.startsWith('-') ? 'removed' : ''}">${escape(line)}</div>`).join('')}</pre>` });
    this.registerRenderer('svg', { label: 'SVG', render: data => sanitizeSurfaceSvg(typeof data === 'string' ? data : data?.svg) });
    this.registerRenderer('image', { label: 'Image', render: data => {
      let source = typeof data === 'string' ? data : data?.src;
      if (data?.path) {
        const file = resolveManagedExport(data.path, { roots: typeof this.managedRoots === 'function' ? this.managedRoots() : this.managedRoots });
        const extension = path.extname(file).slice(1).toLowerCase();
        if (!['png','jpg','jpeg','webp','gif'].includes(extension) || fs.statSync(file).size > 6 * 1024 * 1024) throw fault('SURFACE_IMAGE_INVALID');
        source = `data:image/${extension === 'jpg' ? 'jpeg' : extension};base64,${fs.readFileSync(file).toString('base64')}`;
      }
      if (typeof source !== 'string' || source.length > 8 * 1024 * 1024 || !/^data:image\/(?:png|jpeg|webp|gif);base64,[a-zA-Z0-9+/]+={0,2}$/.test(source)) throw fault('SURFACE_IMAGE_INVALID');
      return `<img alt="${escape(data?.alt || '')}" src="${escape(source)}">`;
    } });
    this.registerRenderer('workflow', { label: 'Workflow', render: data => `<h1>${escape(data?.title)}</h1><p>${escape(data?.status)}</p><progress max="100" value="${Math.max(0, Math.min(100, Number(data?.progress) || 0))}"></progress>${(data?.stages || []).slice(0, 100).map(row => `<section class="node"><strong>${escape(row.label || row.id)}</strong><p>${escape(row.status)}</p><p>${escape(row.note)}</p></section>`).join('')}<p>${escape(typeof data?.gate === 'object' ? JSON.stringify(data.gate) : data?.gate || '')}</p>` });
  }
  setAppearance(locale, theme) {
    const signature = locale + ':' + theme; if (this.appearance === signature) return; this.appearance = signature;
    for (const row of this.rows.values()) if (row.type !== 'web' && !row.view.webContents.isDestroyed()) {
      if (row.renderer === 'profile_preflight' && row.renderData) {
        void this.update(row.id, { data: { ...row.renderData, locale } }).catch(() => {}); continue;
      }
      row.view.webContents.executeJavaScript(`document.documentElement.dataset.theme=${JSON.stringify(theme)};document.documentElement.lang=${JSON.stringify(locale)}`).catch(() => {});
    }
  }
  registerRenderer(name, handler) {
    if (!/^[a-z][a-z0-9_-]{0,49}$/.test(name) || !handler || typeof handler.render !== 'function' || this.renderers.has(name)) throw fault('SURFACE_RENDERER_INVALID');
    this.renderers.set(name, { label: label(handler.label || name), render: handler.render, allowScripts: handler.allowScripts === true });
  }
  listRenderers() { return [...this.renderers].map(([name, value]) => ({ name, label: value.label })); }
  getRenderer(name) { return this.renderers.get(name) || null; }
  require(id) { const row = this.rows.get(id); if (!row) throw fault('SURFACE_NOT_FOUND'); return row; }
  describe(row) {
    const { id, type, title, profile_id, created_at, updated_at, created_by, placement, detached, input_seq, renderer } = row;
    return { id, type, title, profile_id, created_at, updated_at, created_by, placement, detached, input_seq, renderer, human_takeover: Boolean(row.humanTakeover) };
  }
  list() { return [...this.rows.values()].map(row => this.describe(row)); }
  registerWeb(tab) {
    if (this.rows.has(tab.id)) return;
    const now = new Date().toISOString();
    this.rows.set(tab.id, { id: tab.id, type: 'web', title: '', profile_id: tab.profileId || 'default', created_at: now,
      updated_at: now, created_by: 'browser', placement: 'tab', detached: false, input_seq: 0, events: [], waiters: new Set(), view: tab.view });
  }
  content(row, request) {
    let content, allowScripts = row.type === 'app';
    if (row.type === 'app') {
      if (typeof request.html !== 'string' || Buffer.byteLength(request.html) > MAX_SURFACE_HTML_BYTES) throw fault('SURFACE_HTML_INVALID');
      content = request.html;
    } else {
      const renderer = this.getRenderer(row.type === 'workflow' ? 'workflow' : request.renderer || row.renderer || 'text');
      if (!renderer) throw fault('SURFACE_RENDERER_NOT_FOUND');
      allowScripts = renderer.allowScripts === true;
      try { content = renderer.render(request.data, row.title); }
      catch(error) { throw error.code ? error : fault('SURFACE_DATA_INVALID'); }
    }
    if (typeof content !== 'string') throw fault('SURFACE_DATA_INVALID');
    const csp = allowScripts ? SURFACE_CSP : SURFACE_CSP.replace("script-src 'unsafe-inline'", "script-src 'none'");
    row.renderData = request.data; row.csp = csp; return documentHtml(content, row.title, csp, this.theme());
  }
  async open(request, client = 'agent') {
    if (!['app','viewer','workflow'].includes(request.type)) throw fault('SURFACE_TYPE_UNSUPPORTED');
    if (this.rows.size >= 64) throw fault('SURFACE_LIMIT_REACHED');
    const now = new Date().toISOString(), id = randomUUID();
    const row = { id, type: request.type, title: label(request.title || request.type), profile_id: request.profile_id || 'default',
      created_at: now, updated_at: now, created_by: client, placement: request.placement || 'tab', detached: false,
      input_seq: 0, events: [], waiters: new Set(), renderer: request.renderer || (request.type === 'workflow' ? 'workflow' : 'text') };
    const document = this.content(row, request);
    const partition = 'temp:surface_' + id, session = this.sessionFactory(partition);
    // Deny network paths that do not pass through webRequest, including peer traffic.
    await session.setProxy({ mode: 'fixed_servers', proxyRules: 'http://127.0.0.1:9', proxyBypassRules: '<-loopback>' });
    session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
    session.setPermissionCheckHandler(() => false);
    row.url = 'data:text/html;base64,' + Buffer.from(document).toString('base64');
    // Serve the in-memory data document with a real CSP response header.
    await session.protocol.handle('data', req => {
      if (req.url === row.url) return new Response(row.document, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': row.csp } });
      const match = /^data:(image\/(?:png|jpeg|webp|gif));base64,([a-zA-Z0-9+/=]+)$/.exec(req.url);
      return match ? new Response(Buffer.from(match[2], 'base64'), { headers: { 'Content-Type': match[1] } }) : new Response('', { status: 403 });
    });
    row.document = document; row.session = session;
    session.webRequest.onBeforeRequest((details, callback) => callback({ cancel: !/^(data:|about:)/.test(details.url) }));
    const view = this.viewFactory({ webPreferences: { partition, preload: this.preloadPath,
      sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true, backgroundThrottling: false } });
    row.view = view; this.rows.set(id, row);
    const contents = view.webContents;
    contents.setWebRTCIPHandlingPolicy('disable_non_proxied_udp');
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));
    contents.on('will-navigate', event => event.preventDefault());
    contents.on('will-redirect', event => event.preventDefault());
    contents.once('destroyed', () => this.remove(id, false));
    try { await contents.loadURL(row.url); } catch (error) { this.remove(id); throw error; }
    this.onChange(); return this.describe(row);
  }
  async update(id, request) {
    const row = this.require(id);
    if (row.type === 'web') throw fault('SURFACE_TYPE_UNSUPPORTED');
    const next = { ...row, title: request.title !== undefined ? label(request.title) : row.title, renderer: request.renderer || row.renderer };
    if (row.type === 'app' && request.html === undefined) row.view.webContents.send('surface-update', request.data ?? null);
    else {
      const document = this.content(next, request); row.document = document; row.csp = next.csp; row.renderData = next.renderData;
      row.url = 'data:text/html;base64,' + Buffer.from(document).toString('base64'); await row.view.webContents.loadURL(row.url);
    }
    row.title = next.title; row.renderer = next.renderer;
    row.updated_at = new Date().toISOString(); this.onChange(); return this.describe(row);
  }
  submit(event, encoded) {
    const row = [...this.rows.values()].find(value => value.view.webContents === event.sender);
    if (!row || row.type !== 'app' || (event.senderFrame && event.senderFrame !== event.sender.mainFrame)) throw fault('SURFACE_SENDER_DENIED');
    const payload = parseSurfaceInput(encoded);
    const item = { seq: ++row.input_seq, at: new Date().toISOString(), payload };
    row.events = [...row.events, item].slice(-50);
    for (const wake of [...row.waiters]) wake();
    this.onChange(); return { accepted: true, seq: item.seq };
  }
  info(event) {
    const row = [...this.rows.values()].find(value => value.view.webContents === event.sender);
    if (!row || (event.senderFrame && event.senderFrame !== event.sender.mainFrame)) throw fault('SURFACE_SENDER_DENIED');
    return this.describe(row);
  }
  waitInput(id, { afterSeq = 0, timeoutMs = 10000 } = {}) {
    const row = this.require(id);
    if (!Number.isSafeInteger(afterSeq) || afterSeq < 0) throw fault('SURFACE_INPUT_INVALID');
    return new Promise(resolve => {
      let timer;
      const finish = value => { clearTimeout(timer); row.waiters.delete(check); resolve(value); };
      const check = () => {
        const event = row.events.find(value => value.seq > afterSeq);
        if (event) finish({ matched: true, event: structuredClone(event), next_seq: event.seq });
        else if (!this.rows.has(id)) finish({ matched: false, next_seq: row.input_seq });
      };
      row.waiters.add(check); timer = setTimeout(() => finish({ matched: false, next_seq: row.input_seq }), Math.max(1, Math.min(30000, Number(timeoutMs) || 10000))); check();
    });
  }
  remove(id, destroy = true) {
    const row = this.rows.get(id); if (!row) return;
    this.rows.delete(id); for (const wake of [...row.waiters]) wake();
    if (row.type !== 'web') { try { row.session?.protocol.unhandle?.('data'); } catch {} }
    if (destroy && row.type !== 'web' && !row.view.webContents.isDestroyed()) row.view.webContents.close();
    this.onChange();
  }
  close() { for (const id of [...this.rows.keys()]) this.remove(id); }
}
