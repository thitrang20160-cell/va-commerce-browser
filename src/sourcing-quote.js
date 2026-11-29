// Read-only page extraction. No requests, clicks, challenge solving or credentials.
export function extractSourcingQuoteDocument() {
  const text = String(document.body?.innerText || '').slice(0,150000);
  const prefix = text.slice(0,5000), loc = location.href;
  if (/captcha|punish|_____tmd_____|baxia/i.test(location.pathname+location.search) ||
      document.querySelector('#nc_1_n1z, .nc-container, #baxia-dialog, iframe[src*="captcha"], iframe[src*="punish"]') ||
      /安全验证|滑动验证|请完成验证|访问异常|人机验证|拖动滑块|verify you are human/i.test(prefix)) return {status:'verification_required'};
  if (/login\.1688\.com|passport|\/login\b|\/signin\b/i.test(loc) ||
      document.querySelector('input[type="password"]') || /请先登录|登录后查看|登录查看价格|sign in to continue/i.test(prefix)) return {status:'sign_in_required'};
  const clean=s=>String(s||'').replace(/\s+/g,' ').trim();
  const read=s=>clean(document.querySelector(s)?.textContent);
  const money=s=>{const m=String(s||'').replace(/,/g,'').match(/(?:¥|￥|CNY)\s*(\d+(?:\.\d+)?)/i);return m?Number(m[1]):null;};
  const tiers=[];
  for(const node of document.querySelectorAll('[data-quote-tier], .price-range-item, .price-range, .price-item, .ladder-price-item')) {
    const t=clean(node.textContent), quantity=Number(node.getAttribute('data-min-qty')) || Number(t.match(/(?:≥|满)?\s*(\d+)\s*(?:[-~至]\s*\d+)?\s*(?:件|个|套|pcs?)/i)?.[1]);
    const price=Number(node.getAttribute('data-price-cny')) || money(t);
    if(quantity>0 && price>0)tiers.push({min_qty:quantity,price_cny:price});
  }
  // Text fallback only pairs an explicit CNY price with a quantity, never a sale count.
  if(!tiers.length)for(const m of text.matchAll(/(?:¥|￥)\s*(\d+(?:\.\d+)?)\s*(?:\/\s*(?:件|个|套))?\s*(?:≥\s*)?(\d+)\s*(?:[-~至]\s*\d+)?\s*(?:件|个|套)(?:起批|起订|及以上)?/g))tiers.push({min_qty:Number(m[2]),price_cny:Number(m[1])});
  const moq=Number(document.querySelector('[data-moq]')?.getAttribute('data-moq')) || Number(text.match(/(?:起订量|最小起订量|MOQ)\s*[:：]?\s*(\d+)/i)?.[1] || text.match(/(\d+)\s*(?:件|个|套)起批/)?.[1]) || null;
  const weightText=read('[data-weight-kg]') || text.match(/(?:单件毛重|包装重量|单件重量|毛重|重量|gross weight)\s*[:：]?\s*(\d+(?:\.\d+)?)\s*(kg|千克|公斤|g|克)/i)?.[0] || '';
  const wm=weightText.match(/(\d+(?:\.\d+)?)\s*(kg|千克|公斤|g|克)/i);
  let weight=Number(document.querySelector('[data-weight-kg]')?.getAttribute('data-weight-kg')) || (wm?Number(wm[1])*(/^(g|克)$/i.test(wm[2])?.001:1):null);
  const dimsText=read('[data-package-dims-cm]') || text.match(/(?:包装尺寸|包装规格|package dimensions)\s*[:：]?\s*\d+(?:\.\d+)?\s*[x×*]\s*\d+(?:\.\d+)?\s*[x×*]\s*\d+(?:\.\d+)?\s*(?:cm|厘米|mm|毫米)/i)?.[0] || '';
  const dm=dimsText.match(/(\d+(?:\.\d+)?)\s*[x×*]\s*(\d+(?:\.\d+)?)\s*[x×*]\s*(\d+(?:\.\d+)?)\s*(cm|厘米|mm|毫米)/i);
  let dims=dm?dm.slice(1,4).map(n=>Number(n)*(/^(mm|毫米)$/i.test(dm[4])?.1:1)):null;
  for(const table of document.querySelectorAll('.offer-pack-info-list table, [data-package-table]')){
    const headers=[...table.querySelectorAll('thead th')].map(n=>clean(n.textContent));
    const rows=[...table.querySelectorAll('tbody tr')];
    // Multi-SKU tables require a selected row; never assign another SKU's weight.
    const selected=rows.filter(r=>r.getAttribute('aria-selected')==='true');
    const row=selected.length===1?selected[0]:rows.length===1?rows[0]:null;if(!row)continue;
    const values=[...row.querySelectorAll('td')].map(n=>clean(n.textContent));
    const cell=re=>{const i=headers.findIndex(h=>re.test(h));return i<0?null:{head:headers[i],value:Number(values[i])};};
    const w=cell(/(?:毛重|重量|weight)\s*[（(]?(?:kg|g|千克|克)/i);
    if(!weight&&w?.value>0)weight=w.value*(/kg|千克/i.test(w.head)?1:.001);
    const ds=[cell(/(?:长度|length)\s*[（(]?(?:cm|mm|厘米|毫米)/i),cell(/(?:宽度|width)\s*[（(]?(?:cm|mm|厘米|毫米)/i),cell(/(?:高度|height)\s*[（(]?(?:cm|mm|厘米|毫米)/i)];
    if(!dims&&ds.every(d=>d?.value>0))dims=ds.map(d=>d.value*(/mm|毫米/i.test(d.head)?.1:1));
  }
  const supplier=read('[data-supplier-name], .company-name, .supplier-name, .shop-name, .company-name a') || clean(text.match(/(?:供应商|工厂名称|公司名称|supplier)\s*[:：]\s*([^\n]{2,100})/i)?.[1]);
  const source=document.querySelector('a[data-source-url], a[href*="detail.1688.com/offer/"]')?.href;
  const price=tiers[0]?.price_cny || money(read('#mainPrice, [data-price-cny], .offer-price, .price-info'));
  return {status:'ok',moq,price_tiers:tiers,cost_cny:price,weight_kg:weight,package_dims_cm:dims,supplier_name:supplier,
    source_url:source||loc,page_url:loc};
}

export function sourcingPageKind(url, trustedPortalOrigins = []) {
  try { const u=new URL(url);
    if(u.protocol!=='https:' || u.username || u.password) return null;
    if(u.hostname==='detail.1688.com' && /^\/offer\/\d{5,20}\.html$/.test(u.pathname))return '1688';
    if((u.hostname==='login.1688.com'||u.hostname.endsWith('.1688.com')) && /login|captcha|punish|baxia|_____tmd_____/i.test(u.href))return 'challenge';
    if(trustedPortalOrigins.includes(u.origin) && /1688|sourc/i.test(u.pathname))return 'portal';
  }catch{}return null;
}

const positive=n=>typeof n==='number'&&Number.isFinite(n)&&n>0;
export function normalizeSourcingQuote(raw = {}) {
  if(raw.status!=='ok')return {status:raw.status||'unavailable'};
  const tiers=(raw.price_tiers||[]).filter(t=>positive(t.min_qty)&&Number.isInteger(t.min_qty)&&positive(t.price_cny)).sort((a,b)=>a.min_qty-b.min_qty);
  const moq=positive(raw.moq)?Math.ceil(raw.moq):tiers[0]?.min_qty||null;
  const tier=tiers.filter(t=>t.min_qty<=(moq||1)).at(-1)||tiers[0];
  const safeUrl=value=>{try{const u=new URL(value);return u.protocol==='https:'&&!u.username&&!u.password&&u.hostname==='detail.1688.com'&&/^\/offer\/\d{5,20}\.html$/.test(u.pathname)?u.origin+u.pathname:'';}catch{return '';}};
  const dims=Array.isArray(raw.package_dims_cm)&&raw.package_dims_cm.length===3&&raw.package_dims_cm.every(n=>positive(n)&&n<=1000)?raw.package_dims_cm:null;
  return {status:'ok',moq,price_tiers:tiers.slice(0,30),cost_cny:tier?.price_cny||(positive(raw.cost_cny)?raw.cost_cny:null),
    weight_kg:positive(raw.weight_kg)&&raw.weight_kg<=1000?raw.weight_kg:null,package_dims_cm:dims,
    supplier_name:String(raw.supplier_name||'').slice(0,140),source_url:safeUrl(raw.source_url),page_url:String(raw.page_url||'').split('?')[0].slice(0,1000),checked_at:new Date().toISOString()};
}

// Transparent planning approximation, not a current Amazon rate card or invoice.
// Official basis: https://sellercentral.amazon.com/help/hub/reference/external/GABBX6GZPA8MSZGW
export function estimateAmazonFbaFee({fba_tier,weight_kg,package_dims_cm} = {}) {
  if(!positive(weight_kg))return {status:'missing_weight',fee_usd:null};
  const dims=Array.isArray(package_dims_cm)&&package_dims_cm.length===3&&package_dims_cm.every(positive)?[...package_dims_cm].sort((a,b)=>b-a):null;
  let tier=/Small Standard/i.test(fba_tier||'')?'Small Standard':/Roll-Pack/i.test(fba_tier||'')?'Roll-Pack Standard':/Oversize/i.test(fba_tier||'')?'Oversize':/Large Standard/i.test(fba_tier||'')?'Large Standard':null;
  if(dims)tier=dims[0]<=38.1&&dims[1]<=30.48&&dims[2]<=1.905&&weight_kg<=.453592?'Small Standard':dims[0]<=45.72&&dims[1]<=35.56&&dims[2]<=20.32&&weight_kg<=9.07185?(tier==='Roll-Pack Standard'?tier:'Large Standard'):'Oversize';
  if(!tier)return {status:'missing_tier',fee_usd:null};
  if(tier==='Small Standard'&&weight_kg>.453592)tier=weight_kg<=9.07185?'Large Standard':'Oversize';
  if(weight_kg>9.07185)tier='Oversize';
  const actualLb=weight_kg*2.20462262;
  const dimLb=dims&&tier!=='Small Standard'?dims.reduce((a,b)=>a*b,1)/16.387064/139:0;
  const billable=Math.max(actualLb,dimLb),base=tier==='Small Standard'?3.6:tier==='Oversize'?9.8:4.6;
  const increment=tier==='Small Standard'?.2:tier==='Oversize'?.55:.4;
  const steps=Math.max(0,Math.ceil((billable-(tier==='Small Standard'?.25:1))/(tier==='Small Standard'?.25:.5)));
  return {status:'estimated',fee_usd:Math.round((base+steps*increment)*100)/100,tier,billable_lb:Math.round(billable*100)/100,
    formula:`${base} + ${steps} × ${increment} USD`,model:'planning-v1',dimensions_confirmed:Boolean(dims),
    note:'Planning estimate; manually override. Excludes peak/fuel surcharges, storage, inbound placement and category-specific fees. Roll-pack requires measured packed dimensions.',
    reference_url:'https://sellercentral.amazon.com/help/hub/reference/external/GABBX6GZPA8MSZGW'};
}
