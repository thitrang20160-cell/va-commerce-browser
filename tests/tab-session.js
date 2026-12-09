import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { randomUUID } from 'node:crypto';
import test from 'node:test';

// main.js boots Electron; isolate its actual shutdown callback for fault injection.
const main = fs.readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
const start = main.indexOf('function saveTabs() {');
const end = main.indexOf('\nfunction buildConnectorInfo()', start);
assert(start >= 0 && end > start, 'Locate the production saveTabs callback');
const source = main.slice(start, end);
const live = (id, extra = {}) => ({ id, view: { webContents: {
  isDestroyed: () => false, getURL: () => 'https://example.com/' + id,
} }, ...extra });

function fixture(t, rows, { active = 'second', fsOverride = {}, absentEngine = false } = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'va-tab-session-unit-'));
  t.after(() => {
    assert.equal(path.dirname(path.resolve(dataDir)), path.resolve(os.tmpdir()));
    assert(path.basename(dataDir).startsWith('va-tab-session-unit-'));
    fs.rmSync(dataDir, { recursive: true, force: true });
  });
  const prior = '{"urls":["https://example.com/previous"],"active_index":0}';
  fs.writeFileSync(path.join(dataDir, 'tabs.json'), prior);
  const warnings = [];
  const context = vm.createContext({
    engine: absentEngine ? undefined : { tabs: new Map(rows.map((row, i) => [i, row])), active },
    fs: { ...fs, ...fsOverride }, path, dataDir, randomUUID,
    console: { warn: (...args) => warnings.push(args) },
  });
  vm.runInContext(source, context);
  return {
    run: () => vm.runInContext('saveTabs()', context), warnings, dataDir, prior,
    read: () => JSON.parse(fs.readFileSync(path.join(dataDir, 'tabs.json'), 'utf8')),
    raw: () => fs.readFileSync(path.join(dataDir, 'tabs.json'), 'utf8'),
  };
}

test('Shutdown tolerates a missing engine before startup completed', t => {
  const f = fixture(t, [], { absentEngine: true }); f.run(); assert.equal(f.raw(), f.prior);
});

test('Detached views and destroyed contents do not discard healthy tabs or their active index', t => {
  const f = fixture(t, [undefined, { id: 'no-view' }, { view: {} }, live('first'),
    live('destroyed', { view: { webContents: { isDestroyed: () => true } } }), live('second')]);
  assert.doesNotThrow(f.run);
  assert.deepEqual(f.read(), { urls: ['https://example.com/first', 'https://example.com/second'], active_index: 1 });
});

test('Disposed native getters and getURL failures cannot abort the rest of the snapshot', t => {
  const view = {}; Object.defineProperty(view, 'webContents', { get() { throw Error('Object has been destroyed'); } });
  const f = fixture(t, [{ view }, live('throwing', { view: { webContents: {
    isDestroyed: () => false, getURL() { throw Error('Object has been destroyed'); },
  } } }), live('second')]);
  f.run(); assert.deepEqual(f.read(), { urls: ['https://example.com/second'], active_index: 0 });
});

test('A WebContents getter becoming unavailable after its first read still preserves the tab', t => {
  const row = live('second'), contents = row.view.webContents; let reads = 0;
  Object.defineProperty(row.view, 'webContents', { get() { return ++reads === 1 ? contents : undefined; } });
  const f = fixture(t, [row]); f.run();
  assert.equal(reads, 1); assert.deepEqual(f.read().urls, ['https://example.com/second']);
});

test('Background batch tabs stay excluded while an active batch tab stays restorable', t => {
  const f = fixture(t, [live('hidden-batch', { batchOwned: true }), live('first'), live('second', { batchOwned: true })]);
  f.run(); assert.deepEqual(f.read(), { urls: ['https://example.com/first', 'https://example.com/second'], active_index: 1 });
});

test('Repeated shutdown after all views were released keeps the previous usable session', t => {
  const f = fixture(t, [undefined, { view: {} }]); f.run(); f.run(); assert.equal(f.raw(), f.prior);
});

test('Loading tabs without a URL are excluded and a missing active tab has index -1', t => {
  const f = fixture(t, [live('loading', { view: { webContents: { isDestroyed: () => false, getURL: () => '' } } }), live('first')]);
  f.run(); assert.deepEqual(f.read(), { urls: ['https://example.com/first'], active_index: -1 });
});

test('Failed atomic replacement preserves the previous session and removes its temporary file', t => {
  const f = fixture(t, [live('second')], { fsOverride: {
    renameSync() { throw Object.assign(Error('Fixture access denied'), { code: 'EACCES' }); },
  } });
  f.run(); assert.equal(f.raw(), f.prior); assert.equal(f.warnings.length, 1);
  assert.deepEqual(fs.readdirSync(f.dataDir), ['tabs.json']);
});

test('A partial write failure closes its descriptor and retains the old session', t => {
  let openedDescriptor;
  const f = fixture(t, [live('second')], { fsOverride: {
    openSync(...args) { openedDescriptor = fs.openSync(...args); return openedDescriptor; },
    writeFileSync(fd) { fs.writeSync(fd, '{"urls":'); throw Object.assign(Error('Fixture disk full'), { code: 'ENOSPC' }); },
  } });
  f.run(); assert.equal(f.raw(), f.prior); assert.equal(f.warnings.length, 1);
  assert.throws(() => fs.fstatSync(openedDescriptor), { code: 'EBADF' });
  assert.deepEqual(fs.readdirSync(f.dataDir), ['tabs.json']);
});

