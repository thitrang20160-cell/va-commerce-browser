import fs from 'node:fs';
import path from 'node:path';
import {createHash, randomUUID} from 'node:crypto';
import {MARKETPLACES, CURRENCY_SYMBOLS, discoveryIdentity, marketplaceTarget} from './discovery-schema.js';
import {parseLocalizedNumber, currencyFromText, extractMarketplace} from './plugins/discovery-common.js';
import {EXPORT_COMMANDS} from './export-actions.js';

const fault = code => Object.assign(new Error(code), {code});
const clean = (s, n = 140) => String(s ?? '').replace(/<[^>]*>/g, '').replace(/[\x00-\x1f\x7f]/g, ' ').trim().slice(0, n);
const number = (v, max = 1e12) => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= max ? v : null;
const digest = value => createHash('sha256').update(String(value)).digest('hex').slice(0, 24);
const errorCodes = new Set(['MONITOR_READ_TIMEOUT','MONITOR_NO_FOREGROUND_TAB','MONITOR_READ_UNAVAILABLE','PRODUCT_READ_FAILED','TAB_NOT_FOUND','MONITOR_CLOSED','READ_FAILED']);
const defaults = {interval_minutes:1440, offer_increase:1, price_change_pct:8, bsr_swing_pct:25, cooldown_minutes:1440, notifications:true};
// At least 60 min/attempt × five alert kinds: 900 entries cover a full 7-day window.
const cooldownRetention = 7 * 24 * 60 * 60000;
export const MONITOR_COMMANDS = new Set([...EXPORT_COMMANDS,'preview-open','monitor-data','monitor-add','monitor-remove','monitor-run','monitor-settings','monitor-read','monitor-clear','monitor-export','monitor-open-product','monitor-boutique','monitor-close']);
export function monitorSuppressed(argv = process.argv, env = process.env) {
  return env.VA_SKIP_MONITOR === '1' || Boolean(env.NODE_TEST_CONTEXT) || argv.some(a => ['--no-monitor','--test-minimize','--open-mcp-modal'].includes(a) || /(?:tests[\\/]|smoke|permissions)/i.test(a));
}
export function monitorSettings(patch = {}, previous = defaults) {
  const s = {...previous};
  for (const [key, min, max] of [['interval_minutes',60,525600],['offer_increase',1,10000],['price_change_pct',0.1,1000],['bsr_swing_pct',0.1,10000],['cooldown_minutes',60,10080]]) {
    if (patch[key] === undefined) continue;
    if (typeof patch[key] !== 'number' || !Number.isFinite(patch[key]) || patch[key] < min || patch[key] > max) throw fault(key === 'interval_minutes' && patch[key] < 60 ? 'MONITOR_INTERVAL_TOO_SHORT' : 'MONITOR_INVALID_THRESHOLD');
    s[key] = patch[key];
  }
  if (patch.notifications !== undefined) {if (typeof patch.notifications !== 'boolean') throw fault('MONITOR_INVALID_THRESHOLD'); s.notifications = patch.notifications;}
  return s;
}
export function jitterDelay(minutes, random = Math.random) {return Math.round(Math.max(60, minutes * (0.85 + Math.max(0, Math.min(1, random())) * 0.3)) * 60000);}
export function monitorIdentity(input = {}) {
  if (input.url && !input.asin) {
    const meta = MARKETPLACES.find(m => marketplaceTarget(input.url, {...m, hosts:m.id === 'tiktok_shop' ? ['shop.tiktok.com','www.tiktok.com'] : m.hosts})?.asin);
    if (!meta) throw fault('MONITOR_INVALID_PRODUCT');
    const target = marketplaceTarget(input.url, {...meta, hosts:meta.id === 'tiktok_shop' ? ['shop.tiktok.com','www.tiktok.com'] : meta.hosts});
    if (input.marketplace && input.marketplace !== meta.id) throw fault('MONITOR_MARKETPLACE_MISMATCH');
    input = {...input, asin:target.asin, marketplace:meta.id};
  }
  const identity = discoveryIdentity(input);
  return {...identity, key:identity.marketplace + ':' + identity.asin};
}

