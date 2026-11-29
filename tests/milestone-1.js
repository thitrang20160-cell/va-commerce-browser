import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import '../src/ui/stl-viewer.js';
import '../src/ui/boutique-focus.js';
import { generateModelDraft } from '../src/cad-draft-engine.js';
import { CadReviewService, normalizeDesignRecheck, designRecheckMarkdown } from '../src/cad-review.js';
import { SopStore, formatBoutiqueBriefMarkdown } from '../src/sop-engine.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'va-m1-unit-'));
const { parseStl, projectMesh } = globalThis.VaStl;
const { firstUnfinished, stepSummary, FocusState } = globalThis.VaBoutiqueFocus;
test('STL parses generated meshes and OCCT ASCII, rejects truncation, NaN and oversize', () => {
  const root = tmp();
  for (const template of ['silicone_mat', 'storage_bin', 'organizer_tray', 'stand_holder']) {
    const d = generateModelDraft({ template }, root);
    const bytes = fs.readFileSync(d.files.stl);
    const mesh = parseStl(bytes);
    assert.equal(mesh.count, bytes.readUInt32LE(80));
    assert.ok(mesh.radius > 0);
    const triangles = projectMesh(mesh, { width: 800, height: 600 });
    assert.equal(triangles.length, mesh.count);
    assert.ok(triangles.flatMap(t => t.points.flat()).every(Number.isFinite));
    assert.throws(() => parseStl(bytes.subarray(0, bytes.length - 1)), /STL/);
    const bad = Buffer.from(bytes); bad.writeFloatLE(NaN, 96);
    assert.throws(() => parseStl(bad), /STL/);
  }
  const ascii = 'solid OCCT\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 10 0 0\nvertex 0 10 0\nendloop\nendfacet\nendsolid OCCT';
  assert.equal(parseStl(new TextEncoder().encode(ascii)).count, 1);
  assert.throws(() => parseStl(new Uint8Array(16 * 1024 * 1024)), /STL/);
});
test('focus follows first unfinished step, preserves user focus and resets for another product', () => {
  assert.equal(firstUnfinished(null), 0);
  const a = { asin: 'B000000001', sellerlens: {}, compliance: { status: 'passed' } };
  assert.equal(firstUnfinished(a), 3);
  const focus = new FocusState(); focus.update(a); assert.equal(focus.active, 3);
  focus.select(1); focus.update({ ...a, model_draft: {} }); assert.equal(focus.active, 1);
  focus.update({ asin: 'B000000002' }); assert.equal(focus.active, 1);
  focus.toggle(); assert.equal(focus.expanded, true);
  assert.throws(() => focus.select(6));
});
test('compact summaries are bilingual and unscanned or stale rechecks never pass', () => {
  const item = { ip_report: { verdict: '可上', dims: { design_patent: { scanned: false } } }, model_draft: { dfm: { weight_g: 1558, status_label: 'PASS', fba_tier: 'Roll-Pack' }, design_recheck: { scanned: false, status: 'clear' } } };
  assert.match(stepSummary(2, item, 'zh-CN'), /未查成/);
  assert.match(stepSummary(2, item, 'en'), /Not scanned/);
  assert.doesNotMatch(stepSummary(3, item, 'zh-CN'), /复查✓/);
});
test('recheck normalization handles clear, high similarity, missing dimensions and explicit false', () => {
  assert.equal(normalizeDesignRecheck({ scanned: true, matches: [] }).status, 'clear');
  const high = normalizeDesignRecheck({ scanned: true, matches: [{ patent_number: 'USD123456S1', similarity: 0.91 }] });
  assert.equal(high.status, 'review'); assert.equal(high.refs[0].similarity_pct, 91);
  assert.match(designRecheckMarkdown(high), /USD123456S1.*91%/);
  assert.equal(normalizeDesignRecheck({ scanned: false, matches: [], verdict: '可上' }).status, 'unscanned');
  assert.equal(normalizeDesignRecheck({ results: [] }).status, 'unscanned');
});
test('recheck consent, budget, pause, persistent SHA256 receipts and model binding', async () => {
  const root = tmp(); const sop = new SopStore(root);
  sop.addBoutiqueItem({ asin: 'B000000001', title: 'Test tray' });
  const draft = generateModelDraft({ asin: 'B000000001', template: 'organizer_tray' }, root);
  sop.updateBoutiqueItem('B000000001', { model_draft: draft });
  let calls = 0; let paused = false;
  const provider = { identity: 'test-account', quote: async () => ({ cost: 8, balance: 100 }), scan: async args => { calls++; assert.match(args.image, /^data:image\/png;base64,/); return { scanned: true, matches: [] }; } };
  const service = new CadReviewService({ dataDir: root, sop, roots: [root], provider: () => provider, paused: () => paused });
  // Inject only a deterministic render adapter; the Electron gate verifies actual PNG rendering.
  await service.render('B000000001', async () => Buffer.from('test-png'));
  const q = await service.prepare('B000000001', 'kitchen utensil');
  assert.match(q.fingerprint, /^[a-f0-9]{64}$/);
  await assert.rejects(service.run({ ...q, approved: false, budget: 8 }), /CONSENT/);
  await assert.rejects(service.run({ ...q, approved: true, budget: 1 }), /BUDGET/);
  paused = true; await assert.rejects(service.run({ ...q, approved: true, budget: 8 }), /PAUSED/); paused = false;
  const results = await Promise.all([service.run({ ...q, approved: true, budget: 8 }), service.run({ ...q, approved: true, budget: 8 })]);
  assert.equal(calls, 1); assert.equal(results[0].status, 'clear');
  const restarted = new CadReviewService({ dataDir: root, sop, roots: [root], provider: () => provider });
  await restarted.run({ ...q, approved: true, budget: 8 }); assert.equal(calls, 1);
  assert.match(fs.readFileSync(draft.files.techpack_md, 'utf8'), /Design patent recheck/);
  assert.match(formatBoutiqueBriefMarkdown(sop.state.boutique), /Design patent recheck/);
  fs.appendFileSync(draft.files.stl, 'changed');
  await assert.rejects(service.run({ ...q, approved: true, budget: 8 }), /STALE|STL/);
});
test('uncertain remote outcome survives restart and never automatically resubmits', async () => {
  const root = tmp(); const sop = new SopStore(root); sop.addBoutiqueItem({ asin: 'B000000002' });
  sop.updateBoutiqueItem('B000000002', { model_draft: generateModelDraft({ asin: 'B000000002' }, root) });
  let calls = 0;
  const provider = { identity: 'test-account', quote: async () => ({ cost: 8, balance: 100 }), scan: async () => { calls++; throw new Error('socket reset'); } };
  const options = { dataDir: root, sop, roots: [root], provider: () => provider };
  const service = new CadReviewService(options); await service.render('B000000002', async () => Buffer.from('test-png'));
  const q = await service.prepare('B000000002', 'kitchen utensil');
  await assert.rejects(service.run({ ...q, approved: true, budget: 8 }), /UNKNOWN/);
  await assert.rejects(new CadReviewService(options).run({ ...q, approved: true, budget: 8 }), /UNKNOWN/);
  await assert.rejects(new CadReviewService(options).prepare('B000000002', 'pet'), /UNKNOWN/, 'unresolved outcome pauses new paid rechecks too');
  assert.equal(calls, 1);
});

