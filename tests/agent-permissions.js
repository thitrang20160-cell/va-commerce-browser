import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  AgentSecretPermissions,
  LOCAL_CLIPBOARD_ORIGIN,
  maskSecret,
} from '../src/agent-permissions.js';
import { ReceiptStore } from '../src/receipt-store.js';
import { ossDefinitions, coreDefinitions } from '../src/tools.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const mkTmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'vamoon-agent-perm-'));

test('maskSecret never leaks interior secret characters', () => {
  assert.equal(maskSecret(''), '');
  assert.equal(maskSecret('abc123'), '******');
  assert.equal(maskSecret('sk-1234567'), 'sk****67');
  const key = 'sxk_live_146f8e701740b332717092c7d542a9d17141ddf376167336';
  const masked = maskSecret(key);
  assert.equal(masked, 'sxk_****7336');
  assert.ok(!masked.includes('146f8e70'));
  assert.ok(!masked.includes('d542a9d1'));
});

test('AgentSecretPermissions defaults to ask + blockRemote and enforces hard deny / remote blocks', async () => {
  const dir = mkTmp();
  try {
    const store = new AgentSecretPermissions(dir);
    assert.equal(store.mode, 'ask');
    assert.equal(store.blockRemote, true);
    assert.deepEqual(store.describe().sites, []);

    // Remote relay is blocked by default even before prompting.
    let prompted = 0;
    await assert.rejects(
      () => store.authorize({
        client: 'workbuddy-remote',
        remote: true,
        origin: 'https://portal.safesellai.com',
        scope: 'clipboard_read',
        action: 'browser_secret_copy',
        promptFn: async () => { prompted++; return 'once'; },
      }),
      err => err.code === 'REMOTE_SECRET_BLOCKED'
    );
    assert.equal(prompted, 0);

    // Explicitly unlocking remote permits prompt flow.
    store.setBlockRemote(false);
    const res = await store.authorize({
      client: 'workbuddy-remote',
      remote: true,
      origin: 'https://portal.safesellai.com',
      scope: 'clipboard_read',
      action: 'browser_secret_copy',
      promptFn: async () => { prompted++; return 'once'; },
    });
    assert.equal(res.grant, 'once');
    assert.equal(prompted, 1);

    // Pre-grant site, then verify global deny mode overrides even trusted sites.
    store.setSiteScope('https://portal.safesellai.com', 'clipboard_read', true);
    store.setMode('deny');
    await assert.rejects(
      () => store.authorize({
        client: 'antigravity',
        origin: 'https://portal.safesellai.com',
        scope: 'clipboard_read',
        action: 'browser_secret_copy',
        promptFn: async () => 'once',
      }),
      err => err.code === 'SECRET_PERMISSION_DENIED'
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('ask mode supports deny, once, 10-min temporary expiry, persistent site grants, and revocation', async () => {
  const dir = mkTmp();
  let now = Date.parse('2026-12-05T13:00:00Z');
  try {
    const store = new AgentSecretPermissions(dir, { clock: () => now, tempGrantMs: 10 * 60 * 1000 });
    const origin = 'https://modelscope.cn';

    // 1) User denies
    await assert.rejects(
      () => store.authorize({ client: 'codex', origin, scope: 'clipboard_read', action: 'browser_secret_copy', promptFn: async () => 'deny' }),
      err => err.code === 'SECRET_PERMISSION_DENIED'
    );

    // 2) User allows once -> prompts again next time
    let prompts = 0;
    const gOnce = await store.authorize({
      client: 'codex', origin, scope: 'clipboard_read', action: 'browser_secret_copy',
      promptFn: async () => { prompts++; return 'once'; },
    });
    assert.equal(gOnce.grant, 'once');
    assert.equal(prompts, 1);
    await store.authorize({
      client: 'codex', origin, scope: 'clipboard_read', action: 'browser_secret_copy',
      promptFn: async () => { prompts++; return 'temp'; },
    });
    assert.equal(prompts, 2);

    // 3) Temp grant avoids prompting within 10 minutes
    now += 9 * 60 * 1000;
    const gTemp = await store.authorize({
      client: 'codex', origin, scope: 'clipboard_read', action: 'browser_secret_copy',
      promptFn: async () => { prompts++; return 'deny'; },
    });
    assert.equal(gTemp.grant, 'temp');
    assert.equal(prompts, 2);

    // Different scope still prompts!
    await assert.rejects(
      () => store.authorize({
        client: 'codex', origin, scope: 'protected_field_read', action: 'browser_secret_read:element',
        promptFn: async () => { prompts++; return 'deny'; },
      }),
      err => err.code === 'SECRET_PERMISSION_DENIED'
    );
    assert.equal(prompts, 3);

    // Expired temp grant re-prompts
    now += 2 * 60 * 1000;
    const gSite = await store.authorize({
      client: 'codex', origin, scope: 'clipboard_read', action: 'browser_secret_copy',
      promptFn: async (req) => { assert.equal(req.canPersist, true); prompts++; return 'site'; },
    });
    assert.equal(gSite.grant, 'site');
    assert.equal(prompts, 4);

    // Persisted across reload
    const reloaded = new AgentSecretPermissions(dir, { clock: () => now });
    assert.equal(reloaded.hasSiteGrant(origin, 'clipboard_read'), true);
    assert.equal(reloaded.hasSiteGrant(origin, 'protected_field_read'), false);

    // allow_trusted silently denies untrusted sites without prompting
    reloaded.setMode('allow_trusted');
    let trustedPrompts = 0;
    const okTrusted = await reloaded.authorize({
      client: 'antigravity', origin, scope: 'clipboard_read', action: 'browser_secret_copy',
      promptFn: async () => { trustedPrompts++; return 'once'; },
    });
    assert.equal(okTrusted.grant, 'site');
    await assert.rejects(
      () => reloaded.authorize({
        client: 'antigravity', origin: 'https://untrusted.example.com', scope: 'clipboard_read', action: 'browser_secret_copy',
        promptFn: async () => { trustedPrompts++; return 'once'; },
      }),
      err => err.code === 'SECRET_PERMISSION_DENIED'
    );
    assert.equal(trustedPrompts, 0);

    // Unscoped local clipboard cannot be permanently persisted
    reloaded.setMode('ask');
    await assert.rejects(
      () => reloaded.authorize({
        client: 'antigravity', origin: LOCAL_CLIPBOARD_ORIGIN, scope: 'clipboard_read', action: 'browser_secret_read:clipboard',
        promptFn: async (req) => { assert.equal(req.canPersist, false); return 'site'; },
      }),
      err => err.code === 'SECRET_PERMISSION_DENIED'
    );

    // Revoke origin & verify reload
    reloaded.revokeOrigin(origin);
    const afterRevoke = new AgentSecretPermissions(dir, { clock: () => now });
    assert.equal(afterRevoke.hasSiteGrant(origin, 'clipboard_read'), false);
    assert.deepEqual(afterRevoke.describe().sites, []);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('TOCTOU validation, single-prompt lock, and zero-plaintext audit persistence', async () => {
  const dir = mkTmp();
  try {
    const store = new AgentSecretPermissions(dir);
    let pageValid = true;
    let releasePrompt;
    const first = store.authorize({
      client: 'antigravity',
      origin: 'https://dashscope.console.aliyun.com',
      scope: 'protected_field_read',
      action: 'browser_secret_read:element',
      verifyStillValid: () => (pageValid ? true : 'DOCUMENT_CHANGED'),
      promptFn: () => new Promise(resolve => { releasePrompt = resolve; }),
    });

    // Concurrent prompt is rejected immediately
    await assert.rejects(
      () => store.authorize({
        client: 'codex',
        origin: 'https://github.com',
        scope: 'clipboard_read',
        action: 'browser_secret_copy',
        promptFn: async () => 'once',
      }),
      err => err.code === 'PERMISSION_PROMPT_BUSY'
    );

    // Page navigates while waiting for human approval -> must fail even if human clicks "site"!
    pageValid = false;
    releasePrompt('site');
    await assert.rejects(() => first, err => err.code === 'DOCUMENT_CHANGED');
    assert.equal(store.hasSiteGrant('https://dashscope.console.aliyun.com', 'protected_field_read'), false);

    // Audit records masked preview only — never plaintext!
    const rawSecret = 'sk-prod-SUPER_SECRET_NEVER_WRITE_TO_DISK_987654321';
    store.recordAudit({
      client: 'antigravity',
      remote: false,
      origin: 'https://dashscope.console.aliyun.com',
      scope: 'clipboard_read',
      action: 'browser_secret_copy',
      decision: 'allowed_once',
      reason: 'configure connector',
      secretValue: rawSecret,
    });
    const auditRaw = fs.readFileSync(path.join(dir, 'agent-secret-audit.json'), 'utf8');
    assert.ok(!auditRaw.includes('SUPER_SECRET_NEVER_WRITE_TO_DISK'));
    assert.ok(auditRaw.includes('sk-p****4321'));
    assert.equal(store.describe().audit[0].length, rawSecret.length);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('MCP tools, dual HTML permission UIs, and structured browser_select error handling are wired', () => {
  const coreNames = coreDefinitions.map(([name]) => name);
  const ossNames = ossDefinitions.map(([name]) => name);
  const hasCommerce = fs.existsSync(path.join(root, 'src', 'plugins', 'oss-discovery.js'));
  assert.ok(coreNames.includes('browser_secret_copy'));
  assert.ok(coreNames.includes('browser_secret_read'));
  assert.equal(ossNames.length, hasCommerce ? 49 : 48);

  for (const rel of ['src/ui/index.html', 'src/ui/index.oss.html']) {
    const filePath = path.join(root, rel);
    if (rel === 'src/ui/index.oss.html' && !fs.existsSync(filePath)) continue;
    const html = fs.readFileSync(filePath, 'utf8');
    for (const id of [
      'agent-secret-card',
      'agent-secret-mode',
      'agent-secret-block-remote',
      'secret-site-box',
      'secret-scope-clipboard',
      'secret-scope-protected',
      'secret-allow-temp',
      'secret-revoke-site',
      'secret-grants-list',
      'secret-revoke-all',
      'secret-audit-list',
    ]) {
      assert.ok(html.includes(id), `${rel} missing element id: ${id}`);
    }
  }

  // Verify browser_select & browser_fill no longer throw untyped Error triggering false global pause.
  const engineSrc = fs.readFileSync(path.join(root, 'src', 'engine.js'), 'utf8');
  assert.ok(!engineSrc.includes("throw Error('Option not found')"));
  assert.ok(!engineSrc.includes("throw Error('Input is not editable')"));
  assert.ok(engineSrc.includes("fault('OPTION_NOT_FOUND'"));
  assert.ok(engineSrc.includes("this.pause('uncertain_outcome'"));
  assert.ok(engineSrc.includes('No node with given id found'));

  // Verify ReceiptStore reconciles legacy detached-node preflight receipts so browser doesn't boot paused.
  const rdir = mkTmp();
  try {
    fs.writeFileSync(path.join(rdir, 'receipts.json'), JSON.stringify({
      'antigravity:patrol-dismiss-modal-01': {
        request_id: 'patrol-dismiss-modal-01',
        tool: 'browser_click',
        status: 'unknown',
        at: '2026-12-05T13:25:47.512Z',
        client: 'antigravity',
        error: { code: 'ACTION_FAILED', message: 'No node with given id found' },
      },
    }));
    const rs = new ReceiptStore(rdir);
    assert.equal(rs.hasUncertain(), false);
    const fixed = rs.get('antigravity:patrol-dismiss-modal-01');
    assert.equal(fixed.status, 'failed');
    assert.equal(fixed.error.code, 'STALE_SNAPSHOT');
  } finally {
    fs.rmSync(rdir, { recursive: true, force: true });
  }
});