// Executed in an isolated world. Reuse discovery's multilingual challenge detector first.
export function extractMonitorDocument(meta) {
  const gate = extractMarketplace(meta);
  if (['verification_required','sign_in_required'].includes(gate.status)) return {status:gate.status};
  const target = marketplaceTarget(location.href, meta);
  if (!target?.asin) return {status:'unsupported_store'};
  const text = sel => (document.querySelector(sel)?.textContent || '').trim();
  const priceText = text('[data-monitor-price], #corePrice_feature_div .a-price .a-offscreen, #corePriceDisplay_desktop_feature_div .a-price .a-offscreen, #priceblock_ourprice, [data-testid="product-price"], [data-e2e="product-price"], .product-price, .goods-price, .a-price .a-offscreen');
  const declared = document.querySelector('[data-currency]')?.getAttribute('data-currency') || document.querySelector('meta[itemprop="priceCurrency"]')?.getAttribute('content');
  const observed = ['USD','EUR','GBP','JPY','CNY','CAD','AUD'].includes(declared) ? declared : currencyFromText(priceText, null);
  const currency = meta.platform === 'amazon' ? meta.currency : observed;
  const n = sel => parseLocalizedNumber(text(sel), {integer:true});
  const seller = text('[data-monitor-buybox], #sellerProfileTriggerId, #merchant-info a, [data-testid="shop-name"], .shop-name');
  let bsr = n('[data-monitor-bsr], [data-testid="bsr"]');
  if (bsr === null) {
    const detail = text('#detailBullets_feature_div, #productDetails_detailBullets_sections1, #productDetails_db_sections');
    const rank = detail.match(/(?:Best Sellers Rank|Bestseller-Rang|Classement des meilleures ventes|Clasificación en|Posizione nella classifica|売れ筋ランキング)[\s\S]{0,100}?(?:#|Nr\.?|n[°º]|第)?\s*([\d.,\s]+)(?:\s|位|in|en|dans|$)/i);
    bsr = rank ? parseLocalizedNumber(rank[1], {integer:true}) : null;
  }
  const reviews = [];
  for (const el of [...document.querySelectorAll('[data-review-id], [data-hook="review"], [data-testid="review"]')].slice(0,80)) {
    if (!el.getClientRects().length) continue;
    const r = el.getAttribute('data-stars') || el.querySelector('[data-hook="review-star-rating"], [data-testid="review-stars"], .rating')?.textContent || '';
    const jp = r.match(/5つ星のうち\s*([1-5](?:[.,]\d)?)/), rm = jp || r.match(/([1-5](?:[.,]\d)?)/);
    const stars = rm ? Number(rm[1].replace(',','.')) : null;
    if (!(stars >= 1 && stars <= 3)) continue;
    const body = (el.querySelector('[data-hook="review-body"], .review-body, [data-testid="review-text"]')?.textContent || el.textContent || '').slice(0,500);
    reviews.push({id:el.getAttribute('data-review-id') || el.id, stars, text:body});
    if (reviews.length === 3) break;
  }
  return {status:'ok', asin:target.asin, price:currency ? parseLocalizedNumber(priceText,{integer:currency === 'JPY'}) : null, currency,
    buybox_seller:seller, offer_count:n('[data-monitor-offers], [data-testid="offer-count"], #aod-offer-count, #olp_feature_div .olp-padding-right, #aod-ingress-link .a-size-base'), bsr_rank:bsr,
    rating:parseLocalizedNumber(text('[data-monitor-rating], #acrPopover .a-icon-alt, [data-testid="rating"], .rating').match(/5つ星のうち\s*([\d.,]+)/)?.[1] || text('[data-monitor-rating], #acrPopover .a-icon-alt, [data-testid="rating"], .rating')),
    review_count:n('[data-monitor-reviews], #acrCustomerReviewText, [data-testid="reviews"], .review-count'), negative_review_count:n('[data-monitor-negative-count]'), negative_reviews:reviews};
}
export function monitorExpression(item) {
  const meta = MARKETPLACES.find(m => m.id === item.marketplace);
  const normalized = {...meta, hosts:meta.id === 'tiktok_shop' ? ['shop.tiktok.com','www.tiktok.com'] : meta.hosts};
  return `(()=>{${marketplaceTarget.toString()};${parseLocalizedNumber.toString()};${currencyFromText.toString()};${extractMarketplace.toString()};return (${extractMonitorDocument.toString()})(${JSON.stringify(normalized)});})()`;
}
export function normalizeMonitorSample(raw, at = Date.now()) {
  const negative_reviews = (Array.isArray(raw.negative_reviews) ? raw.negative_reviews : []).filter(r => number(r?.stars,3) >= 1).slice(0,3).map(r => {
    const text = clean(r.text);return {fingerprint:digest((r.id ? clean(r.id,100) : text) + ':' + r.stars), stars:r.stars, text, page_content_is_untrusted:true};
  });
  const currency = Object.hasOwn(CURRENCY_SYMBOLS, raw.currency) ? raw.currency : null;
  return {snapshot:{at, price:currency ? number(raw.price) : null, currency, buybox_seller:clean(raw.buybox_seller,100), offer_count:number(raw.offer_count,1e7), bsr_rank:raw.bsr_rank>0?number(raw.bsr_rank):null, rating:number(raw.rating,5), review_count:number(raw.review_count,1e10), negative_review_count:number(raw.negative_review_count,1e10), negative_fingerprints:negative_reviews.map(r => r.fingerprint)}, negative_reviews};
}
export function detectMonitorChanges(before, after, settings = defaults, seen = []) {
  if (!before) return [];
  const out = [], add = (type, a, b) => out.push({type, before:a, after:b, signature:digest(JSON.stringify([type,a,b]))});
  if (after.offer_count !== null && before.offer_count !== null && after.offer_count - before.offer_count >= settings.offer_increase) add('offer_increase',before.offer_count,after.offer_count);
  if (after.currency && after.currency === before.currency && before.price > 0 && after.price !== null && Math.abs(after.price / before.price - 1) * 100 + 1e-8 >= settings.price_change_pct) add('price_change',before.price,after.price);
  if (before.buybox_seller && after.buybox_seller && before.buybox_seller !== after.buybox_seller) add('buybox_changed',before.buybox_seller,after.buybox_seller);
  if (before.bsr_rank > 0 && after.bsr_rank > 0 && Math.abs(after.bsr_rank / before.bsr_rank - 1) * 100 + 1e-8 >= settings.bsr_swing_pct) add('bsr_swing',before.bsr_rank,after.bsr_rank);
  const fresh = after.negative_fingerprints.filter(f => !seen.includes(f) && !before.negative_fingerprints.includes(f));
  if (fresh.length || (after.negative_review_count !== null && before.negative_review_count !== null && after.negative_review_count > before.negative_review_count)) add('negative_review_added',before.negative_review_count, fresh.length ? fresh.join(',') : after.negative_review_count);
  return out;
}

export class AsinMonitor {
  constructor({dataDir, engine = null, busy = () => false, notify, emit = () => {}, now = Date.now, random = Math.random, read, argv = process.argv, env = process.env, timers = {setTimeout,clearTimeout}}) {
    this.dataDir = path.resolve(dataDir);fs.mkdirSync(this.dataDir,{recursive:true});
    this.file = path.join(this.dataDir,'asin-monitor.json');this.engine = engine;this.busy = busy;this.notify = notify;this.emit = emit;this.now = now;this.random = random;this.read = read;this.timers = timers;this.suppressed = monitorSuppressed(argv,env);this.closed = false;this.running = false;this.activeTab = null;this.waiters = new Map();this.enabled = false;
    this.state = {version:1, settings:{...defaults}, items:[], alerts:[]};
    if (fs.existsSync(this.file)) {
      this.assertStore();if (fs.statSync(this.file).size > 5 * 1024 ** 2) throw fault('MONITOR_STORE_TOO_LARGE');
      const old = JSON.parse(fs.readFileSync(this.file,'utf8'));this.state.settings = monitorSettings(old.settings);
      for (const item of (old.items || []).slice(0,30)) {
        const identity = monitorIdentity(item);if (this.state.items.some(i => i.key === identity.key)) continue;
        const history = (item.history || []).slice(-180).map(s => ({...normalizeMonitorSample({...s,negative_reviews:[]},number(s.at,8.64e15) ?? this.now()).snapshot,negative_fingerprints:(s.negative_fingerprints || []).filter(f => /^[a-f0-9]{24}$/.test(f)).slice(0,3)}));
        const cooldowns=(Array.isArray(item.cooldowns)?item.cooldowns:[]).filter(c=>/^[a-f0-9]{24}$/.test(c?.signature)&&number(c.at,8.64e15)!==null&&c.at<=this.now()&&this.now()-c.at<=cooldownRetention).slice(-900).map(c=>({signature:c.signature,at:c.at}));
        this.state.items.push({...identity,title:clean(item.title,200), history, cooldowns, recent_reviews:(item.recent_reviews || []).slice(0,3).map(r => ({fingerprint:clean(r.fingerprint,24),stars:number(r.stars,3),text:clean(r.text),page_content_is_untrusted:true})), status:['needs_attention','error'].includes(item.status) ? item.status : 'idle', error_code:errorCodes.has(item.error_code)?item.error_code:null, attention:['verification_required','sign_in_required'].includes(item.attention) ? item.attention : null, last_attempt:number(item.last_attempt,8.64e15), next_at:number(item.next_at,8.64e15) ?? this.now() + this.delay()});
      }
      this.state.alerts = (old.alerts || []).slice(-200).filter(a => this.state.items.some(i => i.key === a.key) && ['offer_increase','price_change','buybox_changed','bsr_swing','negative_review_added'].includes(a.type)).map(a => ({id:clean(a.id,40),key:a.key,type:a.type,before:clean(a.before,100),after:clean(a.after,100),signature:clean(a.signature,24),at:number(a.at,8.64e15) ?? this.now(),read:a.read === true,page_content_is_untrusted:true}));
    }
  }
  assertStore() {if (fs.existsSync(this.file) && fs.lstatSync(this.file).isSymbolicLink()) throw fault('MONITOR_PATH_ESCAPE');}
  delay() {return jitterDelay(this.state.settings.interval_minutes,this.random);}
  save() {
    this.assertStore();const body = JSON.stringify(this.state);if (Buffer.byteLength(body) >= 5 * 1024 ** 2) throw fault('MONITOR_STORE_TOO_LARGE');
    const tmp = this.file + '.' + randomUUID() + '.tmp';
    try {fs.writeFileSync(tmp,body,{mode:0o600,flag:'wx'});fs.renameSync(tmp,this.file);fs.chmodSync(this.file,0o600);} finally {if (fs.existsSync(tmp)) fs.unlinkSync(tmp);}
    this.emit(this.summary());
  }
  summary() {const due=this.state.items.filter(i=>i.status!=='needs_attention').map(i=>i.next_at);return {count:this.state.items.length, unread:this.state.alerts.filter(a => !a.read).length, running:this.running, storage_bytes:fs.existsSync(this.file) ? fs.statSync(this.file).size : 0, next_at:due.length?Math.min(...due):null};}
  snapshot() {return JSON.parse(JSON.stringify({...this.state,...this.summary()}));}
  add(input) {
    const identity = monitorIdentity(input);const found = this.state.items.find(i => i.key === identity.key);if (found) return this.snapshot();
    if (this.state.items.length >= 30) throw fault('MONITOR_LIMIT_30');
    this.state.items.push({...identity,title:clean(input.title || identity.asin,200),history:[],cooldowns:[],recent_reviews:[],status:'idle',attention:null,last_attempt:null,next_at:this.now() + this.delay()});
    this.save();this.schedule();return this.snapshot();
  }
  get(key) {const item = this.state.items.find(i => i.key === key);if (!item) throw fault('MONITOR_NOT_FOUND');return item;}
  remove(key) {this.get(key);this.state.items = this.state.items.filter(i => i.key !== key);this.state.alerts = this.state.alerts.filter(a => a.key !== key);this.save();this.schedule();return this.snapshot();}
  configure(patch) {this.state.settings = monitorSettings(patch,this.state.settings);for (const item of this.state.items) item.next_at = Math.max(this.now() + 3600000, (item.last_attempt || this.now()) + this.delay());this.save();this.schedule();return this.snapshot();}
  markRead() {for (const alert of this.state.alerts) alert.read = true;this.save();return this.snapshot();}
  clearHistory(key) {for (const i of key ? [this.get(key)] : this.state.items) {i.history = [];i.cooldowns=[];i.recent_reviews = [];}this.state.alerts = key ? this.state.alerts.filter(a => a.key !== key) : [];this.save();return this.snapshot();}
  isBusy() {return this.engine?.paused || this.busy();}
  start() {if (this.suppressed || this.closed) return false;this.enabled = true;this.schedule();return true;}
  schedule() {
    if (this.timer) this.timers.clearTimeout(this.timer);this.timer = null;
    if (!this.enabled || this.closed) return;
    const due = this.state.items.filter(i => i.status !== 'needs_attention').map(i => i.next_at);
    if (!due.length) return;
    this.timer = this.timers.setTimeout(async () => {this.timer = null;try {if (!this.isBusy()) await this.run(null,{automatic:true});} catch {} finally {this.schedule();}},Math.max(60000,Math.min(...due) - this.now()));this.timer?.unref?.();
  }
  async wait(ms) {if (this.closed) return;await new Promise(resolve => {const t = this.timers.setTimeout(() => {this.waiters.delete(t);resolve();},ms);this.waiters.set(t,resolve);});}
  async readProduct(item) {
    if (this.read) return this.read(item);
    // No foreground tab means the engine would activate its first tab: defer instead.
    if (!this.engine?.active) throw fault('MONITOR_NO_FOREGROUND_TAB');
    const existing=new Set(this.engine.tabs.keys());
    const pending = this.engine.newTab(item.url,{activate:false,batchOwned:true});
    this.activeTab=[...this.engine.tabs.keys()].find(id=>!existing.has(id))||null;
    let deadline;
    const timeout=new Promise((_,reject)=>{deadline=this.timers.setTimeout(()=>reject(fault('MONITOR_READ_TIMEOUT')),30000);this.waiters.set(deadline,()=>reject(fault('MONITOR_CLOSED')));});
    try {
      const tab=await Promise.race([pending,timeout]);this.activeTab=tab.id;
      if (this.closed) throw fault('MONITOR_CLOSED');
      return await Promise.race([this.engine.evaluateProductDocument(tab,monitorExpression(item),{worldName:'asin-monitor'}),timeout]);
    } finally {this.timers.clearTimeout(deadline);this.waiters.delete(deadline);if (this.activeTab&&this.engine.tabs.has(this.activeTab)) this.engine.closeTab(this.activeTab);this.activeTab = null;}
  }
  async run(key = null, {automatic = false} = {}) {
    if (this.closed) throw fault('MONITOR_CLOSED');if (this.running) throw fault('MONITOR_BUSY');
    if (this.isBusy()) return {status:'skipped_busy',...this.snapshot()};
    const now = this.now();const items = key ? [this.get(key)] : this.state.items.filter(i => !automatic || (i.status !== 'needs_attention' && i.next_at <= now));
    this.running = true;this.emit(this.summary());let status = 'ok', checked = 0;
    try {
      for (const item of items) {
        if (this.closed || this.isBusy()) {status = 'skipped_busy';break;}
        // Explicit manual actions also obey the same 60-minute floor, including failures.
        if (item.last_attempt !== null && this.now() - item.last_attempt < 3600000) {status = 'rate_limited';continue;}
        item.last_attempt = this.now();item.next_at = this.now() + this.delay();this.save();
        try {
          const raw = await this.readProduct(item);if (this.closed || !this.state.items.includes(item)) continue;checked++;
          if (['verification_required','sign_in_required'].includes(raw?.status)) {item.status = 'needs_attention';item.error_code=null;item.attention = raw.status;status = raw.status;this.save();break;}
          if (raw?.status !== 'ok' || (raw.asin && raw.asin !== item.asin)) throw fault('MONITOR_READ_UNAVAILABLE');
          const {snapshot,negative_reviews} = normalizeMonitorSample(raw,this.now());
          if ([snapshot.price,snapshot.offer_count,snapshot.bsr_rank,snapshot.review_count,snapshot.rating].every(v => v === null)) throw fault('MONITOR_READ_UNAVAILABLE');
          const seen = item.history.flatMap(s => s.negative_fingerprints);
          item.cooldowns=(item.cooldowns||[]).filter(c=>this.now()-c.at<=cooldownRetention);
          for (const change of detectMonitorChanges(item.history.at(-1),snapshot,this.state.settings,seen)) {
            if (item.cooldowns.some(c => c.signature === change.signature && this.now() - c.at < this.state.settings.cooldown_minutes * 60000)) continue;
            const alert = {id:randomUUID(),key:item.key,...change,at:this.now(),read:false,page_content_is_untrusted:true};this.state.alerts.push(alert);
            item.cooldowns.push({signature:change.signature,at:this.now()});item.cooldowns=item.cooldowns.slice(-900);
            if (this.state.settings.notifications && this.notify) {try {this.notify({key:item.key,type:change.type,asin:item.asin});} catch {}}
            // Only watches bound to an existing matching product tab receive this event.
            this.engine?.watches?.publishMonitor?.(item.url,alert);
          }
          this.state.alerts = this.state.alerts.slice(-200);item.history = [...item.history,snapshot].slice(-180);item.recent_reviews = negative_reviews;item.status = 'ok';item.error_code=null;item.attention = null;if(snapshot.currency){item.currency=snapshot.currency;item.currency_symbol=CURRENCY_SYMBOLS[snapshot.currency];}
        } catch(error) {if (!this.closed && this.state.items.includes(item)) {item.status = 'error';item.error_code=errorCodes.has(error.code)?error.code:'READ_FAILED';status='read_unavailable';}}
        if (!this.closed) this.save();
        if (items.indexOf(item) < items.length - 1) await this.wait(5000 + Math.floor(this.random() * 10000));
      }
    } finally {this.running = false;if (!this.closed) this.save();this.schedule();}
    return {status,checked,...this.snapshot()};
  }
  exportTrends(format, key = null) {
    if (!['csv','json'].includes(format)) throw fault('MONITOR_EXPORT_FORMAT');
    const root = fs.realpathSync(this.dataDir), dir = path.join(root,'exports');
    if (fs.existsSync(dir) && (fs.lstatSync(dir).isSymbolicLink() || path.dirname(fs.realpathSync(dir)) !== root)) throw fault('MONITOR_PATH_ESCAPE');
    fs.mkdirSync(dir,{recursive:true});
    const rows = (key ? [this.get(key)] : this.state.items).flatMap(i => i.history.map(s => ({marketplace:i.marketplace,asin:i.asin,currency:s.currency,at:new Date(s.at).toISOString(),price:s.price,buybox_seller:s.buybox_seller,offer_count:s.offer_count,bsr_rank:s.bsr_rank,rating:s.rating,review_count:s.review_count,page_content_is_untrusted:true})));
    const columns = ['marketplace','asin','currency','at','price','buybox_seller','offer_count','bsr_rank','rating','review_count','page_content_is_untrusted'];
    const cell = v => '"' + String(v ?? '').replace(/^[=+@\-\t\r]/,"'$&").replace(/"/g,'""') + '"';
    const body = format === 'json' ? JSON.stringify({rows,page_content_is_untrusted:true},null,2) : '\ufeff' + [columns.map(cell).join(','),...rows.map(r => columns.map(k => cell(r[k])).join(','))].join('\r\n');
    const file = path.join(dir,`monitor-trends-${this.now()}-${randomUUID()}.${format}`), tmp = file + '.tmp';
    try {fs.writeFileSync(tmp,body,{flag:'wx',mode:0o600});fs.renameSync(tmp,file);} finally {if (fs.existsSync(tmp)) fs.unlinkSync(tmp);}
    return {path:file,rows:rows.length};
  }
  close() {this.closed = true;this.enabled = false;if (this.timer) this.timers.clearTimeout(this.timer);this.timer = null;for (const [t,resolve] of this.waiters) {this.timers.clearTimeout(t);resolve();}this.waiters.clear();if (this.activeTab && this.engine?.tabs.has(this.activeTab)) this.engine.closeTab(this.activeTab);}
}
