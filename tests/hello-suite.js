import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { parseModuleManifest, parsePackManifest } from '../src/module-schema.js';
import { ModuleHost } from '../src/module-host.js';
import { ContextBus } from '../src/context-bus.js';

const suiteRoot = fileURLToPath(new URL('../examples/hello-suite', import.meta.url));

test('examples/hello-suite manifests conform strictly to vamoon.pack.v1 and vamoon.module.v1', () => {
  const pack = JSON.parse(fs.readFileSync(path.join(suiteRoot, 'vamoon-pack.json'), 'utf8'));
  const mod = JSON.parse(fs.readFileSync(path.join(suiteRoot, 'modules/research-notes/vamoon-module.json'), 'utf8'));
  const validPack = parsePackManifest(pack);
  const validMod = parseModuleManifest(mod);
  assert.equal(validPack.id, 'research-suite');
  assert.equal(validMod.id, 'research-notes');
  assert.deepEqual(validPack.modules.map(m => (typeof m === 'string' ? m : m.id)), ['research-notes']);
  assert.equal(fs.existsSync(path.join(suiteRoot, 'modules/research-notes/panel.html')), true);
  assert.equal(fs.existsSync(path.join(suiteRoot, 'modules/research-notes/workflow.js')), true);
});

test('examples/hello-suite mounts cleanly onto ModuleHost and writes typed ContextBus records', () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vamoon-hello-suite-'));
  try {
    const bus = new ContextBus();
    const host = new ModuleHost(dataDir, { contextBus: bus });
    const pack = JSON.parse(fs.readFileSync(path.join(suiteRoot, 'vamoon-pack.json'), 'utf8'));
    const mod = JSON.parse(fs.readFileSync(path.join(suiteRoot, 'modules/research-notes/vamoon-module.json'), 'utf8'));

    host.registerManifest(mod, { baseDir: path.join(suiteRoot, 'modules/research-notes') });
    host.registerPack(pack);
    for (const s of mod.schema_pack.schemas) bus.registerSchema(s.type, s.schema);

    assert.ok(host.listModules().some(m => m.id === 'research-notes'));
    assert.ok(host.listPacks().some(p => p.id === 'research-suite'));

    const now = new Date().toISOString();
    const record = bus.publish({
      envelope: 'va.record.v1',
      id: 'note-1',
      type: 'research.note.v1',
      profile_id: 'default',
      source_module: 'research-notes',
      created_at: now,
      updated_at: now,
      data: { title: 'VaMoon Core Open Architecture', summary: 'Domain-agnostic multi-agent browser kernel', tags: ['open-core'] },
    }, { callerModuleId: 'research-notes', callerPermissions: mod.permissions });
    assert.equal(record.type, 'research.note.v1');
    const rows = bus.query({ profileId: 'default', type: 'research.note.v1', callerPermissions: mod.permissions });
    assert.equal(rows.length, 1);
    assert.equal(rows[0].data.title, 'VaMoon Core Open Architecture');
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});
