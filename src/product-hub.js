import fs from 'node:fs';
import {formatDiscoveryMoney} from './discovery-schema.js';
import { randomUUID, createHash } from 'node:crypto';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

export const HUB_SERVICES = [
  {
    id: 'safesellai',
    name: 'SafeSellAI 侵权全查',
    nameEn: 'SafeSellAI IP Compliance',
    defaultUrl: 'https://safesellai.com/mcp',
    description: '865万商标库 + 18,726起TRO + 64.5万外观专利图搜 + 涉诉版权库',
    descriptionEn: 'Trademark, TRO, Design Patent image search, Copyright & Logo vision',
    portalFallback: true,
  },
  {
    id: 'sellerlens',
    name: 'SellerLens 精品分析',
    nameEn: 'SellerLens Market Intel',
    defaultUrl: 'http://127.0.0.1:18988/mcp',
    description: '九站468万词库 + ABA/5年趋势 + 8/9维量化评分 + GO/WAIT/NO-GO决策',
    descriptionEn: '4.68M keywords, ABA & 5y Trends, 9-dim market score & GO/NO-GO verdict',
    portalFallback: true,
  },
  {
    id: 'sourcing_1688',
    name: '1688 货源寻源 MCP',
    nameEn: '1688 Sourcing MCP',
    defaultUrl: '',
    description: '以图找同款 / 源头工厂比价（未配置时复用塞星 1688 找货工作台或 1688 Skill）',
    descriptionEn: 'Image/keyword factory sourcing (falls back to ERP workbench or 1688 Skill)',
    portalFallback: true,
  },
  {
    id: 'cad_draft',
    name: '📐 模型草稿 CAD MCP',
    nameEn: '📐 Parametric CAD Draft MCP',
    defaultUrl: 'http://127.0.0.1:18990/mcp',
    description: '参数化模型草稿 (.STEP/.STL/.DXF + DFM + 克重 + RFQ)，可接 CadQuery/FreeCAD/Onshape/Tripo MCP，未配置时用内置引擎',
    descriptionEn: 'Parametric STEP/STL/DXF draft & DFM check (plug CadQuery/FreeCAD/Onshape MCP or use built-in engine)',
    portalFallback: false,
    builtinFallback: true,
  },
];

export function validateMcpUrl(raw) {
  const value = String(raw || '').trim();
  if (!value) return '';
  const u = new URL(value);
  const isLoopback = ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname);
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && isLoopback)) {
    throw new Error('MCP 地址仅允许 HTTPS，或本机 http://127.0.0.1 / localhost。');
  }
  if (u.username || u.password || u.search || u.hash) throw new Error('MCP_URL_CREDENTIALS: use the separate token field; query/fragment URLs are not supported');
  return u.href;
}

export function build1688AgentPrompt(item = {}) {
  const title = String(item.title || item.asin || '').trim();
  const asin = String(item.asin || '').trim();
  const price = item.price != null ? formatDiscoveryMoney(item.price,item) : '未知';
  const img = item.image || '';
  const kw = item.keyword || '';
  return [
    `请使用 1688-product-find skill（或已连接的 1688 找货工具）帮我为以下选品候选寻找 1688 源头同款工厂并比价（返回 TOP 3 报价、起订量、单件重量估算和 1688 详情链接）：`,
    `- 平台 / 站点：${item.platform||'amazon'} / ${item.marketplace||'amazon_us'}`,
    `- ASIN：${asin || '未指定'}`,
    `- 标题：${title}`,
    kw ? `- 核心英文词：${kw}` : null,
    `- 商品原价（${item.currency||'USD'}，未自动换汇）：${price}`,
    img ? `- 参考主图 URL（优先以图找同款 compare --image）：${img}` : null,
    item.url ? `- 商品链接：${item.url}` : null,
  ].filter(Boolean).join('\n');
}

