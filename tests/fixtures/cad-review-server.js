import http from 'node:http';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod';

// Local contract fixture only. No credentials, external requests, billable scans or fallback hosts.
export async function startReviewFixture() {
  const state = { calls: [], cost: 8, balance: 100, scenario: 'clear' };
  const httpServer = http.createServer(async (req, res) => {
    if (req.method !== 'POST') { res.writeHead(405); res.end(); return; }
    const chunks = []; for await (const chunk of req) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString());
    const server = new McpServer({ name: 'isolated-safesell-contract-fixture', version: '1' });
    const reply = data => ({ content: [{ type: 'text', text: JSON.stringify(data) }] });
    server.tool('website_tools', '', { feature: z.string() }, async args => {
      state.calls.push({ name: 'website_tools', args });
      return reply({ operations: [{ method: 'POST', path: '/api/patents/ai-image-search' }] });
    });
    server.tool('get_balance', '', {}, async () => {
      state.calls.push({ name: 'get_balance' });
      return reply({ status: 200, data: { totalRemaining: state.balance, pricing: { imageCheckBatch: state.cost } } });
    });
    server.tool('website_request', '', { method: z.string(), path: z.string(), body: z.record(z.string(), z.any()), files: z.array(z.object({ field: z.string(), name: z.string(), mimeType: z.string(), base64: z.string() })) }, async args => {
      state.calls.push({ name: 'website_request', args });
      if (state.scenario === 'http-error') return reply({ status: 403, data: { error: 'denied' } });
      return reply({ status: 200, data: { routeTaken: state.scenario === 'unscanned' ? 'none' : 'clip', scanned: state.scenario !== 'unscanned', results: state.scenario === 'high' ? [{ patent_number: 'USD123456S1', title: 'Storage tray', similarity: 0.91 }] : [] } });
    });
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on('close', () => { void transport.close(); void server.close(); });
    await server.connect(transport); await transport.handleRequest(req, res, body);
  });
  await new Promise(resolve => httpServer.listen(0, '127.0.0.1', resolve));
  return { state, url: `http://127.0.0.1:${httpServer.address().port}/mcp`, close: () => new Promise(resolve => httpServer.close(resolve)) };
}
