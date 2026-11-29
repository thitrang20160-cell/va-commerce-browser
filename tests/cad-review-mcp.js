import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createSafeSellDesignProvider } from '../src/product-hub.js';
import { normalizeDesignRecheck } from '../src/cad-review.js';
import { startReviewFixture } from './fixtures/cad-review-server.js';

test('real MCP transport reads price and uploads design-only PNG; all three outcomes preserved', async () => {
  const fixture = await startReviewFixture();
  try {
    const provider = createSafeSellDesignProvider({ url: fixture.url, token: 'fixture-only' });
    assert.deepEqual(await provider.quote(), { cost: 8, balance: 100 });
    for (const [scenario, expected] of [['clear', 'clear'], ['high', 'review'], ['unscanned', 'unscanned']]) {
      fixture.state.scenario = scenario;
      const report = normalizeDesignRecheck(await provider.scan({ image: 'data:image/png;base64,AAAA', category: 'kitchen utensil' }));
      assert.equal(report.status, expected);
    }
    const posts = fixture.state.calls.filter(c => c.name === 'website_request');
    assert.equal(posts.length, 3);
    for (const { args } of posts) {
      assert.equal(args.path, '/api/patents/ai-image-search'); assert.equal(args.body.patent_types, 'design');
      assert.equal(args.files[0].base64, 'AAAA'); assert.equal(args.files[0].field, 'image');
      assert.equal(args.body.brand, undefined); // No text request at all.
    }
    fixture.state.scenario = 'http-error';
    await assert.rejects(provider.scan({ image: 'data:image/png;base64,AAAA', category: 'pet' }), /REQUEST_FAILED/);
  } finally { await fixture.close(); }
});
test('missing capability, incomplete quote and HTTP errors stop before a paid upload', async () => {
  let upload = 0;
  const p = createSafeSellDesignProvider({ url: 'https://example.invalid/mcp' }, async name => {
    if (name === 'website_request') upload++;
    return name === 'website_tools' ? { operations: [] } : {};
  });
  await assert.rejects(p.quote(), /UNAVAILABLE/); assert.equal(upload, 0);
  const noPrice = createSafeSellDesignProvider({ url: 'https://example.invalid/mcp' }, async name => name === 'website_tools' ? { operations: [{ method: 'POST', path: '/api/patents/ai-image-search' }] } : { totalRemaining: 100 });
  await assert.rejects(noPrice.quote(), /PRICE/);
});