export const HUB_TEMPLATES = [
  {id:'tripo_3d',name:'Tripo 3D MCP',category:'3d',description:'Connect your Tripo-compatible MCP gateway',url:''},
  {id:'freecad_mcp',name:'FreeCAD MCP',category:'cad',description:'Connect your local FreeCAD MCP gateway',url:''},
  {id:'custom_erp',name:'ERP MCP',category:'erp',description:'Connect your enterprise MCP gateway',url:''},
];
const customId = id => /^custom-[a-f0-9-]{36}$/.test(id);
const bounded = (v,n=200) => String(v||'').slice(0,n);
const redact=(value,secret)=>secret?String(value).split(secret).join('[redacted]'):String(value);
const redactSignatures=(tools,secret)=>signatures((tools||[]).map(t=>({...t,name:redact(t.name,secret),description:redact(t.description||'',secret),required_params:(t.required_params||t.inputSchema?.required||[]).map(p=>redact(p,secret))})));
const signatures = tools => (tools||[]).slice(0,60).map(t=>({name:bounded(t.name,100),description:bounded(t.description,500),required_params:(t.required_params||t.inputSchema?.required||[]).filter(x=>typeof x==='string').slice(0,30).map(x=>bounded(x,80))}));
export class ProductHubStore {
  constructor(dataDir) {
    this.dataDir = dataDir;
    this.file = path.join(dataDir, 'product-hub.json');
    this.configs = this.load();
  }

  defaultConfigs() {
    const out = {};
    for (const svc of HUB_SERVICES) {
      out[svc.id] = {
        id: svc.id,
        enabled: false,
        url: svc.defaultUrl,
        token: '',
        last_checked_at: null,
        last_status: null,
        tools: [],
      };
    }
    return out;
  }

  load() {
    const base = this.defaultConfigs();
    try {
      const saved = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      for (const [id,cfg] of Object.entries(saved||{})) {
        if (customId(id) && cfg?.custom === true && Object.keys(base).length < 16) {
          try { base[id] = {...cfg,id,url:validateMcpUrl(cfg.url),name:bounded(cfg.name),custom:true}; } catch {}
        }
      }
      for (const svc of HUB_SERVICES) {
        if (saved?.[svc.id] && typeof saved[svc.id] === 'object') {
          base[svc.id] = { ...base[svc.id], ...saved[svc.id], id: svc.id };
          try {base[svc.id].url=validateMcpUrl(base[svc.id].url);} catch {base[svc.id].url='';base[svc.id].enabled=false;}
        }
      }
    } catch {}
    return base;
  }

  save() {
    fs.mkdirSync(this.dataDir, { recursive: true });
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(this.configs, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, this.file);
  }

  addCustomService({name,category='',url,token='',template_id=''}={}) {
    if(Object.values(this.configs).filter(c=>c.custom).length>=12)throw Error('HUB_LIMIT_12');
    const template=HUB_TEMPLATES.find(t=>t.id===template_id);
    const title=bounded(name||template?.name).trim();if(!title)throw Error('HUB_NAME_REQUIRED');
    const endpoint=validateMcpUrl(url);if(!endpoint)throw Error('HUB_URL_REQUIRED');
    const id='custom-'+randomUUID();this.configs[id]={id,custom:true,name:title,category:bounded(category||template?.category,60),url:endpoint,token:bounded(token,8192).trim(),template_id:template?.id||'',enabled:true,health:'untested',tools:[]};this.save();return {id};
  }
  removeCustomService(id) { if(!customId(id)||!this.configs[id]?.custom)throw Error('HUB_BUILTIN_PROTECTED');delete this.configs[id];this.save();return {removed:true}; }
  async probe(id,probe=testHubMcp) {
    const cfg=this.getRaw(id);if(!cfg)throw Error('HUB_UNKNOWN');const identity=JSON.stringify([cfg.url,cfg.token,cfg.enabled]);
    const result=await probe({...cfg});
    if(this.getRaw(id)&&JSON.stringify([cfg.url,cfg.token,cfg.enabled])===identity)this.update(id,{...result,last_checked_at:new Date().toISOString(),last_status:result.ok?'ok':'offline'});
    return result;
  }
  async probeAll(probe=testHubMcp) {
    const results=[];for(const cfg of Object.values(this.configs))if(cfg.enabled&&cfg.url)results.push({id:cfg.id,...await this.probe(cfg.id,probe)});return results;
  }
  getRaw(id) {
    return Object.hasOwn(this.configs,id) ? this.configs[id] : null;
  }

