import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { ReceiptStore } from './receipt-store.js';
import './ui/stl-viewer.js';

const hash = value => createHash('sha256').update(value).digest('hex');
const fault = code => new Error(code);
const clean = value => String(value ?? '').replace(/[\r\n|`<>]/g, ' ').slice(0, 240);
export function normalizeDesignRecheck(raw = {}) {
  const d = raw.design_patent || raw;
  // A successful HTTP response or empty array cannot establish a completed scan.
  const scanned = d.scanned === true;
  const refs = (Array.isArray(d.matches) ? d.matches : Array.isArray(d.refs) ? d.refs : []).slice(0, 30).map(r => {
    const n = r.similarity_pct ?? r.similarity;
    const pct = n == null || !Number.isFinite(Number(n)) ? null : Math.max(0, Math.min(100, Number(n) <= 1 ? Number(n) * 100 : Number(n)));
    return { label: clean(r.patent_number || r.patent_id || r.label), title: clean(r.title), similarity_pct: pct == null ? null : Math.round(pct * 10) / 10 };
  });
  const risky = refs.length > 0 || ['review', 'high', 'blocked', '命中风险', '需人工复核'].includes(d.status || d.verdict);
  return { scanned, status: !scanned ? 'unscanned' : risky ? 'review' : 'clear', refs,
    checked_at: new Date().toISOString(), source: clean(raw.source || 'SafeSellAI'),
    charged_scoin: Number.isFinite(Number(raw.charged_scoin)) && raw.charged_scoin != null ? Number(raw.charged_scoin) : null };
}
export function designRecheckMarkdown(r) {
  if (!r) return '### 改款外观专利复查 / Design patent recheck\n\n未执行 / Not performed.\n';
  const status = r.scanned !== true ? '未查成 / Not scanned' : r.status === 'clear' ? '本次未检出候选 / No candidates returned' : '需人工复核 / Manual review required';
  return ['### 改款外观专利复查 / Design patent recheck', '', `- ${status}`, `- Source: ${clean(r.source)} · ${clean(r.checked_at)}`,
    `- STL SHA-256: ${clean(r.stl_sha256)}`, `- Render SHA-256: ${clean(r.image_sha256)}`,
    `- Receipt: ${clean(r.fingerprint)}`,
    ...((r.refs || []).map(p => `- ${clean(p.label)} · ${p.similarity_pct == null ? 'Similarity unavailable' : p.similarity_pct + '%'} · ${clean(p.title)}`)),
    '- 仅为外观图像检索线索，非法律结论；无命中不代表无侵权风险。 / Image-search signals only, not legal clearance.', ''].join('\n');
}

export class CadReviewService {
  constructor({ dataDir, sop, roots, provider, paused = () => false, emit = () => {} }) {
    Object.assign(this, { sop, roots, provider, paused, emit });
    const dir = path.join(dataDir, 'cad-review-receipts'); fs.mkdirSync(dir, { recursive: true });
    this.receipts = new ReceiptStore(dir); this.running = new Map();
  }
  item(asin) {
    const item = this.sop.state.boutique.items.find(i => i.asin === asin);
    if (!item?.model_draft?.files?.stl) throw fault('CAD_DRAFT_REQUIRED');
    return item;
  }
  checkedFile(file, { directory = false } = {}) {
    if (typeof file !== 'string' || !path.isAbsolute(file)) throw fault('CAD_PATH_REJECTED');
    const real = fs.realpathSync(file);
    if (!this.roots.some(root => {
      if (!fs.existsSync(root)) return false;
      const rel = path.relative(fs.realpathSync(root), real);
      return rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel);
    })) throw fault('CAD_PATH_REJECTED');
    const stat = fs.statSync(real);
    if (directory ? !stat.isDirectory() : !stat.isFile() || stat.size > globalThis.VaStl.MAX_BYTES) throw fault('CAD_FILE_LIMIT');
    return real;
  }
  mesh(asin) {
    const draft = this.item(asin).model_draft;
    const dir = this.checkedFile(draft.files.dir, { directory: true });
    const file = this.checkedFile(draft.files.stl);
    if (path.dirname(file) !== dir) throw fault('CAD_PATH_REJECTED');
    const bytes = fs.readFileSync(file); const parsed = globalThis.VaStl.parseStl(bytes);
    return { bytes, hash: hash(bytes), dir, count: parsed.count, draft };
  }
  read(asin) {
    const m = this.mesh(asin);
    if (m.draft.render && m.draft.render.stl_sha256 !== m.hash) {
      this.writeTechpack(m, null);
      this.sop.updateBoutiqueItem(asin, { model_draft: { ...m.draft, render: null, design_recheck: null } }); this.emit();
    }
    return { base64: m.bytes.toString('base64'), stl_sha256: m.hash, triangles: m.count };
  }
  async render(asin, renderer) {
    const m = this.mesh(asin);
    const png = await renderer(m.bytes.toString('base64'));
    if (!Buffer.isBuffer(png) || !png.length || png.length > 4 * 1024 * 1024) throw fault('CAD_RENDER_INVALID');
    if (this.mesh(asin).hash !== m.hash || this.item(asin).model_draft !== m.draft) throw fault('CAD_STALE_MODEL');
    const file = path.join(m.dir, 'render-iso.png');
    if (fs.existsSync(file) && this.checkedFile(file) !== file) throw fault('CAD_PATH_REJECTED');
    const temp = file + '.tmp';
    if (fs.existsSync(temp)) throw fault('CAD_RENDER_BUSY');
    fs.writeFileSync(temp, png, { flag: 'wx' }); fs.renameSync(temp, file);
    const render = { stl_sha256: m.hash, image_sha256: hash(png), path: file };
    const unchanged = m.draft.render?.image_sha256 === render.image_sha256 && m.draft.render?.stl_sha256 === render.stl_sha256;
    if (!unchanged && m.draft.design_recheck) this.writeTechpack(m, null);
    this.sop.updateBoutiqueItem(asin, { model_draft: { ...m.draft, render, files: { ...m.draft.files, render_iso: file }, design_recheck: unchanged ? m.draft.design_recheck : null } });
    this.emit(); return { ...render, preview: 'data:image/png;base64,' + png.toString('base64') };
  }
  image(asin) {
    const m = this.mesh(asin), r = m.draft.render;
    if (!r || r.stl_sha256 !== m.hash || r.path !== path.join(m.dir, 'render-iso.png')) throw fault('CAD_RENDER_REQUIRED_OR_STALE');
    const bytes = fs.readFileSync(this.checkedFile(r.path));
    if (hash(bytes) !== r.image_sha256) throw fault('CAD_STALE_IMAGE');
    return { ...m, image: 'data:image/png;base64,' + bytes.toString('base64'), render: r };
  }
  async prepare(asin, category) {
    if (!['kitchen utensil', 'home furniture', 'electronic device', 'tool hardware', 'pet'].includes(category)) throw fault('CAD_CATEGORY_REQUIRED');
    const image = this.image(asin); const p = await this.provider();
    const fingerprint = hash(JSON.stringify(['cad-design-v1', p.identity, category, image.hash, image.render.image_sha256]));
    const prior = this.receipts.get(fingerprint);
    if (prior?.status === 'completed') return { asin, category, fingerprint, cost: 0, cached: true, result: prior.result };
    if (prior) throw fault('CAD_OUTCOME_UNKNOWN');
    if (this.receipts.hasUncertain()) throw fault('CAD_OUTCOME_UNKNOWN');
    const q = await p.quote();
    if (!Number.isFinite(q.cost) || q.cost < 0 || !Number.isFinite(q.balance)) throw fault('CAD_PRICE_UNAVAILABLE');
    if (q.balance < q.cost) throw fault('CAD_BUDGET_BALANCE');
    return { asin, category, fingerprint, cost: q.cost, balance: q.balance, stl_sha256: image.hash, image_sha256: image.render.image_sha256 };
  }
  run(input) {
    const key = input.fingerprint;
    if (input.approved !== true) return Promise.reject(fault('CAD_CONSENT_REQUIRED'));
    if (this.running.has(key)) return this.running.get(key);
    const promise = this.execute(input).finally(() => this.running.delete(key));
    this.running.set(key, promise); return promise;
  }
  async execute(input) {
    const { asin, category, fingerprint } = input;
    if (this.paused()) throw fault('CAD_PAUSED');
    const image = this.image(asin), p = await this.provider(), identity = p.identity;
    const expected = hash(JSON.stringify(['cad-design-v1', identity, category, image.hash, image.render.image_sha256]));
    if (expected !== fingerprint) throw fault('CAD_STALE_APPROVAL');
    const prior = this.receipts.get(fingerprint);
    if (prior?.status === 'completed') { this.persist(asin, image, prior.result); return prior.result; }
    if (prior) throw fault('CAD_OUTCOME_UNKNOWN');
    const fresh = await this.prepare(asin, category);
    if (fresh.fingerprint !== fingerprint || (await this.provider()).identity !== identity) throw fault('CAD_STALE_APPROVAL');
    if (!Number.isFinite(input.budget) || input.budget < fresh.cost || input.budget < 0) throw fault('CAD_BUDGET_EXCEEDED');
    if (this.paused()) throw fault('CAD_PAUSED');
    if (this.receipts.hasUncertain()) throw fault('CAD_OUTCOME_UNKNOWN');
    // Revalidate after asynchronous price lookup, before writing an uncertain receipt.
    if (this.image(asin).draft !== image.draft || this.image(asin).hash !== image.hash) throw fault('CAD_STALE_MODEL');
    const receipt = { request_id: fingerprint, tool: 'sop-cad-ip-recheck', client: 'desktop', status: 'claimed', at: new Date().toISOString(), budget: input.budget };
    this.receipts.set(fingerprint, receipt); this.receipts.save();
    let result;
    try {
      const raw = await p.scan({ image: image.image, category, request_id: fingerprint });
      result = { ...normalizeDesignRecheck(raw), stl_sha256: image.hash, image_sha256: image.render.image_sha256, fingerprint };
      this.receipts.set(fingerprint, { ...receipt, status: 'completed', result }); this.receipts.save();
    } catch {
      this.receipts.set(fingerprint, { ...receipt, status: 'unknown' }); this.receipts.save(); throw fault('CAD_OUTCOME_UNKNOWN');
    }
    this.persist(asin, image, result); return result;
  }
  persist(asin, image, result) {
    // The response belongs to the approved mesh, never to a newer draft selected during the request.
    const current = this.image(asin);
    if (current.hash !== image.hash || current.dir !== image.dir || current.render.image_sha256 !== image.render.image_sha256) throw fault('CAD_STALE_MODEL');
    this.writeTechpack(current, result);
    this.sop.updateBoutiqueItem(asin, { model_draft: { ...current.draft, design_recheck: result } }); this.emit();
  }
  writeTechpack(current, result) {
    const file = this.checkedFile(current.draft.files.techpack_md);
    if (path.dirname(file) !== current.dir) throw fault('CAD_PATH_REJECTED');
    const start = '<!-- VA-DESIGN-RECHECK -->', end = '<!-- /VA-DESIGN-RECHECK -->';
    const text = fs.readFileSync(file, 'utf8').replace(/\n?<!-- VA-DESIGN-RECHECK -->[\s\S]*?<!-- \/VA-DESIGN-RECHECK -->\n?/g, '');
    const temporary = file + '.' + randomUUID() + '.review-tmp';
    fs.writeFileSync(temporary, text + '\n' + start + '\n' + designRecheckMarkdown(result) + end + '\n', { flag: 'wx' });
    fs.renameSync(temporary, file);
  }
}
