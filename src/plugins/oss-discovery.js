import { z } from 'zod';
import { discoverProducts, exportDiscoveryReport } from '../product-discovery.js';
import {createDiscoveryProvider} from './discovery-common.js';
import {productCandidatesExpression} from '../product-candidates.js';
import {MARKETPLACES,validDiscoveryId} from '../discovery-schema.js';

const metric = z.number().min(0).max(1000000000).optional();
const dateField = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const amazonAsin = z.string().refine(validDiscoveryId);

export const discoveryArgs = {
  marketplace:z.enum(MARKETPLACES.map(m=>m.id)).optional(),
  tab_id: z.string().min(1).optional(),
  intent: z.string().max(1000).optional(),
  keyword: z.string().trim().min(1).max(120).optional(),
  price_min: metric,
  price_max: metric,
  demand_min: metric,
  competition_max: metric,
  reviews_max: metric,
  rating_min: z.number().min(0).max(5).optional(),
  listing_age_days_max: metric,
  exposure_min: metric,
  min_contribution: metric,
  target_profit: metric,
  scenario_unit_cost: metric,
  require_ip_review: z.boolean().optional(),
  fulfillment: z.enum(['fba', 'fbm', 'either']).optional(),
  strategy: z.enum(['balanced', 'profit', 'trend']).optional(),
  evidence: z.array(z.object({
    asin: amazonAsin,
    currency:z.enum(['USD','GBP','EUR','JPY','CNY','CAD','AUD']).optional(),
    source: z.string().trim().min(1).max(100),
    as_of: dateField,
    sales_30d: metric,
    searches_30d: metric,
    effective_competitors: metric,
    peer_density: metric,
    impressions_30d: metric,
    listed_at: dateField.optional(),
    trend_pct: z.number().min(-100).max(1000000).optional(),
    unit_variable_cost: metric,
    own_sales_scenario: metric,
    fulfillment: z.enum(['fba', 'fbm', 'either']).optional(),
    risk: z.enum(['reviewed', 'high', 'unknown']).optional(),
    source_url: z.string().url().regex(/^https:\/\//i).max(1000).optional(),
  }).strict()).max(30).optional(),
};

export function createOssDiscoveryPlugin({ mode = 'oss' } = {}) {
  const description = mode === 'oss'
    ? 'Discover products on Amazon US/UK/DE/FR/IT/ES/JP, TikTok Shop or Temu. Optional marketplace defaults to amazon_us; tab_id auto-detects the current URL. Native currencies; unknown fields remain unknown. Read-only marketplace extraction; challenges and login walls stop for human completion.'
    : 'Discover products on Amazon US/UK/DE/FR/IT/ES/JP, TikTok Shop or Temu using a keyword or existing tab. Native currencies; unknown fields remain unknown. Never collects items. Only supported Amazon US links can enter SellerStar after explicit confirmation. Challenges and login walls stop for human completion.';

  return {
    id: 'oss-discovery',
    discoveryProviders:[createDiscoveryProvider('amazon_us',{extractExpression:productCandidatesExpression})],
    healthFlags: { product_discovery: true },
    uiPanels: ['product-discovery'],
    tools: [
      [
        'browser_product_discover',
        description,
        discoveryArgs,
        true,
        (engine, args) => discoverProducts(engine, args),
        { unscoped: true },
      ],
    ],
    ipcHandlers: {
      'product-discovery': (payload, { engine }) =>
        engine.execute('browser_product_discover', z.object(discoveryArgs).strict().parse(payload), 'local-user'),
      'discovery-export': (payload, { engine, downloadDir }) => {
        const parsed = z.object({
          format: z.enum(['csv', 'json']),
          result: z.object({
            observed_at: z.string().optional(),
            plan: z.record(z.string(), z.unknown()).optional(),
            items: z.array(z.record(z.string(), z.unknown())).max(100),
          }).passthrough(),
        }).strict().parse(payload);
        return exportDiscoveryReport(parsed.result, parsed.format, downloadDir || engine.dataDir);
      },
    },
  };
}