  isConfigured(id) {
    const cfg = this.getRaw(id);
    return Boolean(cfg && cfg.enabled && cfg.url);
  }

  // Sanitized view for UI / state — never exposes raw Bearer API keys
  snapshot({ portalConnected = false, portalTenant = '' } = {}) {
    return {
      portal_connected: Boolean(portalConnected),
      portal_tenant: portalTenant || '',
      templates: HUB_TEMPLATES,
      services: [...HUB_SERVICES,...Object.values(this.configs).filter(c=>c.custom).map(c=>({id:c.id,name:c.name,nameEn:c.name,description:c.category,descriptionEn:c.category,defaultUrl:''}))].map(meta => {
        const cfg = this.configs[meta.id] || {};
        return {
          id: meta.id,
          name: meta.name,
          name_en: meta.nameEn,
          description: meta.description,
          description_en: meta.descriptionEn,
          default_url: meta.defaultUrl,
          enabled: Boolean(cfg.enabled),
          url: cfg.url || meta.defaultUrl,
          has_token: Boolean(cfg.token),
          token_hint: cfg.token ? '••••••••' : '',
          custom: cfg.custom === true, category: cfg.category || '',
          health: ['healthy','degraded','offline'].includes(cfg.health) ? cfg.health : 'untested',
          latency_ms: Number.isFinite(cfg.latency_ms)?cfg.latency_ms:null,
          tool_schemas: redactSignatures(cfg.tool_schemas,cfg.token),
          portal_fallback: Boolean(meta.portalFallback && portalConnected),
          builtin_fallback: Boolean(meta.builtinFallback),
          ready: Boolean((cfg.enabled && cfg.url) || (meta.portalFallback && portalConnected) || meta.builtinFallback),
          mode_label: (cfg.enabled && cfg.url)
            ? 'mcp'
            : (meta.portalFallback && portalConnected ? 'portal' : (meta.builtinFallback ? 'builtin' : 'unconfigured')),
          last_checked_at: cfg.last_checked_at || null,
          last_status: cfg.last_status || null,
          tools: Array.isArray(cfg.tools) ? cfg.tools.slice(0, 40).map(t=>redact(t,cfg.token)) : [],
        };
      }),
    };
  }

  update(id, patch = {}) {
    if (!this.getRaw(id)) throw new Error('Unknown hub service: ' + id);
    const cur = this.configs[id];
    if ((patch.url !== undefined && validateMcpUrl(patch.url) !== cur.url) || (patch.token && patch.token.trim()!==cur.token) || patch.clear_token) { cur.health='untested';cur.tools=[];cur.tool_schemas=[];cur.last_checked_at=null; }
    if (patch.url !== undefined) cur.url = validateMcpUrl(patch.url);
    if (cur.custom) { if(patch.name!==undefined)cur.name=bounded(patch.name);if(patch.category!==undefined)cur.category=bounded(patch.category,60); }
    if (['healthy','degraded','offline','untested'].includes(patch.health))cur.health=patch.health;
    if (patch.latency_ms!==undefined)cur.latency_ms=Number.isFinite(patch.latency_ms)?Math.max(0,patch.latency_ms):null;
    if (Array.isArray(patch.tool_schemas))cur.tool_schemas=redactSignatures(patch.tool_schemas,patch.token||cur.token);
    if (typeof patch.enabled === 'boolean') cur.enabled = patch.enabled;
    if (typeof patch.token === 'string') {
      const trimmed = patch.token.trim();
      // Only overwrite if user provided a new non-empty value or explicitly cleared via clear_token
      if (trimmed) cur.token = trimmed;
    }
    if (patch.clear_token === true) cur.token = '';
    if (patch.last_checked_at !== undefined) cur.last_checked_at = patch.last_checked_at;
    if (patch.last_status !== undefined) cur.last_status = patch.last_status;
    if (Array.isArray(patch.tools)) cur.tools = patch.tools.slice(0, 60);
    this.save();
    return cur;
  }
}

