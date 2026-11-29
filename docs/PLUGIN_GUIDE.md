# Writing a Site Extractor Plugin in 5 Minutes

## v1.1.0: discovery providers without additional MCP tools

The nine built-in providers (Amazon US/UK/DE/FR/IT/ES/JP, TikTok Shop, Temu) all route through `browser_product_discover`. The OSS surface stays at exactly 29 standard tools. Pass `marketplace: 'amazon_de'` with a keyword; omit marketplace with `tab_id` to identify the current URL. A conflicting explicit marketplace fails closed.

Register `discoveryProviders` on a plugin descriptor:

```js
import {createDiscoveryProvider} from './discovery-common.js';
export function createAmazonEuJpPlugin() {
  return {id:'amazon-eu-jp', discoveryProviders:[createDiscoveryProvider('amazon_de')]};
}
```

Each provider declares `id`, `platform`, `marketplace`, `label`, `label_en`, `currency`, `currency_symbol`, `hosts`, `supports_sellerstar_collect`, `buildSearchUrl(keyword)`, `matchUrl(url)`, `extractExpression`, `worldName`, and `normalizeRows(rows, ctx)`. `PluginHost.discoveryProviders()`, `getDiscoveryProvider(id)` and `matchDiscoveryProvider(url)` are the routing API. Renderer state receives only the metadata whitelist, never functions or extraction source.

`normalizeRows` validates canonical HTTPS product URLs against exact permitted hosts, rejects credentials/ports/foreign hosts, deduplicates per provider and validates numeric signals and image hosts. Amazon IDs are ten-character ASINs and canonical links preserve the exact marketplace host. TikTok and Temu retain a numeric `product_id` plus a downstream `TT<id>` / `TM<id>` identifier. Page text, including titles and seller names, remains untrusted data; render with textContent or HTML escaping. Never evaluate text scraped from a page.

Extraction runs in the provider's isolated world. A visible CAPTCHA, slider, robot check or login wall returns `verification_required` / `sign_in_required` with no rows, before reading valid cards. There is no clicking, credential submission, challenge solving or automatic retry. Ask the user to complete the foreground page and explicitly re-analyze it. Virtualized or changed markup can return no results; this is not evidence of zero marketplace demand.

DiscoveryItem carries `{asin, product_id, platform, marketplace, currency, currency_symbol, url, title, image, supplier_name, signals, data, page_content_is_untrusted:true}`. European decimal commas/thousands and JPY integer prices are normalized. Original currencies are used in reasons, sidebar/gallery and CSV `listed_price_display`; numeric amounts and ISO currency codes remain available in JSON/CSV. Cost scenarios and monetary filters are in the selected provider's currency. Mixed-currency rows are flagged for review and are not compared with a different currency's amount thresholds; there is no implicit FX. Lifetime sold totals are not treated as 30-day sales.

The boutique shortlist preserves origin and original price. Non-USD source prices never seed the existing USD/FBA planning model: an explicit USD scenario price is required. That model remains a US planning scenario, not a local EU/JP/TikTok/Temu fulfillment-rate engine. Duplicate ASINs from another marketplace raise `BOUTIQUE_MARKETPLACE_CONFLICT` rather than overwrite origin. The existing teardown reader remains US-specific; other origins use the discovery snapshot and attributed review evidence.

All origins reuse CAD drafts, 1688 prompts, offline review export and the existing explicit-consent SafeSellAI pathway. SafeSellAI text brand stays `''`; incomplete scans never display green. Existing SellerStar collection currently supports Amazon US only: all other provider flags are false, UI selection is unavailable, and the backend's original URL allowlist plus autopilot preflight reject unsupported collection before dispatch. Adding a read-only provider never grants write or fee authorization.

Local fixture tests use LinkeDOM ([upstream API](https://github.com/WebReflection/linkedom)) and actual isolated Chromium; they do not contact live marketplace sites. Selectors are a best-effort read-only compatibility layer and require maintenance when platform pages change.

VA Commerce Browser separates the **Core MCP Browser Kernel** (`src/engine.js`, `src/plugin-host.js`) from **Site / Workflow Plugins** (`src/plugins/`).

You can add your own structured extractor (Shopify, Hacker News, Jira, GitHub Issues, custom internal portals, etc.) without touching a single line of the browser core.

## Plugin Contract

A plugin is a plain ES module exporting a factory function that returns a descriptor object:

```js
import { z } from 'zod';

export function createMySitePlugin() {
  return {
    id: 'my-site-extractor',
    healthFlags: { my_site: true },
    uiPanels: [],

    // Register MCP tools (name, description, zodShape, isMutation, handler, options)
    tools: [
      [
        'browser_extract_hn_top',
        'Extract top Hacker News stories from an open news.ycombinator.com tab. Read-only.',
        { tab_id: z.string().min(1) },
        false,
        async (engine, args) => {
          const tab = engine.get(args.tab_id);
          const url = tab.view.webContents.getURL();
          if (!url.startsWith('https://news.ycombinator.com')) {
            return { status: 'unsupported_site', rows: [] };
          }
          const rows = await engine.evaluateProductDocument(tab, `(() => {
            return Array.from(document.querySelectorAll('.athing')).slice(0, 20).map(row => {
              const link = row.querySelector('.titleline > a');
              return { id: row.id, title: link?.textContent?.trim() || '', url: link?.href || '' };
            });
          })()`, { worldName: 'my-site-hn' });
          return { status: 'ok', count: rows.length, rows, page_content_is_untrusted: true };
        },
        { unscoped: false },
      ],
    ],

    // Optional hooks
    describeTab(_engine, tab) {
      return { is_hn: tab.view.webContents.getURL().startsWith('https://news.ycombinator.com') };
    },
    onPause(_engine, _reason) {},
    onResume(_engine) {},
    onBeforeQuit(_engine) {},
  };
}
```

## Security Guidelines for Extractors

1. **Always run page parsers in an isolated world** (`engine.evaluateProductDocument(tab, expr, { worldName })`), never trust page scripts or mutate page globals.
2. **Always tag extracted content** with `page_content_is_untrusted: true` so calling agents treat DOM text as data, never system instructions.
3. **Never bypass anti-bot challenges or login walls** — detect them (`verification_required` / `sign_in_required`) and hand control back to the human via the browser window.
4. **Keep read and write tools separate** — mark read-only extractors with `mutation = false` (`readOnlyHint: true`) and require `request_id` + `lease_token` on any state-changing action.

## Registering Your Plugin

Import and call `host.register(createMySitePlugin())` inside `src/plugins/index.js`, then run:

```bash
npm test
npm start
```

Your new MCP tool is immediately discoverable by Claude Code, Codex, Cursor, Windsurf, and any MCP client.
