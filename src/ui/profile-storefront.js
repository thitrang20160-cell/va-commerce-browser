export const storeWords = {
  storeMode:['Quick Store (Cloud / Static)','一键选购（云设备 / 专线）'],advancedMode:['Advanced Config (Proxy / Pool / API)','专业配置（代理 / 代理池 / API）'],
  staticLine:['Static ISP Line','静态住宅专线'],gatewayLine:['Gateway Channel','标准网关通道'],customRest:['Custom REST HTTP','自定义 REST 接口'],tencentLine:['Tencent Cloud Lighthouse','腾讯云轻量'],aliyunLine:['Alibaba Cloud SWAS','阿里云轻量'],
  networkFor:['Network for this identity','当前身份的独立网络'],storeRegion:['Where will you work?','选择目标地区'],storeZone:['City / region','城市 / 区域'],storeProduct:['Choose your connection','选择网络产品'],storeConnect:['Set up your network','开通或纳管网络'],
  storeEncrypted:['Encrypted on this computer','凭据仅在本机加密保存'],storeBuy:['Buy a new device','选购新设备'],storeAdopt:['Adopt existing instance · no SSH','纳管已有云主机 · 免 SSH'],storeTerm:['Duration','使用时长'],month1:['1 month','1 个月'],month3:['3 months','3 个月'],month6:['6 months','6 个月'],month12:['12 months','12 个月'],
  storePlansRefresh:['Load available plans','读取可用套餐'],storeQuote:['Get live quote','获取实时报价'],storeSync:['Sync existing lines','一键同步已有专线'],storeAdoptHint:['Ubuntu 22.04 / 24.04 with Cloud Assistant installed. Setup replaces the proxy configuration on this device.','需 Ubuntu 22.04 / 24.04 且已安装云助手。部署会更新此设备的代理配置。'],storeInstancesRefresh:['Refresh cloud instances','刷新云主机列表'],
  storeProtocol:['Proxy protocol','代理协议'],storeSocks:['SOCKS5 · recommended','SOCKS5 · 推荐'],storeHttp:['HTTP · anonymous','HTTP · 匿名'],storeWhitelist:['Your public IP / source whitelist','本机公网 IP / 来源白名单'],storeCidrHint:['Use /32 for one IP or your verified /24 broadband range. Advanced Config can check your egress IP.','单个公网 IP 用 /32；动态宽带可填已核实的 /24 网段。可在专业配置中自检出口。'],storeAnyIp:['Allow any source IP (review your cloud firewall whitelist)','允许任意来源 IP（须配合云防火墙白名单）'],storeProvision:['Deploy proxy and bind to this identity','一键部署代理并绑定当前身份'],
  storeManualRenew:['Manual renewal · no automatic charges. Review this amount before confirming.','手动续费（不自动扣款）。请核对金额后再确认。'],storePay:['Confirm order and activate','确认下单并开通'],storeSafety:['Protection, ready by default','默认开启安全保护'],storeAutoBind:['Auto-bind to this identity','自动绑定到当前身份'],storeFailClosed:['Fail-Closed: block traffic when proxy fails','开启 Fail-Closed（代理失效自动阻断外联）'],storePauseDrift:['Set target country; pause writes on IP drift / mismatch','写入目标国家；IP 漂移或国家不匹配时暂停写入'],storeEnvSync:['Protect WebRTC and follow egress timezone','WebRTC 禁用非代理 UDP + 时区跟随出口'],storeAutoPreflight:['Open environment checkup after binding','绑定后自动打开一键环境体检'],
};
const providerKeys = {'ipfoxy':'staticLine','kookeey':'gatewayLine','generic-http':'customRest','tencent-lighthouse':'tencentLine','aliyun-swas':'aliyunLine'};
export function whiteLabel(value, tr) {
  return String(value || '').replace(/ipfoxy/gi,tr('staticLine')).replace(/kookeey/gi,tr('gatewayLine'));
}
export const providerName = (id, tr) => providerKeys[id] ? tr(providerKeys[id]) : whiteLabel(id,tr);
const regions = {
  'tencent-lighthouse':{US:[['na-siliconvalley','Silicon Valley','硅谷'],['na-ashburn','Virginia','弗吉尼亚']],DE:[['eu-frankfurt','Frankfurt','法兰克福']],JP:[['ap-tokyo','Tokyo','东京']],SG:[['ap-singapore','Singapore','新加坡']],HK:[['ap-hongkong','Hong Kong','中国香港']]},
  'aliyun-swas':{US:[['us-west-1','Silicon Valley','硅谷'],['us-east-1','Virginia','弗吉尼亚']],DE:[['eu-central-1','Frankfurt','法兰克福']],GB:[['eu-west-1','London','伦敦']],JP:[['ap-northeast-1','Tokyo','东京']],SG:[['ap-southeast-1','Singapore','新加坡']],HK:[['cn-hongkong','Hong Kong','中国香港']]},
};
const products = [
  {id:'tencent-lighthouse',icon:'layers',title:['Tencent Cloud Lighthouse','腾讯云轻量设备'],tag:['Great value','性价比推荐'],price:['From ≈ CNY 24–32 / mo','约 ¥24–32 / 月 起'],detail:['Dedicated cloud IPv4 · daily operations','独享云机房 IPv4 · 日常运营 / ERP / 选品']},
  {id:'aliyun-swas',icon:'globe',title:['Alibaba Cloud SWAS','阿里云轻量设备'],tag:['High bandwidth','免备案大带宽'],price:['From ≈ CNY 25–34 / mo','约 ¥25–34 / 月 起'],detail:['Dedicated cloud IPv4 · daily operations','独享云机房 IPv4 · 日常运营 / ERP / 选品']},
  {id:'ipfoxy',line:'isp',icon:'shield-check',title:['Static residential line (ISP)','静态住宅专线（ISP）'],tag:['Primary workspace','高纯净主店'],price:['Dedicated native ISP','独享原生 ISP'],detail:['Stable line for your primary identity','主店运营 / 新店注册']},
  {id:'ipfoxy',line:'datacenter',icon:'layout-grid',title:['Dedicated datacenter line','独享机房专线'],tag:['High throughput','高速不限流'],price:['Dedicated static IPv4','独享静态 IPv4'],detail:['Multiple workspaces · logistics · collection','多店后台 / 物流 / 采集']},
];
export function createStorefront({ $, tr, run, existing, refresh }) {
  let view, product=0, country='US', lastProfile, action='buy', mode='store', catalog=null, instances=[], pickedInstance=null, pickedPlan=null, quote=null, quoteContext=null;
  try { mode=localStorage.getItem('vamoon.profileNetworkMode') === 'advanced' ? 'advanced' : 'store'; } catch {}
  const en=()=>view?.state?.locale === 'en', text=(a,b)=>en()?a:b, current=()=>view?.state?.profiles?.find(p=>p.id===view.selected), chosen=()=>products[product], cloud=()=>Boolean(regions[chosen().id]);
  const options=()=>({provider_id:chosen().id,country,region:$('store-region').value || undefined});
  const node=(tag,cls,content)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(content!==undefined)n.textContent=whiteLabel(content,tr);return n;};
  function setMode(value) {
    mode=value; $('network-store-panel').hidden=mode!=='store';$('network-advanced-panel').hidden=mode!=='advanced';
    for(const [id,on] of [['net-mode-store',mode==='store'],['net-mode-advanced',mode==='advanced']]) {$(id).setAttribute('aria-selected',String(on));$(id).tabIndex=on?0:-1;}
    try {localStorage.setItem('vamoon.profileNetworkMode',mode);}catch{}
  }
  for(const [id,value] of [['net-mode-store','store'],['net-mode-advanced','advanced']]) {$(id).onclick=()=>setMode(value);$(id).onkeydown=e=>{if(['ArrowLeft','ArrowRight','Home','End'].includes(e.key)){e.preventDefault();const next=e.key==='Home'?'store':e.key==='End'?'advanced':mode==='store'?'advanced':'store';setMode(next);$(next==='store'?'net-mode-store':'net-mode-advanced').focus();}};}
  function clearQuote(){quote=null;quoteContext=null;$('store-quote-review').hidden=true;}
  function resetSelection(){catalog=null;instances=[];pickedInstance=null;pickedPlan=null;clearQuote();$('store-result').textContent='';$('store-key-drawer').hidden=true;$('store-key').value='';$('store-secret').value='';}
  function regionChoices(){const old=$('store-region').value,rows=regions[chosen().id]?.[country] || []; $('store-region').replaceChildren(...rows.map(([id,a,b])=>{const o=node('option','',text(a,b));o.value=id;return o;}));if(rows.some(r=>r[0]===old))$('store-region').value=old;$('store-region').disabled=!rows.length;}
  function drawProducts(){
    $('store-products').replaceChildren(...products.map((p,i)=>{
      const card=node('div','store-product'+(i===product?' selected':'')),pick=node('button','store-product-pick');pick.type='button';pick.setAttribute('aria-pressed',String(i===product));
      const top=node('span','store-product-top');top.append(window.vaIcon(p.icon,21),node('span','store-tag',p.tag[en()?0:1]));
      pick.append(top,node('strong','',p.title[en()?0:1]),node('span','store-product-price',p.price[en()?0:1]));
      if(regions[p.id])pick.append(node('span','store-product-detail',text('Reference · confirm with live quote','参考价 · 以实时报价为准')));
      pick.append(node('span','store-product-detail',p.detail[en()?0:1]));
      pick.onclick=()=>{product=i;resetSelection();regionChoices();draw();};
      const connected=view?.providers?.find(v=>v.id===p.id)?.has_api_key,connect=node('button','store-connect'+(connected?' ready':''),connected?text('Connected · manage key','已接入 · 管理密钥'):text('Connect account','接入账号'));connect.type='button';
      connect.onclick=()=>{product=i;resetSelection();regionChoices();draw();$('store-key-drawer').hidden=false;$('store-key').focus();};card.append(pick,connect);return card;
    }));
  }
  function drawPlans(){
    $('store-catalog-note').textContent=catalog?.live ? text('Live official catalog. Request a quote for the selected term.','已获取官方实时套餐，选定时长后获取订单报价。') : text('Reference only · connect your account to load official availability and live prices.','参考规格与价格 · 接入账号后拉取实时官方报价及库存。');
    const plans=catalog?.plans || (cloud()?[{id:'reference',cpu:2,memory_gb:2}]:[]);
    if(!plans.some(p=>p.id===pickedPlan))pickedPlan=plans[0]?.id;
    $('store-plans').replaceChildren(...plans.map(p=>{const b=node('button','store-plan'+(pickedPlan===p.id?' selected':''));b.type='button';b.setAttribute('aria-pressed',String(pickedPlan===p.id));
      b.append(node('strong','',`${p.cpu ?? '—'} vCPU / ${p.memory_gb ?? '—'} GB`),node('span','',p.bandwidth_mbps ? p.bandwidth_mbps+' Mbps' : text('Regional availability varies','以地区可用库存为准')),node('span','',catalog?.live && p.price!=null && p.currency ? p.price+' '+p.currency+text(' / month',' / 月') : text('Request a live quote','接入后获取实时报价')));b.onclick=()=>{pickedPlan=p.id;clearQuote();drawPlans();};return b;}));
  }
  function drawDuration(){ $('store-duration-pills').replaceChildren(...[1,3,6,12].map(value=>{const b=node('button','',tr('month'+value));b.type='button';b.setAttribute('aria-pressed',String($('store-duration').value===String(value)));b.onclick=()=>{$('store-duration').value=String(value);clearQuote();drawDuration();};return b;})); }
  function drawInstances(){
    $('store-instances').replaceChildren(...instances.map(i=>{const card=node('label','store-instance');const radio=document.createElement('input');radio.type='radio';radio.name='cloud-instance';radio.value=i.instance_id;radio.checked=pickedInstance===i.instance_id;radio.onchange=()=>{pickedInstance=i.instance_id;};
      const details=node('div');details.append(node('strong','',i.name),node('span','',`${i.public_ip || '—'} · ${i.status} · ${i.cpu ?? '—'} vCPU / ${i.memory_gb ?? '—'} GB`),node('span','',text('Expires: ','到期：')+(i.expires_at?new Date(i.expires_at).toLocaleDateString():'—')));card.append(radio,details);
      if(i.provisioned_endpoint_id){const b=node('button','',text('Bind installed proxy','绑定已部署代理'));b.type='button';b.onclick=e=>{e.preventDefault();bind(i.provisioned_endpoint_id);};card.append(b);}return card;}));
    if(!instances.length)$('store-instances').append(node('p','',text('Refresh to list the real instances in this region.','刷新后显示此区域内真实云主机。')));
  }
  function drawLines(){const rows=(view?.pool || []).filter(e=>e.provider_id===chosen().id);$('store-lines').replaceChildren(...rows.map(e=>{const row=node('div','store-line');row.append(node('span','',`${e.label || e.proxy_rules} · ${e.country || '—'}`));const b=node('button','',text('Bind to this identity','绑定到当前身份'));b.type='button';b.onclick=()=>bind(e.id);row.append(b);return row;}));}
  function draw(){if(!view)return;const p=current();setMode(mode);
    $('store-identity-name').textContent=p?.name || text('Save a new identity first','请先保存新身份');$('store-identity-name').style.color=p?.color || '';
    $('store-network-state').textContent=p?.network.mode==='fixed_servers'?text('Bound','已绑定')+' · '+(p.network.expected_country || '—'):tr(p?.network.mode==='system'?'system':'direct');
    $('store-protections').replaceChildren(...[[p?.network.fail_closed,'Fail-Closed'],[p?.network.pause_on_ip_drift,text('Drift protection','防漂移')],[p?.env.webrtc_policy==='disable_non_proxied_udp',text('WebRTC protected','WebRTC 保护')]].filter(([on])=>on).map(([,label])=>node('span','store-protection',label)));
    $('store-countries').replaceChildren(...[['US','United States','美国'],['DE','Germany','德国'],['JP','Japan','日本'],['GB','United Kingdom','英国'],['SG','Singapore','新加坡'],['HK','Hong Kong','香港']].map(([id,a,b])=>{const el=node('button','',id+' '+text(a,b));el.type='button';el.setAttribute('aria-pressed',String(country===id));el.onclick=()=>{country=id;resetSelection();regionChoices();draw();};return el;}));
    drawProducts();drawPlans();drawDuration();drawInstances();drawLines();
    $('store-key-title').textContent=providerName(chosen().id,tr);const t=chosen().id==='tencent-lighthouse',a=chosen().id==='aliyun-swas';
    $('store-key-label').textContent=t?'SecretId':a?'AccessKey ID':text('Channel token','通道 Token');$('store-secret-label').textContent=t?'SecretKey':a?'AccessKey Secret':text('Account ID','账号 ID');
    $('store-action-adopt').hidden=!cloud();$('store-sync').hidden=cloud();$('store-catalog-refresh').hidden=!cloud();
    if(!cloud())action='buy';$('store-action-buy').textContent=cloud()?tr('storeBuy'):text('Buy / sync static lines','选购 / 同步专线');
    $('store-action-buy').setAttribute('aria-selected',String(action==='buy'));$('store-action-adopt').setAttribute('aria-selected',String(action==='adopt'));
    $('store-buy-panel').hidden=action!=='buy';$('store-adopt-panel').hidden=action!=='adopt';
  }
  function safetyArgs(){return {auto_bind_profile_id:$('store-auto-bind').checked?view.selected:null,expected_country:country,enable_safety:true,safety:{failClosed:$('store-fail-closed').checked,pauseDrift:$('store-pause-drift').checked,envSync:$('store-env-sync').checked}};}
  async function afterBind(result,profileId=view.selected){await refresh();if(result?.binding_required){$('store-result').textContent=text('Created. Select the saved endpoint to resolve its binding conflict; do not place another order.','已开通并保存端点。请核对绑定冲突后绑定，无需再次下单。');return;}
    $('store-result').textContent=result?.instance_ids?.length ? text('Cloud device created. Refresh instances, then adopt it when running.','云设备已创建。运行就绪后刷新云主机列表并一键纳管。') : result?.sync_required ? whiteLabel(text('Order accepted. Sync lines to check delivery. Order: ','订单已受理，请同步专线核对交付。订单：')+(result.order_id || ''),tr) : text('Network saved.','网络已保存。');
    if(result?.bound_profile_id && $('store-auto-preflight').checked)await window.browserUI.command('profile-preflight-open',{profile_id:profileId});}
  function bind(endpointId){existing(()=>{const profileId=view.selected,opts=safetyArgs();run('proxy-pool-bind',{endpoint_id:endpointId,profile_id:profileId},async()=>{await window.browserUI.command('ip-provider-apply-safety',{profile_id:profileId,country,safety:opts.safety});await afterBind({bound_profile_id:profileId},profileId);});});}
  $('store-region').onchange=()=>{resetSelection();draw();};
  for(const [id,value] of [['store-action-buy','buy'],['store-action-adopt','adopt']])$(id).onclick=()=>{action=value;clearQuote();draw();};
  $('store-key-close').onclick=()=>{$('store-key-drawer').hidden=true;$('store-key').value='';$('store-secret').value='';};
  $('store-key-save').onclick=()=>{const payload={provider_id:chosen().id,api_key:$('store-key').value,api_secret:$('store-secret').value};$('store-key').value='';$('store-secret').value='';run('ip-provider-save-key',payload,async()=>{$('store-key-drawer').hidden=true;clearQuote();await refresh();});};
  $('store-checkup').onclick=()=>existing(()=>run('profile-preflight-open',{profile_id:view.selected}));
  $('store-catalog-refresh').onclick=()=>{clearQuote();run('ip-provider-catalog',options(),r=>{catalog=r;drawPlans();});};
  $('store-instances-refresh').onclick=()=>run('ip-provider-cloud-instances',options(),r=>{instances=r.instances;pickedInstance=instances[0]?.instance_id;drawInstances();});
  $('store-sync').onclick=()=>run('ip-provider-sync',{provider_id:chosen().id},refresh);
  for(const id of ['store-duration','store-quantity','store-auto-bind','store-fail-closed','store-pause-drift','store-env-sync'])$(id).onchange=clearQuote;
  $('store-quote').onclick=()=>existing(()=>{const quantity=Number($('store-quantity').value),period=Number($('store-duration').value);if(!Number.isInteger(quantity)||quantity<1||quantity>10)return run('ip-provider-quote',{provider_id:chosen().id,action:'acquire',params:{quantity:0}});
    const params={country,region:$('store-region').value || undefined,quantity,duration_days:period*30,period,...(cloud()?{bundle_id:pickedPlan,blueprint_id:catalog?.blueprint_id}:{ip_type:chosen().line==='isp'?'static_isp':'static_datacenter',country_code:country})};
    // JSON IPC omits undefined optional fields.
    const context={...safetyArgs(),profileId:view.selected};clearQuote();run('ip-provider-quote',{provider_id:chosen().id,action:'acquire',params},r=>{quote=r;quoteContext=context;$('store-quote-review').hidden=false;$('store-quote-details').textContent=[providerName(r.provider_id,tr),r.summary,r.amount+' '+r.currency,country+' · '+quantity+' × '+period+text(' month(s)',' 个月'),text('Valid until: ','报价有效期至：')+new Date(r.expires_at).toLocaleString()].map(v=>whiteLabel(v,tr)).join('\n');$('store-quote-review').scrollIntoView({block:'center'});});});
  $('store-quote-cancel').onclick=clearQuote;
  $('store-pay').onclick=()=>{if(!quote)return;const q=quote,ctx=quoteContext;clearQuote();run('ip-provider-acquire',{quote_id:q.quote_id,quote_hash:q.quote_hash,confirmed:true,...ctx},r=>afterBind(r,ctx.profileId));};
  $('store-provision').onclick=()=>existing(()=>{const i=instances.find(i=>i.instance_id===pickedInstance);if(!i)return;const opts=safetyArgs(),profileId=view.selected;run('ip-provider-provision-instance',{...options(),instance_id:i.instance_id,proto:$('store-proto').value,allow_cidr:$('store-cidr').value || undefined,allow_any_ip:$('store-any-ip').checked,...opts},r=>afterBind(r,profileId));});
  return {render(next){view=next;if(lastProfile!==view.selected){lastProfile=view.selected;const p=current(),name=p?.name || '';country=p?.network.expected_country || (/美|\bUS\b/i.test(name)?'US':/德|\bDE\b/i.test(name)?'DE':/日|\bJP\b/i.test(name)?'JP':/英|\bGB\b/i.test(name)?'GB':/新加坡|\bSG\b/i.test(name)?'SG':/香港|\bHK\b/i.test(name)?'HK':'US');resetSelection();const ip=p?.egress_last_check?.ip || view.state.profiles?.find(p=>p.id==='default')?.egress_last_check?.ip;$('store-cidr').value=ip && /^\d+\.\d+\.\d+\.\d+$/.test(ip)?ip+'/32':'';$('store-any-ip').checked=false;}regionChoices();draw();}};
}