async function withMcpClient(cfg, fn, { timeoutMs = 45000 } = {}) {
  const url = validateMcpUrl(cfg?.url);
  if (!url) throw new Error('尚未配置该产品的 MCP 服务地址。');
  const headers = {};
  if (cfg.token) headers.Authorization = `Bearer ${cfg.token}`;
  const client = new Client({ name: 'va-commerce-browser-hub', version: '1.1.0' }, { capabilities: {} });
  const transport = new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers, redirect: 'error' } });
  const timer = setTimeout(() => { void client.close().catch(() => {}); }, timeoutMs);
  try {
    await client.connect(transport);
    return await fn(client);
  } finally {
    clearTimeout(timer);
    await client.close().catch(() => {});
  }
}

export async function testHubMcp(cfg) {
  const t0=Date.now();
  try {
    const listed=await withMcpClient(cfg,c=>c.listTools(),{timeoutMs:15000});
    const tool_schemas=redactSignatures(listed?.tools,cfg.token);
    return {ok:true,count:tool_schemas.length,tools:tool_schemas.map(t=>t.name),tool_schemas,health:tool_schemas.length?'healthy':'degraded',latency_ms:Date.now()-t0};
  } catch { return {ok:false,count:0,tools:[],tool_schemas:[],health:'offline',latency_ms:Date.now()-t0,error:'MCP_PROBE_FAILED'}; }
}

// Design-only image upload via the existing SafeSellAI website MCP bridge.
// No store_audit fallback: that endpoint also runs text dimensions and changes billing scope.
export function createSafeSellDesignProvider(cfg, callOverride = null) {
  const call = callOverride || ((name, args) => withMcpClient(cfg, async client => {
    const res = await client.callTool({ name, arguments: args });
    const parsed = parseMcpToolJson(res);
    if (res?.isError || !parsed || (parsed.status && parsed.status >= 400)) throw new Error('CAD_SAFESELL_REQUEST_FAILED');
    return parsed;
  }, { timeoutMs: 180000 }));
  return {
    identity: createHash('sha256').update(JSON.stringify([cfg.url, cfg.token || ''])).digest('hex'),
    async quote() {
      const catalog = await call('website_tools', { feature: 'patents' });
      if (!(catalog.operations || []).some(o => o.path === '/api/patents/ai-image-search' && o.method === 'POST')) throw new Error('CAD_DESIGN_UPLOAD_UNAVAILABLE');
      const res = await call('get_balance', {}); const data = res.data || res;
      const cost = data.pricing?.imageCheckBatch, balance = data.totalRemaining;
      if (typeof cost !== 'number' || typeof balance !== 'number') throw new Error('CAD_PRICE_UNAVAILABLE');
      return { cost, balance };
    },
    async scan({ image, category }) {
      const res = await call('website_request', { method: 'POST', path: '/api/patents/ai-image-search',
        body: { category, patent_types: 'design' },
        files: [{ field: 'image', name: 'render-iso.png', mimeType: 'image/png', base64: image.replace(/^data:image\/png;base64,/, '') }] });
      const data = res.data || res;
      const scanned = data.scanned !== false && ['clip', 'v5_2'].includes(data.routeTaken) && Array.isArray(data.results);
      return { scanned, matches: data.results || [], source: 'safesellai_mcp_design_image', charged_scoin: data.scoinConsumed ?? null };
    },
  };
}

