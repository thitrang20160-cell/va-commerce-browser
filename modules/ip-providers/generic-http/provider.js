const fault = code => Object.assign(new Error(code), { code });
export function get(obj, key) {
  if (typeof key !== 'string' || !key || key.split('.').some(p => ['__proto__','constructor','prototype'].includes(p))) return undefined;
  return key.split('.').reduce((v,p) => v && typeof v === 'object' && Object.hasOwn(v,p) ? v[p] : undefined, obj);
}
export function expiryIso(raw) {
  if (raw == null || raw === '') return null;
  const n = typeof raw === 'number' || /^\d+(?:\.\d+)?$/.test(raw) ? Number(raw) : NaN;
  const ms = Number.isFinite(n) ? n < 1e12 ? n * 1000 : n : Date.parse(raw);
  if (!Number.isFinite(ms) || ms < 0 || ms > 8640000000000000) throw fault('PROVIDER_RESPONSE_INVALID');
  return new Date(ms).toISOString();
}
export const defaults = {
  auth_mode: 'bearer', auth_header: 'Authorization', secret_header: 'X-API-Secret',
  endpoints: { summary: { method: 'GET', path: '/account' }, list: { method: 'GET', path: '/proxies' }, quote: { method: 'POST', path: '/orders/quote' },
    acquire: { method: 'POST', path: '/orders' }, renew: { method: 'POST', path: '/orders/renew' }, release: { method: 'POST', path: '/proxies/release' } },
  field_map: { items_path: 'data.items', external_id: 'id', scheme: 'scheme', host: 'host', port: 'port', proxy_rules: 'proxy_rules', username: 'username', password: 'password', country: 'country', ip_type: 'ip_type', expires_at: 'expires_at', last_ip: 'ip', label: 'label',
    balance: 'data.balance', currency: 'data.currency', active_count: 'data.active_count', expiring_count: 'data.expiring_count', quote_amount: 'data.amount', quote_currency: 'data.currency', quote_quantity: 'data.quantity', quote_duration_days: 'data.duration_days', quote_summary: 'data.summary' },
};
export function createProvider({ config, credentials, fetch, checkPayload, template = {} }) {
  const settings = { ...defaults, ...template, ...config, auth_mode: config.auth_scheme || config.auth_mode || template.auth_mode || defaults.auth_mode,
    endpoints: { ...defaults.endpoints, ...template.endpoints, ...config.endpoints_config }, field_map: { ...defaults.field_map, ...template.field_map, ...config.field_map } };
  if (!['bearer','header'].includes(config.auth_mode || settings.auth_mode)) throw fault('PROVIDER_QUERY_CREDENTIAL_FORBIDDEN');
  const value = (raw,key) => get(raw, settings.field_map[key]);
  const request = async (name, params = {}, small = false) => {
    const endpoint = settings.endpoints[name]; if (!endpoint || !settings.base_url) throw fault('PROVIDER_CONFIG_REQUIRED');
    const url = new URL(endpoint.path, settings.base_url);
    if (url.origin !== new URL(settings.base_url).origin) throw fault('PROVIDER_URL_INVALID');
    const header = config.auth_header || template.auth_header || defaults.auth_header;
    const headers = { Accept: 'application/json', ...settings.extra_headers, [header]: (settings.auth_mode === 'bearer' ? 'Bearer ' : '') + credentials.apiKey };
    const secretHeader = config.secret_header || template.secret_header || defaults.secret_header;
    if (credentials.apiSecret) headers[secretHeader] = credentials.apiSecret;
    const opts = { method: endpoint.method, headers, maxBytes: small ? 128 * 1024 : 2 * 1024 ** 2 };
    if (endpoint.method === 'GET') for (const [key,v] of Object.entries(params)) url.searchParams.set(key, String(v));
    else if (endpoint.encoding === 'multipart') {
      const form = new FormData(); for (const [key,v] of Object.entries(params)) form.set(key,String(v));
      const encoded = new Response(form); opts.body = Buffer.from(await encoded.arrayBuffer()); headers['Content-Type'] = encoded.headers.get('content-type');
    } else if (endpoint.encoding === 'form') { opts.body = new URLSearchParams(Object.entries(params).map(([k,v]) => [k,String(v)])).toString(); headers['Content-Type'] = 'application/x-www-form-urlencoded'; }
    else { opts.body = JSON.stringify(params); headers['Content-Type'] = 'application/json'; }
    const raw = await fetch(url.href, opts); checkPayload?.(raw);
    if (!raw || typeof raw !== 'object' || (raw.code !== undefined && ![0,200,'0','200'].includes(raw.code)) || raw.success === false) throw fault('PROVIDER_RESPONSE_INVALID');
    return raw;
  };
  const mapEndpoint = raw => {
    const scheme = String(value(raw,'scheme') || 'http').toLowerCase().replace('socks5h','socks5');
    const host = value(raw,'host'), port = value(raw,'port');
    const externalId = value(raw,'external_id');
    if (!['http','https','socks5'].includes(scheme) || !['string','number'].includes(typeof externalId)) throw fault('PROVIDER_RESPONSE_INVALID');
    const username = value(raw,'username'), password = value(raw,'password');
    const type = String(value(raw,'ip_type') || 'unknown').toLowerCase();
    const mappedType = template.ip_types?.[type] || (type === 'static_residential' ? 'residential' : type);
    return { external_id: String(externalId), proxy_rules: value(raw,'proxy_rules') || scheme + '://' + (String(host).includes(':') && !String(host).startsWith('[') ? '[' + host + ']' : host) + ':' + port,
      label: String(value(raw,'label') || ''), country: value(raw,'country') ? String(value(raw,'country')).toUpperCase() : null,
      ip_type: ['unknown','datacenter','isp','residential'].includes(mappedType) ? mappedType : 'unknown', expires_at: expiryIso(value(raw,'expires_at')), last_ip: value(raw,'last_ip') || null, fail_closed: true,
      ...((username != null || password != null) ? { username, password } : {}) };
  };
  const mapItems = raw => { const items = value(raw,'items_path'); if (!Array.isArray(items) || items.length > 500) throw fault('PROVIDER_ENDPOINT_LIMIT'); return items.map(mapEndpoint); };
  const optionalCount = raw => raw == null ? null : Number.isInteger(Number(raw)) && Number(raw) >= 0 ? Number(raw) : null;
  const paidResult = raw => {
    if (value(raw,'items_path') !== undefined) return { endpoints: mapItems(raw) };
    const orderId = get(raw,'data.order_id');
    if (typeof orderId !== 'string' || !/^[a-zA-Z0-9_.-]{1,100}$/.test(orderId)) throw fault('PROVIDER_RESPONSE_INVALID');
    return { endpoints: [], order_id: orderId };
  };
  return {
    capabilities: ['list','resolve','health','summary','sync','quote','acquire','renew','release'],
    async getAccountSummary() {
      const raw = await request('summary', {}, true), balance = value(raw,'balance'), currency = value(raw,'currency');
      if (balance != null && !Number.isFinite(Number(balance)) || currency != null && !/^[A-Z]{3}$/.test(currency)) throw fault('PROVIDER_RESPONSE_INVALID');
      return { balance: balance == null ? null : Number(balance), currency: currency || null, active_count: optionalCount(value(raw,'active_count')), expiring_count: optionalCount(value(raw,'expiring_count')) };
    },
    async listEndpoints() {
      if (!template.pagination) return mapItems(await request('list'));
      const all = [], { page_size, total_path } = template.pagination;
      for (let page = 1; page <= 10; page++) {
        const raw = await request('list', { page, page_size }), items = mapItems(raw), total = Number(get(raw,total_path));
        if (!Number.isInteger(total) || total < 0 || total > 500 || items.length > page_size) throw fault('PROVIDER_ENDPOINT_LIMIT');
        all.push(...items); if (all.length === total) return all;
        if (!items.length || all.length > total) throw fault('PROVIDER_RESPONSE_INVALID');
      }
      throw fault('PROVIDER_ENDPOINT_LIMIT');
    },
    async quoteOrder({ action, params }) {
      const raw = await request('quote', template.orderParams ? template.orderParams('quote', { ...params, action }) : { ...params, action }, true);
      const amount = value(raw,'quote_amount');
      return { amount: amount == null || amount === '' ? NaN : Number(amount), currency: value(raw,'quote_currency'), quantity: Number(value(raw,'quote_quantity') ?? template.quoteQuantity?.(params) ?? params.quantity ?? 1),
        duration_days: Number(value(raw,'quote_duration_days') ?? params.duration_days ?? params.days ?? 30), summary: String(value(raw,'quote_summary') || action) };
    },
    async acquireEndpoint({ params }) { return paidResult(await request('acquire', template.orderParams ? template.orderParams('acquire', params) : params)); },
    async renewEndpoint({ params }) { return paidResult(await request('renew', template.orderParams ? template.orderParams('renew', params) : params)); },
    async releaseEndpoint({ params }) { await request('release', params, true); return { released: true }; },
  };
}