function reviewSetup() {
  const root = tmp(), asin = 'B000000003', sop = new SopStore(root);
  sop.addBoutiqueItem({ asin });
  const draft = generateModelDraft({ asin, template: 'organizer_tray' }, root);
  sop.updateBoutiqueItem(asin, { model_draft: draft });
  const provider = { identity: 'boundary-account', quote: async () => ({ cost: 8, balance: 100 }), scan: async () => ({ scanned: true, matches: [] }) };
  const service = new CadReviewService({ dataDir: root, sop, roots: [root], provider: () => provider });
  return { root, asin, sop, draft, provider, service };
}
test('changed render invalidates model and RFQ; late response cannot certify a replacement image', async () => {
  const { asin, sop, draft, provider, service } = reviewSetup();
  await service.render(asin, async () => Buffer.from('original'));
  const q = await service.prepare(asin, 'pet');
  await service.run({ ...q, approved: true, budget: 8 });
  await service.render(asin, async () => Buffer.from('replacement'));
  assert.equal(sop.state.boutique.items[0].model_draft.design_recheck, null);
  assert.doesNotMatch(fs.readFileSync(draft.files.techpack_md, 'utf8'), /No candidates returned/);
  const q2 = await service.prepare(asin, 'pet');
  let finish, started;
  const dispatched = new Promise(resolve => { started = resolve; });
  provider.scan = () => new Promise(resolve => { finish = resolve; started(); });
  const job = service.run({ ...q2, approved: true, budget: 8 });
  await dispatched;
  await service.render(asin, async () => Buffer.from('third-image'));
  finish({ scanned: true, matches: [] });
  await assert.rejects(job, /STALE_MODEL/);
  assert.equal(sop.state.boutique.items[0].model_draft.design_recheck, null);
  assert.equal(service.receipts.get(q2.fingerprint).status, 'completed', 'paid outcome retained without attaching it to a new model');
});
test('paths, stale approvals, invalid prices and account changes fail before dispatch', async () => {
  const { asin, service, provider, draft } = reviewSetup();
  let calls = 0; provider.scan = async () => { calls++; return { scanned: true }; };
  assert.throws(() => service.checkedFile(path.join(tmp(), 'missing')), /ENOENT/);
  const outside = path.join(tmp(), 'outside.stl'); fs.writeFileSync(outside, fs.readFileSync(draft.files.stl));
  assert.throws(() => service.checkedFile(outside), /PATH_REJECTED/);
  assert.throws(() => service.checkedFile('../outside'), /PATH_REJECTED/);
  await assert.rejects(service.prepare(asin, 'arbitrary'), /CATEGORY_REQUIRED/);
  await service.render(asin, async () => Buffer.from('original'));
  provider.quote = async () => ({ cost: NaN, balance: 100 });
  await assert.rejects(service.prepare(asin, 'pet'), /PRICE/);
  provider.quote = async () => ({ cost: 8, balance: 7 });
  await assert.rejects(service.prepare(asin, 'pet'), /BALANCE/);
  provider.quote = async () => ({ cost: 8, balance: 100 });
  const q = await service.prepare(asin, 'pet');
  await assert.rejects(service.run({ ...q, fingerprint: 'wrong', approved: true, budget: 8 }), /STALE_APPROVAL/);
  provider.quote = async () => ({ cost: 9, balance: 100 });
  await assert.rejects(service.run({ ...q, approved: true, budget: 8 }), /BUDGET_EXCEEDED/);
  provider.quote = async () => { provider.identity = 'changed-account'; return { cost: 8, balance: 100 }; };
  await assert.rejects(service.run({ ...q, approved: true, budget: 8 }), /STALE_APPROVAL/);
  assert.equal(calls, 0);
});
test('reading an externally edited mesh clears the stale compliance badge and exported report', async () => {
  const { asin, service, draft, sop } = reviewSetup();
  await service.render(asin, async () => Buffer.from('original'));
  const q = await service.prepare(asin, 'pet'); await service.run({ ...q, approved: true, budget: 8 });
  const mesh = fs.readFileSync(draft.files.stl); mesh.writeFloatLE(mesh.readFloatLE(96) + 2, 96); fs.writeFileSync(draft.files.stl, mesh);
  service.read(asin);
  assert.equal(sop.state.boutique.items[0].model_draft.design_recheck, null);
  assert.doesNotMatch(formatBoutiqueBriefMarkdown(sop.state.boutique), /No candidates returned/);
});
test('new drafts never overwrite existing same-second meshes or recheck files', () => {
  const root = tmp(), spec = { asin: 'B000000004' };
  const a = generateModelDraft(spec, root), b = generateModelDraft(spec, root);
  assert.notEqual(a.files.dir, b.files.dir);
  assert(fs.existsSync(a.files.stl) && fs.existsSync(b.files.stl));
});