// Each dimension is a separate, receipted operation. The website bridge returns
// SSE events for text and a results array for images (not legacy store_audit rows).
export function createSafeSellSopProvider(cfg, callOverride = null) {
  const call = callOverride || ((name, args) => withMcpClient(cfg, async client => {
    const res = await client.callTool({ name, arguments: args });
    const parsed = parseMcpToolJson(res);
    if (res?.isError || !parsed || parsed.status >= 400) throw new Error('SOP_SAFESELL_REQUEST_FAILED');
    return parsed;
  }, { timeoutMs: 180000 }));
  return {
    async quote(stage) {
      const res = await call('get_balance', {}), data = res.data || res;
      return { cost: stage === 'safesell_design' ? data.pricing?.imageCheckBatch : data.pricing?.troCheck, balance: data.totalRemaining };
    },
    async scan(stage, item) {
      const design = stage === 'safesell_design';
      if (design && !item.image) return { scanned:false, dims:{design_patent:{scanned:false}}, refs:[], hits:[], compliance_status:'pending', charged_scoin:0 };
      const res = await call('website_request', { method:'POST', path:design ? '/api/patents/batch-image-search' : '/api/check-brands-batch',
        body: design ? {imageUrls:[item.image],platform:'amazon'} : {brands:[{title:item.title,brand:'',rowIndex:0}],enableVision:false,enableCompliance:false} });
      const data = res.data || res;
      if (design) {
        const row = data.results?.find(r=>r.idx===0) || data.results?.[0];
        const scanned = row?.ok===true && row.scanned?.patent===true && row.scanned?.tro===true;
        const refs = (row?.patentMatches || []).map(m=>({dim:'design',label:String(m.patent_number||m.patent_id||m.publication_number||''),similarity:m.similarity??m.score??null,title:m.title||''}));
        const hits = (row?.troMatches || []).map(m=>({isTro:true,word:String(m.brand||m.plaintiff||m.case_number||'TRO'),reason:m.title||''}));
        return {scanned, dims:{design_patent:{scanned:row?.scanned?.patent===true},tro_image:{scanned:row?.scanned?.tro===true}},refs,hits,
          compliance_status:!scanned?'pending':hits.length||refs.some(r=>Number(r.similarity)>=.78)?'rejected':'passed',
          risk_basis:scanned && !hits.length && refs.some(r=>Number(r.similarity)>=.78)?'design_similarity':null,
          charged_scoin:data.scoinCharged??data.scoinConsumed??null,source:'safesellai_mcp'};
      }
      const row = data.events?.map(e=>e.data).find(r=>r?.rowIndex===0 && typeof r.risk==='string');
      const scanned = Boolean(row) && row.scanned!==false && ['禁止使用','高风险','中风险','低风险','安全'].includes(row.risk);
      const checks = [row?.brandCheck,...(row?.titleChecks||[]),...(row?.featureChecks||[]),...(row?.descChecks||[])].filter(Boolean);
      const hits = checks.map(r=>({word:String(r.word||r.brand||''),risk:r.risk,isTro:r.isTro===true,reason:r.details||r.advice||''}));
      for(const r of row?.troHits||[]) hits.push({word:String(r.brand||r.word||'TRO'),isTro:true,reason:r.reason||''});
      if(row?.isTro===true && !hits.some(h=>h.isTro)) hits.push({word:'TRO',isTro:true});
      return {scanned,dims:{trademark_text:{scanned}},hits,refs:[],source:'safesellai_mcp',
        compliance_status:!scanned?'pending':hits.some(h=>h.isTro)||/高风险|禁止|high|block/i.test(row.risk)?'rejected':/中风险|medium|rewrite/i.test(row.risk)?'pending':'passed',
        charged_scoin:data.scoinCharged??data.scoinConsumed??null};
    },
  };
}

function parseMcpToolJson(res) {
  if (res?.structuredContent && typeof res.structuredContent === 'object') return res.structuredContent;
  const text = (res?.content || []).filter(c => c.type === 'text').map(c => c.text).join('\n').trim();
  if (!text) return null;
  try { return JSON.parse(text); } catch { return { raw_text: text }; }
}

