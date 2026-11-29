import fs from 'node:fs';
import path from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {calculateBoutiqueProfit,resolvedBoutiqueProfit,boutiqueIpState} from './sop-engine.js';
import {buildDifferentiationMatrix} from './differentiation.js';
import {formatDiscoveryMoney} from './discovery-schema.js';

const esc=s=>String(s??'—').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export function validateImageDataUri(value) {
  if(typeof value!=='string'||value.length>14000000)return null;
  const m=value.match(/^data:image\/(png|jpeg|webp|gif);base64,([A-Za-z0-9+/=]+)$/);if(!m)return null;
  const b=Buffer.from(m[2],'base64');
  const ok=m[1]==='png'?b.length>24&&b.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])):
    m[1]==='jpeg'?b[0]===255&&b[1]===216&&b[2]===255:m[1]==='gif'?/^GIF8[79]a/.test(b.toString('ascii',0,6)):
    b.toString('ascii',0,4)==='RIFF'&&b.toString('ascii',8,12)==='WEBP';
  return ok?value:null;
}
export function safeSvgData(value) {
  // SVG is used only for a verified local CAD blueprint, as an inert image.
  // No entities, links, CSS, URL references, animation or executable elements.
  if(typeof value!=='string')return null;
  value=value.replace(/<!--[\s\S]*?-->/g,'');
  const references=value.replace(/url\(#[A-Za-z][\w-]*\)/g,'');
  if(!value||value.length>2000000||!/^(?:<\?xml[^>]*>\s*)?<svg\b/.test(value.trim())||
    /<!|<\s*\/?\s*(?:script|foreignObject|image|use|style|animate|set|a)\b|\bon\w+\s*=|href\s*=|url\s*\(|style\s*=/i.test(references))return null;
  const allowed=new Set(['svg','g','path','rect','circle','ellipse','line','polyline','polygon','text','tspan','title','desc','defs','linearGradient','radialGradient','stop','pattern']);
  if([...value.matchAll(/<\/?([A-Za-z][\w:-]*)\b/g)].some(m=>!allowed.has(m[1])))return null;
  return 'data:image/svg+xml;base64,'+Buffer.from(value).toString('base64');
}
async function readLocal(file,roots) {
  try{
    const real=await fs.promises.realpath(file),stat=await fs.promises.stat(real);
    if(!stat.isFile()||stat.size>10000000)return null;
    let allowed=false;for(const root of roots){try{const base=await fs.promises.realpath(root),rel=path.relative(base,real);if(rel&&!rel.startsWith('..'+path.sep)&&rel!=='..'&&!path.isAbsolute(rel))allowed=true;}catch{}}
    return allowed?await fs.promises.readFile(real):null;
  }catch{return null;}
}
export async function loadReportAssets(item={}, {roots=[]}={}) {
  const assets={};
  const candidates={product:item.local_image_path,blueprint:item.model_draft?.files?.svg,render:item.model_draft?.render?.path||item.model_draft?.files?.render_iso};
  const uri=validateImageDataUri(item.image);if(uri)assets.product=uri;
  for(const[k,file]of Object.entries(candidates)){
    if(typeof file!=='string'||!file)continue;
    const bytes=await readLocal(file,roots);if(!bytes)continue;
    const ext=path.extname(file).toLowerCase();
    const data=k==='blueprint'&&ext==='.svg'?safeSvgData(bytes.toString('utf8')):validateImageDataUri('data:image/'+({'.jpg':'jpeg','.jpeg':'jpeg','.png':'png','.gif':'gif','.webp':'webp'}[ext]||'unknown')+';base64,'+bytes.toString('base64'));
    if(data)assets[k]=data;
    if(k==='render') {
      const mesh=await readLocal(item.model_draft?.files?.stl,roots),r=item.model_draft?.render;
      assets.render_verified=Boolean(mesh&&r?.image_sha256===createHash('sha256').update(bytes).digest('hex')&&r?.stl_sha256===createHash('sha256').update(mesh).digest('hex'));
    }
  }return assets;
}
export function buildProfitSensitivityMatrix(profit={}) {
  return [-10,0,10].flatMap(delta=>[10,15,25].map(acos=>({price_delta_pct:delta,...calculateBoutiqueProfit({...profit,sale_price_usd:Number(profit.sale_price_usd||0)*(1+delta/100),acos_pct:acos})})));
}
export function buildBoutiqueReviewHtml(item={},opts={}) {
  const en=opts.locale==='en',t=(zh,enText)=>en?enText:zh;
  const assets=opts.assets||{},p=calculateBoutiqueProfit(resolvedBoutiqueProfit(item)),sl=item.sellerlens||{},md=item.model_draft||{},ip=item.ip_report||{},quote=item.sourcing_quote||{};
  const image=(key,label)=>{
    const uri=validateImageDataUri(assets[key])||(key==='blueprint'&&typeof assets[key]==='string'&&assets[key].startsWith('data:image/svg+xml;base64,')?safeSvgData(Buffer.from(assets[key].split(',')[1],'base64').toString('utf8')):null);
    return `<figure>${uri?`<img alt="${esc(label)}" src="${esc(uri)}">`:`<div class="missing">${esc(t('未提供已校验本地图片','No validated local image'))}</div>`}<figcaption>${esc(label)}</figcaption></figure>`;
  };
  const kv=(key,value)=>`<div><small>${esc(key)}</small><strong>${esc(value)}</strong></div>`;
  const section=(title,body)=>`<section><h2>${esc(title)}</h2>${body}</section>`;
  const table=(headers,rows)=>`<table><thead><tr>${headers.map(h=>`<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.map(r=>`<tr>${r.map(c=>`<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
  const ipState=boutiqueIpState(item),ipLabel={clear:t('已扫描；未见命中','Scanned; no reported hits'),risk:t('命中风险','Risk found'),review:t('需人工复核','Human review required'),unscanned:t('未查成','Not scanned')};
  const re=md.design_recheck,render=md.render;
  const fresh=assets.render_verified===true&&re?.scanned===true&&re.status==='clear'&&render?.stl_sha256&&render?.image_sha256&&re.stl_sha256===render.stl_sha256&&re.image_sha256===render.image_sha256&&!item.model_stale;
  const reLabel=fresh?t('改款图复查未见命中','Redesign recheck: no reported hits'):re?.scanned===true?(re.status==='clear'?t('复查已过期，需重新核验','Stale recheck; verify again'):t('改款图复查需复核','Redesign recheck needs review')):t('改款图未查成','Redesign not scanned');
  const matrix=buildDifferentiationMatrix(item);
  const dimLabels={trademark_text:t('文字商标','Text trademarks'),design_patent:t('外观专利','Design patents'),copyright:t('版权','Copyright'),trademark_vision:t('图形商标','Visual trademarks')};
  const currencyReady=(!item.currency||item.currency==='USD'||Number(item.profit?.sale_price_usd)>0);
  const content=[
    `<header><small>VA Commerce Browser · v1.1.0</small><h1>${esc(t('精品立项评审单','Boutique project review'))}</h1><h3>${esc(item.title||item.asin||'—')}</h3><p>${esc(item.asin)} · ${esc(item.stage||'screening')} · ${esc(t('生成时间','Generated'))}: ${esc(opts.generated_at||new Date().toISOString())}</p><p>${esc(item.platform||'amazon')} / ${esc(item.marketplace||'amazon_us')} · ${esc(formatDiscoveryMoney(item.price,item))} ${esc(item.currency||'USD')}</p>${!currencyReady?`<p class="neutral">${esc(t('原价未自动换算美元。请明确填写 USD 情景售价后计算利润。','No automatic FX. Enter an explicit USD planning price before calculating economics.'))}</p>`:''}</header>`,
    `<div class="figures">${image('product',t('商品参考图','Product reference'))}${image('blueprint',t('模型蓝图','Model blueprint'))}${image('render',t('3D 渲染图','3D render'))}</div>`,
    section('SellerLens',`<div class="kpis">${kv(t('综合分','Score'),sl.composite_score)}${kv(t('级别 / 结论','Tier / verdict'),`${sl.tier||'—'} / ${sl.ai_verdict||'—'}`)}${kv(t('趋势','Trend'),sl.trend_label)}</div><p>${esc(sl.ai_headline||'—')}</p>`),
    section('SafeSellAI',`<p class="${ipState==='clear'?'pass':ipState==='risk'?'risk':'neutral'}">${esc(ipLabel[ipState])}</p>`+
      table([t('维度','Dimension'),t('执行情况','Execution'),t('命中数','Hits')],['trademark_text','design_patent','copyright','trademark_vision',...Object.keys(ip.dims||{}).filter(k=>!['trademark_text','design_patent','copyright','trademark_vision'].includes(k))].map(k=>[dimLabels[k]||k,ip.dims?.[k]?.scanned===true?t('已执行','Scanned'):t('未查成','Not scanned'),ip.dims?.[k]?.scanned===true?(ip.dims[k].hit_count??'—'):'—']))+
      `<p class="${fresh?'pass':'neutral'}">${esc(reLabel)}</p><p>${esc(JSON.stringify({hits:ip.hits||[],patents:ip.refs||[],redesign:re?.matches||[]}))}</p><p class="note">${esc(t('风险提示不构成法律意见；未查成不能视为通过。','Not legal advice. An incomplete scan is never a pass.'))}</p>`),
    section(t('差异化改款矩阵','Differentiation matrix'),table([t('痛点','Pain'),t('根因假设','Root cause'),t('改款方案','Upgrade'),t('参数变化','CAD delta'),t('成本估计 Δ¥','Est. Δ CNY'),t('英文卖点草稿','Draft bullet')],matrix.map(r=>[r.pain,r.root_cause,r.upgrade_action,JSON.stringify(r.cad_param_delta),r.est_cost_delta_cny,r.listing_bullet_en]))+`<p>${esc(item.diff_note||'')}</p><p class="note">${esc(t('改款效果、成本和卖点均待样品验证。','Proposed changes, costs and claims require sample validation.'))}</p>`),
    section(t('模型与工厂打样','Model & sampling'),table([t('参数','Parameter'),t('当前草稿','Current draft')],[[t('外形尺寸 (mm)','Dimensions (mm)'),[md.spec?.length_mm,md.spec?.width_mm,md.spec?.height_mm].map(v=>v??'—').join(' × ')],[t('壁厚 / 圆角 (mm)','Wall / radius (mm)'),`${md.spec?.wall_mm??'—'} / ${md.spec?.corner_radius_mm??'—'}`],[t('拔模角 (°)','Draft angle (°)'),md.spec?.draft_deg??'—']])+`<p>${esc(md.dfm?.fba_tier)} · ${esc(md.dfm?.weight_g)} g · DFM ${esc(md.dfm?.status_label)}${item.model_stale?' · '+esc(t('模型需重新生成','Regenerate stale model')):''}</p><p class="note">${esc(t('工程模型为草稿；开模前由模具厂终审 DFM、公差、缩水率及工艺。','Engineering draft only. A mold factory must complete DFM, tolerance, shrinkage and process review before tooling.'))}</p>`),
    section(t('1688 报价与利润','1688 sourcing & economics'),`<p>${esc(quote.supplier_name||item.sourcing_supplier)} · MOQ ${esc(quote.moq)} · ${esc(quote.source_url||item.sourcing_url)}</p>`+
      table(['MOQ','CNY'],(quote.price_tiers||[]).map(r=>[r.min_qty,r.price_cny]))+`<p>${esc(t('包装重量 / 尺寸','Packed weight / dimensions'))}: ${esc(quote.weight_kg)} kg / ${esc(quote.package_dims_cm?.join(' × '))} cm</p>`+
      `<div class="kpis">${kv(t('单件净利','Net profit'),currencyReady&&p.cost_cny>0?'$'+p.net_profit_usd:'—')}${kv(t('净利率','Margin'),currencyReady&&p.cost_cny>0?p.net_margin_pct+'%':'—')}${kv(t('盈亏 ACOS','Break-even ACOS'),currencyReady&&p.cost_cny>0?p.breakeven_acos_pct+'%':'—')}</div>`+
      `<p class="note">FBA $${esc(p.fba_fee_usd)} · ${esc(item.profit?.fba_fee_mode==='estimate'?t('估算值，可手动覆写；非官方实时费率。','Planning estimate; manually override. Not a live official rate.'):t('用户输入值；请核对实测费率。','User input; verify the measured fee.'))}</p>`),
    currencyReady?section(t('利润敏感度（售价 ±10% × ACOS）','Profit sensitivity (price ±10% × ACOS)'),table([t('售价变化','Price Δ'),t('售价 USD','Price USD'),'ACOS',t('净利 USD','Net USD'),t('净利率 %','Margin %')],buildProfitSensitivityMatrix(resolvedBoutiqueProfit(item)).map(r=>[r.price_delta_pct+'%',r.sale_price_usd,r.acos_pct+'%',p.cost_cny>0?r.net_profit_usd:'—',p.cost_cny>0?r.net_margin_pct:'—']))):'',
  ].join('');
  return `<!doctype html><html lang="${en?'en':'zh-CN'}"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'none'; base-uri 'none'; form-action 'none'"><title>${esc(item.asin)} review</title><style>@page{size:A4;margin:13mm}*{box-sizing:border-box}body{font:12px/1.55 system-ui,'Microsoft YaHei',sans-serif;color:#252525;background:#fff;margin:24px auto;max-width:1000px}h1{font-size:25px;margin:5px 0}h2{font-size:15px;border-bottom:1px solid #ddd;padding-bottom:5px}p,td,strong{overflow-wrap:anywhere}header{border-bottom:3px solid #53677d;margin-bottom:12px}.figures{display:grid;grid-template-columns:repeat(3,1fr);gap:10px}figure{margin:0;border:1px solid #ddd;padding:7px;break-inside:avoid}img{width:100%;height:150px;object-fit:contain}.missing{height:150px;display:grid;place-items:center;color:#777}figcaption{font-size:10px;color:#666}.kpis{display:flex;gap:18px;flex-wrap:wrap}.kpis small{display:block;color:#666}.kpis strong{font-size:15px}table{border-collapse:collapse;width:100%;font-size:10px;table-layout:fixed}th,td{border:1px solid #ddd;text-align:left;padding:5px}th{background:#f0f1f2}tr{break-inside:avoid}section{margin:15px 0}.note,.neutral{color:#666}.pass{color:#246448}.risk{color:#a23838}@media print{body{margin:0;max-width:none}h2{break-after:avoid}.figures img,.missing{height:105px}}</style></head><body>${content}</body></html>`;
}
async function atomic(file,bytes){const tmp=file+'.'+randomUUID()+'.tmp';try{const handle=await fs.promises.open(tmp,'wx',0o600);try{await handle.writeFile(bytes);await handle.sync();}finally{await handle.close();}await fs.promises.rename(tmp,file);}finally{await fs.promises.rm(tmp,{force:true});}}
export async function exportBoutiqueReview(item,{outputDir,exportRoot=outputDir,roots=[],format='html',renderPdf,locale='zh-CN'}={}) {
  if(!['html','pdf'].includes(format))throw Error('INVALID_REPORT_FORMAT');
  await fs.promises.mkdir(outputDir,{recursive:true});const dir=await fs.promises.realpath(outputDir);
  const base=await fs.promises.realpath(exportRoot),relative=path.relative(base,dir);
  if(relative==='..'||relative.startsWith('..'+path.sep)||path.isAbsolute(relative))throw Error('REPORT_PATH_REJECTED');
  const name='va-review-'+String(item.asin||'product').replace(/[^A-Za-z0-9_-]/g,'').slice(0,30)+'-'+randomUUID();
  const assets=await loadReportAssets(item,{roots}),html=buildBoutiqueReviewHtml(item,{assets,locale}),file=path.join(dir,name+'.html');await atomic(file,html);
  if(format==='html')return {path:file,format};
  if(typeof renderPdf!=='function')throw Error('PDF_RENDERER_REQUIRED');
  const bytes=await renderPdf(file);if(!Buffer.isBuffer(bytes)||bytes.subarray(0,5).toString()!=='%PDF-')throw Error('INVALID_PDF_OUTPUT');
  const pdf=path.join(dir,name+'.pdf');await atomic(pdf,bytes);return {path:pdf,html_path:file,format};
}