test('Unable to create a temporary file is reported without touching the saved session', t => {
  const f = fixture(t, [live('second')], { fsOverride: {
    openSync() { throw Object.assign(Error('Fixture access denied'), { code: 'EACCES' }); },
  } });
  f.run(); assert.equal(f.raw(), f.prior); assert.equal(f.warnings.length, 1);
  assert.deepEqual(fs.readdirSync(f.dataDir), ['tabs.json']);
});

// engine.js boots Electron; isolate its actual tab-close methods for deterministic unit tests.
const engineSrc = fs.readFileSync(new URL('../src/engine.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const aliveStart = engineSrc.indexOf('  isTabAlive(t) {');
const aliveEnd = engineSrc.indexOf('\n  get(id) {', aliveStart);
const closeStart = engineSrc.indexOf('  closeTab(id) {');
const closeEnd = engineSrc.indexOf('\n}\n', closeStart) >= 0 ? engineSrc.indexOf('\n}\n', closeStart) : engineSrc.lastIndexOf('\n}');
assert(aliveStart >= 0 && aliveEnd > aliveStart, 'Locate production isTabAlive/pickAdjacentAliveTab/cleanupDestroyedTab');
assert(closeStart >= 0 && closeEnd > closeStart, 'Locate production closeTab');
const TabCloseHarness = vm.runInNewContext(`(class TabCloseHarness {
  constructor(rows, active) {
    this.tabs = new Map(rows.map(r => [r.id, r]));
    this.active = active;
    this.renderingTabs = new Set();
    this.watches = { ended: [], endTab(id, reason) { this.ended.push([id, reason]); } };
    this.window = { isDestroyed: () => false, contentView: { removed: [], removeChildView(v) { this.removed.push(v); } } };
    this.activated = [];
    this.emits = 0;
  }
  activate(id) { this.active = id; this.activated.push(id); this.emit(); }
  emit() { this.emits += 1; }
${engineSrc.slice(aliveStart, aliveEnd)}
${engineSrc.slice(closeStart, closeEnd)}
})`, { fault: (code, message) => Object.assign(new Error(message), { code }) });

const tabNode = (id, { alive = true, onClose } = {}) => {
  let destroyed = !alive;
  return {
    id,
    view: {
      webContents: {
        isDestroyed: () => destroyed,
        close: () => { destroyed = true; onClose?.(); },
      },
    },
  };
};

test('Closing an active tab selects its left neighbor, or right neighbor if no left tab exists', () => {
  const h = new TabCloseHarness([tabNode('a'), tabNode('b'), tabNode('c'), tabNode('d')], 'c');
  h.closeTab('c');
  assert.equal(h.active, 'b', 'middle tab falls back to immediate left neighbor');
  h.closeTab('b');
  assert.equal(h.active, 'a', 'repeated close keeps moving left');
  h.closeTab('a');
  assert.equal(h.active, 'd', 'leftmost tab falls back to immediate right neighbor');
  h.closeTab('d');
  assert.equal(h.active, null, 'closing the last tab clears active');
  assert.equal(h.emits, 4, 'each close emits once without duplicate broadcasts');
});

test('Closing the rightmost active tab selects its left neighbor and skips destroyed tabs', () => {
  const h1 = new TabCloseHarness([tabNode('a'), tabNode('b'), tabNode('c')], 'c');
  h1.closeTab('c');
  assert.equal(h1.active, 'b');

  const h2 = new TabCloseHarness([tabNode('a'), tabNode('dead-left', { alive: false }), tabNode('c'), tabNode('d')], 'c');
  h2.closeTab('c');
  assert.equal(h2.active, 'a', 'skips destroyed neighbor on the left to pick nearest alive left');

  const h3 = new TabCloseHarness([tabNode('dead-left', { alive: false }), tabNode('b'), tabNode('dead-right', { alive: false }), tabNode('d')], 'b');
  h3.closeTab('b');
  assert.equal(h3.active, 'd', 'falls back to nearest alive right when no alive left exists');
});

test('Closing an inactive tab leaves the current active tab unchanged', () => {
  const h = new TabCloseHarness([tabNode('a'), tabNode('b'), tabNode('c')], 'c');
  h.closeTab('a');
  assert.equal(h.active, 'c');
  h.closeTab('b');
  assert.equal(h.active, 'c');
});

test('cleanupDestroyedTab also selects left neighbor first and right neighbor when leftmost', () => {
  const h = new TabCloseHarness([tabNode('a'), tabNode('b'), tabNode('c')], 'b');
  h.cleanupDestroyedTab('b');
  assert.equal(h.active, 'a');
  h.cleanupDestroyedTab('a');
  assert.equal(h.active, 'c');
  h.cleanupDestroyedTab('c');
  assert.equal(h.active, null);
});

test('closeTab handles cascading synchronous neighbor destruction during webContents.close', () => {
  let harness;
  const rows = [
    tabNode('a'),
    tabNode('b'),
    tabNode('c', { onClose: () => harness.cleanupDestroyedTab('b') }),
    tabNode('d'),
  ];
  harness = new TabCloseHarness(rows, 'c');
  harness.closeTab('c');
  assert.equal(harness.active, 'a');
});