export async function runSafeSellMcpAudit(cfg, items, dims = {}) {
  const wantDesign = dims.design !== false;
  const wantCopyright = dims.copyright !== false;
  const wantVision = dims.vision !== false;
  const wantPatentText = dims.patent !== false;

  const args = {
    items: items.map(it => ({
      sku: String(it.asin || it.key || 'item'),
      title: String(it.title || '').slice(0, 500),
      brand: '', // Strict safesell-compliance rule: never pass competitor brand as own_brand
      category: String(it.category || '').slice(0, 120),
      ...(it.image ? { images: [it.image] } : {}),
    })),
    compliance: false,
    patent: wantPatentText,
    design_patent: wantDesign && items.some(i => i.image),
    copyright: wantCopyright && items.some(i => i.image),
    trademark_vision: wantVision && items.some(i => i.image),
  };

  const res = await withMcpClient(cfg, c => c.callTool({ name: 'store_audit', arguments: args }), { timeoutMs: 120000 });
  const parsed = parseMcpToolJson(res);
  if (!parsed || res?.isError) {
    throw new Error(parsed?.error || parsed?.raw_text || 'SafeSellAI MCP store_audit 返回异常');
  }
  const rows = parsed.items || parsed.data?.items || [];
  return normalizeSafeSellAuditRows(items, rows, 'safesellai_mcp');
}

export function normalizeSafeSellAuditRows(inputItems, auditedRows, source = 'safesellai_mcp') {
  const results = inputItems.map((src, idx) => {
    const row = auditedRows[idx] || null;
    if (!row) {
      return {
        key: src.asin || src.key,
        source,
        verdict: '无法判定',
        compliance_status: 'pending',
        dims: {},
        hits: [],
        refs: [],
        warnings: ['引擎未返回该商品结果'],
      };
    }
    const risks = Array.isArray(row.risks) ? row.risks : [];
    const troHits = Array.isArray(row.tro_hits) ? row.tro_hits : [];
    const hits = [
      ...risks.map(r => ({
        word: String(r.word || r.brand || ''),
        risk: String(r.risk || ''),
        action: String(r.action || ''),
        isTro: Boolean(r.isTro),
        reason: String(r.factLabel || r.advice || r.risk || ''),
      })),
      ...troHits.map(t => ({
        word: String(t.word || t.brand || ''),
        risk: '高风险',
        action: 'block',
        isTro: true,
        reason: '命中活跃 TRO 诉讼原告',
      })),
    ].filter(h => h.word);

    const dp = row.design_patent;
    const cr = row.copyright;
    const tv = row.trademark_vision;
    const up = row.utility_patent;

    const dims = {
      trademark_text: { scanned: true, hit_count: hits.length },
      ...(up ? { utility_patent: { scanned: true, hit_count: (up.matches || []).length } } : {}),
      ...(dp ? { design_patent: { scanned: Boolean(dp.scanned), hit_count: (dp.matches || []).length } } : {}),
      ...(cr ? { copyright: { scanned: Boolean(cr.scanned), hit_count: (cr.matches || []).length } } : {}),
      ...(tv ? { trademark_vision: { scanned: Boolean(tv.scanned), hit_count: ((tv.brands || []).length + (tv.characters || []).length) } } : {}),
    };

    const refs = [];
    for (const m of (dp?.matches || []).slice(0, 5)) {
      refs.push({ dim: '外观专利', label: String(m.patent_number || m.patent_id || ''), title: String(m.title || ''), owner: String(m.assignee || ''), similarity: m.similarity ?? null });
    }
    for (const m of (cr?.matches || []).slice(0, 5)) {
      refs.push({ dim: '版权', label: String(m.id || m.title || ''), title: String(m.title || ''), owner: String(m.owner || m.author || ''), similarity: m.similarity ?? null });
    }
    for (const b of (tv?.brands || []).slice(0, 5)) refs.push({ dim: '图形商标', label: String(b.name || b), owner: '' });
    for (const c of (tv?.characters || []).slice(0, 5)) refs.push({ dim: '图形角色', label: String(c.name || c), owner: '' });
    for (const u of (up?.matches || []).slice(0, 3)) {
      refs.push({ dim: '发明专利(文字)', label: String(u.patent_number || u.patent_id || ''), title: String(u.title || ''), owner: String(u.assignee || '') });
    }

    const sev = Number(row.max_severity) || 0;
    const overall = String(row.overall_risk || '');
    const acts = row.actions || {};
    const anyBlocked = troHits.length > 0 || (Number(acts.block) || 0) > 0 || sev >= 4 || overall === '禁止使用' || overall === '高风险';
    const anyMid = (Number(acts.rewrite) || 0) > 0 || sev === 3 || overall === '中风险';
    const unScanned = Object.values(dims).some(d => d.scanned === false);

    const verdict = anyBlocked ? '命中风险' : anyMid ? '改写后可上' : unScanned ? '部分未查成' : '可上';
    const compliance_status = anyBlocked ? 'rejected' : (!unScanned && !anyMid ? 'passed' : 'pending');

    return {
      key: src.asin || src.key,
      source,
      checked_at: new Date().toISOString(),
      verdict,
      compliance_status,
      overall_risk: overall || null,
      dims,
      hits: hits.slice(0, 12),
      refs: refs.slice(0, 12),
      warnings: Array.isArray(row.warnings) ? row.warnings : [],
      caveat: '判定结果来自 SafeSellAI 引擎风险信号（非法律意见）；「未查成」维度不代表无风险，专利库存在公开延迟。',
    };
  });
  return { source, results };
}

export async function runSellerLensMcpAnalyze(cfg, keyword, marketplace = 'US') {
  return withMcpClient(cfg, async client => {
    const listed = await client.listTools();
    const names = (listed?.tools || []).map(t => t.name);
    const deepTool = names.find(n => /deep.?dive|keyword.*analy|market_keyword/i.test(n)) || names[0];
    if (!deepTool) throw new Error('SellerLens MCP 未暴露可用的关键词分析工具。');
    const res = await client.callTool({
      name: deepTool,
      arguments: { keyword, marketplace: marketplace.toLowerCase() },
    });
    const parsed = parseMcpToolJson(res);
    if (!parsed || res?.isError) throw new Error(parsed?.error || parsed?.raw_text || 'SellerLens MCP 返回异常');
    return {
      source: 'sellerlens_mcp',
      tool: deepTool,
      keyword,
      checked_at: new Date().toISOString(),
      raw: parsed,
      composite_score: parsed.composite_score ?? parsed.score ?? null,
      tier: parsed.tier || null,
      ai_verdict: parsed.ai_verdict || parsed.decision_verdict || null,
      ai_headline: parsed.ai_headline || parsed.decision_headline || parsed.summary || null,
      aba_rank: parsed.aba_rank ?? parsed.overview?.latest_rank ?? null,
      trend_label: parsed.trend_forecast?.label_zh || parsed.trend_label || null,
    };
  }, { timeoutMs: 45000 });
}

export async function run1688McpSearch(cfg, item) {
  return withMcpClient(cfg, async client => {
    const listed = await client.listTools();
    const names = (listed?.tools || []).map(t => t.name);
    const tool = item.image
      ? (names.find(n => /compare|image.?search|find/i.test(n)) || names[0])
      : (names.find(n => /text.?search|search|find/i.test(n)) || names[0]);
    if (!tool) throw new Error('1688 MCP 未暴露可用的找货工具。');
    const args = item.image
      ? { image: item.image, imageUrl: item.image, query: item.keyword || item.title }
      : { query: item.keyword || item.title };
    const res = await client.callTool({ name: tool, arguments: args });
    const parsed = parseMcpToolJson(res);
    if (!parsed || res?.isError) throw new Error(parsed?.error || parsed?.raw_text || '1688 MCP 调用失败');
    return { source: '1688_mcp', tool, data: parsed };
  }, { timeoutMs: 45000 });
}

export async function runCadDraftMcp(cfg, spec) {
  return withMcpClient(cfg, async client => {
    const listed = await client.listTools();
    const names = (listed?.tools || []).map(t => t.name);
    const tool = names.find(n => /generate.?draft|cad.?generate|build.?model|create.?cad/i.test(n)) || names[0];
    if (!tool) throw new Error('CAD MCP 未暴露可用的建模工具。');
    const res = await client.callTool({ name: tool, arguments: spec });
    const parsed = parseMcpToolJson(res);
    if (!parsed || res?.isError) throw new Error(parsed?.error || parsed?.raw_text || 'CAD MCP 生成模型草稿失败');
    return { ...parsed, source: 'cad_mcp:' + tool };
  }, { timeoutMs: 90000 });
}
