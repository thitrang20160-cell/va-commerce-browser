import { generateProfileId, formatProfileError } from './profile-form-utils.js';
import { createStorefront, storeWords, providerName, whiteLabel } from './profile-storefront.js';
(() => {
  const $ = id => document.getElementById(id);
  const words = {tierRead:['Read','只读'],tierDraft:['Draft','草稿'],tierCommit:['Commit','提交'],tierIrreversible:['Irreversible','不可逆'],
    title:['Work profiles','工作身份'],subtitle:['Separate sessions, network and agent permissions','独立会话、网络与 AI 操作权限'],close:['Close','关闭'],create:['New profile','新建身份'],identity:['Identity','身份信息'],id:['ID','标识'],name:['Name','名称'],kind:['Kind','类型'],tags:['Tags (comma separated)','标签（逗号分隔）'],color:['Color','颜色'],network:['Independent network','独立网络'],mode:['Proxy mode','代理模式'],system:['System','系统代理'],direct:['Direct','直连'],fixed:['Fixed proxy','固定代理'],rules:['Proxy endpoint (HTTP / HTTPS / SOCKS5)','代理地址（HTTP / HTTPS / SOCKS5）'],bypass:['Bypass rules','绕过规则'],fail:['Fail-Closed: block external traffic if proxy fails','Fail-Closed：代理失效时阻断外联'],check:['Check egress','自检出口'],credentials:['Encrypted proxy credentials','独立加密代理凭据'],username:['Username','用户名'],password:['Password','密码'],saveAuth:['Save credentials','保存凭据'],clearAuth:['Clear credentials','清除凭据'],environment:['Environment consistency','环境一致性'],webrtc:['WebRTC policy','WebRTC 策略'],protected:['Disable non-proxied UDP','禁用非代理 UDP'],default:['Default','默认'],timezone:['Timezone (auto or IANA)','时区（auto 或 IANA）'],locale:['Locale','区域语言'],language:['Accept-Language','请求语言'],viewport:['Viewport','视口'],desktop:['Desktop','桌面'],compact:['Compact','紧凑'],policy:['Agent action policy','AI 操作策略'],policyMode:['Mode','策略模式'],auto:['Allow within limit','限额内自动放行'],ask:['Ask before commits','提交前审批'],readOnly:['Read only','只读'],risk:['Maximum automatic risk','自动放行风险上限'],remote:['Allow remote relay','允许远端中继'],origins:['Allowed origins (one per line; empty = unrestricted)','允许来源（每行一个，留空不限制）'],denied:['Denied origins','禁止来源'],clients:['Allowed clients (one per line, * = all)','允许客户端（每行一个，* 表示全部）'],save:['Save profile','保存身份'],switch:['Switch to profile','切换到此身份'],delete:['Delete profile','删除身份'],saved:['Saved','已保存'],busy:['Working…','处理中…'],configured:['Credential reference configured; passwords are never read back.','已配置凭据引用，密码不会回读。'],empty:['No proxy credentials configured.','尚未配置代理凭据。'],first:['Save the profile first.','请先保存身份。'],confirm:['Delete this profile and its stored session data? Close its tabs first.','删除此身份及其会话数据？请先关闭该身份的标签页。']
  };
  Object.assign(words, { poolTitle:['Proxy pool','代理池'], poolHint:['Credentials are encrypted and copied into the selected Profile scope.','凭据加密保存并独立复制到所选身份。'],
    poolRefresh:['Refresh','刷新'], poolBind:['Bind to this profile','绑定当前身份'], poolRemove:['Remove endpoint','移除端点'], poolManage:['Add or import endpoints','添加或批量导入'],
    poolLabel:['Label','端点名称'], poolAdd:['Add encrypted endpoint','加密保存端点'], poolBatch:['One endpoint per line; no embedded credentials','每行一个端点；地址中不得内嵌账密'], poolImport:['Import','批量导入'], poolEmpty:['No saved endpoints','暂无已保存端点'] });
  Object.assign(words, { expectedCountry:['Expected country (2 letters)','目标国家（2 位代码）'], pauseDrift:['Pause writes on IP drift / country mismatch','IP 漂移或国家不匹配时暂停写入'], preflight:['Environment checkup','一键环境体检'], ackDrift:['Confirm new IP and resume','确认新 IP 并恢复'],
    geoMode:['Geolocation','地理位置'],geoOff:['Off','关闭'],geoAuto:['Follow egress','跟随出口 IP'],geoManual:['Manual','手动经纬度'],latitude:['Latitude','纬度'],longitude:['Longitude','经度'],colorScheme:['Color scheme','色彩模式'],light:['Light','亮色'],dark:['Dark','暗色'],dpr:['Pixel ratio (DPR)','像素比（DPR）'],
    poolScheme:['Default protocol','默认协议'],poolExpiry:['Expires at (local time)','到期时间（本地时间）'],poolType:['IP type','IP 类型'],unknown:['Unknown','未知'],datacenter:['Datacenter','机房'],residential:['Residential','住宅'],forceShare:['Force shared binding (confirmation required)','强制共享绑定（需再次确认）'],
    shareConfirm:['Share this proxy with other profiles? This creates an environment collision.','确认与其他身份共享此代理？这会产生环境冲突。'], collision:['Shared endpoint / IP detected','检测到共享代理或出口 IP'],expired:['Expired','已过期'],soon:['Expires within 7 days','7 天内到期'],
    poolBatch:['host:port:user:pass / socks5://user:pass@host:port. Credentials go directly to the system encrypted vault; never saved as plaintext.','支持 host:port:user:pass / socks5://user:pass@host:port。账密自动写入系统加密库，绝不明文保存。'] });
  Object.assign(words, {
    providersTitle:['IP Providers','IP 供应商（阶段 2）'],providersHint:['Encrypted keys, static IP sync and local payment confirmation.','加密密钥、静态 IP 同步与本地付费确认。'],providerSelect:['Provider','供应商'],baseUrl:['Base URL (HTTPS)','Base URL（HTTPS）'],apiSecret:['API Secret / API ID (optional)','API Secret / API ID（可选）'],cooldownDays:['Cooldown days (7–180)','冷却天数（7–180）'],enabled:['Enabled','启用'],providerSave:['Save configuration','保存配置'],keySave:['Save encrypted key','保存加密密钥'],keyClear:['Clear key','清除密钥'],keyPresent:['Key encrypted','密钥已加密'],keyAbsent:['No key','未配置密钥'],connected:['Last sync succeeded','最近同步成功'],notSynced:['Not synced','尚未同步'],disabled:['Disabled','已停用'],accountSummary:['Account summary','账户余额摘要'],syncStatic:['Sync static IPs','同步静态 IP'],advancedMapping:['REST paths and field mapping (JSON)','REST 路径与字段映射（JSON）'],authHeader:['Authentication header','认证请求头'],authMode:['Authentication mode','认证方式'],endpointMapping:['Endpoints (method, path, encoding)','端点（method、path、encoding）'],fieldMapping:['Field paths','字段路径'],providerRelease:['Release to cooldown','释放并进冷却池'],renewQuote:['Renew quote','续费报价'],acquireTitle:['Acquire static IPs','购买静态 IP'],orderParams:['Order parameters (JSON; no credentials)','订单参数（JSON；不得包含密钥）'],acquireQuote:['Acquire quote','获取购买报价'],paymentReview:['Review payment','核对付费订单'],paymentHint:['Only this local confirmation can execute payment. Check an uncertain order upstream before retrying.','仅本地人工确认可执行付费。结果不明时请先核对上游订单，再决定是否重新报价。'],confirmPayment:['Confirm payment','确认付费'],confirmRenew:['Confirm renewal','确认续费'],confirmAcquire:['Confirm acquisition','确认购买'],cancel:['Cancel','取消'],cooldownTitle:['Cooldown pool','冷却回收池'],cooldownEmpty:['No active cooldown entries','暂无冷却记录'],cooldownOverride:['Override cooldown for this binding','明确覆写冷却限制并绑定'],cooldownConflict:['This IP is cooling down for another profile:','此 IP 仍处于其他身份的冷却期：'],clearEntry:['Clear','清除'],clearConfirm:['Clear this cooldown record and permit reuse?','清除此冷却记录并允许复用？'],releaseConfirm:['Disconnect this endpoint and place it in cooldown? No upstream payment or cancellation is performed.','解绑此端点并移入冷却池？此操作不会向上游付费或退订。'],missing:['missing','上游缺失'],released:['released','已释放'],daysLeft:['days remaining','天剩余'],quantity:['Quantity','数量'],duration:['Days','天数'],expires:['Valid until','有效期至'],balance:['Balance','余额'],activeCount:['Active','有效 IP'],expiringCount:['Expiring','即将到期'],syncTotal:['Total','同步总数'],createdCount:['Created','新增'],updatedCount:['Updated','更新'],missingCount:['Missing','缺失'],noValue:['Not available','暂无数据'],isp:['ISP','ISP'],
    gatewayNote:['Header-auth gateway template. Configure the issued header-compatible HTTPS endpoint and paths.','请求头认证网关模板。请按获配的请求头兼容接口配置 URL 与路径。'],staticNote:['API Key = channel token; API Secret = account ID. Confirm paths and field maps before payment.','API Key 对应通道 Token；API Secret 对应账号 ID。付费前请核对接口路径和字段映射。'],cloudNote:['Native signed cloud API. Use Quick Store for plans and proxy deployment.','原生签名云 API。请在一键选购中读取套餐或部署代理。'],genericNote:['HTTPS JSON REST only. Keys are sent in headers; query-string credentials are rejected.','仅支持 HTTPS JSON REST。密钥通过请求头发送，禁止放入 URL 查询参数。'],invalidJson:['Invalid JSON configuration','JSON 配置格式无效'],quoteExpired:['Quote expired; request a new quote.','报价已过期，请重新获取。']
  });
  Object.assign(words,storeWords);
  let state, selected = null, creating = false, busy = false, idEdited = false, storefront = null;
  const tr = key => words[key]?.[state?.locale === 'en' ? 0 : 1] || key;
  let pool = [];
  function renderPool() {
    const current = $('pool-endpoints').value;
    $('pool-endpoints').replaceChildren(...(pool.length ? pool : [{ id: '', label: tr('poolEmpty') }]).map(endpoint => {
      const option = document.createElement('option'); option.value = endpoint.id; const badge = expiry(endpoint);
      option.textContent = whiteLabel([endpoint.provider_id && '[' + providerName(endpoint.provider_id,tr) + ']',endpoint.provider_status === 'provider_missing' && '[' + tr('missing') + ']',endpoint.provider_status === 'released' && '[' + tr('released') + ']',badge && '[' + tr(badge) + ']', endpoint.label || endpoint.proxy_rules, tr(endpoint.ip_type || 'unknown')].filter(Boolean).join(' · '),tr); return option;
    }));
    if (pool.some(p => p.id === current)) $('pool-endpoints').value = current;
    poolStatus();
    storefront?.render({state,selected,providers,pool});
  }
  function expiry(endpoint) { const left = Date.parse(endpoint?.expires_at) - Date.now(); return left <= 0 ? 'expired' : left <= 7*86400000 ? 'soon' : ''; }
  function poolStatus() {
    const endpoint = pool.find(p => p.id === $('pool-endpoints').value), badge = expiry(endpoint);
    const collision = state?.profiles?.some(p => p.id !== selected && p.network.endpoint_ref === endpoint?.id);
    $('pool-status').textContent = [badge && tr(badge), collision && tr('collision')].filter(Boolean).join(' · ');
    $('pool-status').className = badge === 'expired' ? 'expiry-expired' : badge || collision ? 'expiry-soon' : '';
  }
  async function refreshPool() { const result = await browserUI.command('proxy-pool-list'); pool = result.endpoints || []; renderPool(); }
  const lines = id => $(id).value.split(/\r?\n/).map(v => v.trim()).filter(Boolean);
  function render(stateValue) {
    state = stateValue; document.documentElement.lang = state.locale === 'en' ? 'en' : 'zh-CN';
    $('name').placeholder = state.locale === 'en' ? 'e.g. US A / My space' : '如：光锥 / 美站 A';
    $('id').placeholder = state.locale === 'en' ? 'Optional · generated automatically' : '可选 · 留空自动生成';
    document.documentElement.dataset.theme = state.theme || 'dark'; document.title = tr('title');
    $('provider-url').placeholder = state.locale === 'en' ? 'Leave blank for default HTTPS gateway' : '留空使用默认通道地址（HTTPS）';
    document.querySelectorAll('[data-text]').forEach(el => { el.textContent = tr(el.dataset.text); });
    for (const [id, icon] of [['create', 'plus'], ['preflight', 'shield-check'], ['check', 'globe'], ['provider-key-save', 'key'], ['pool-refresh', 'refresh']]) $(id).prepend(window.vaIcon(icon, 14));
    renderPool();
    renderProviderStatus(); renderCooldowns(); renderQuote();
    $('profiles').replaceChildren(...(state.profiles || []).map(profile => {
      const button = document.createElement('button'); button.type = 'button'; button.className = 'profile-row';
      button.disabled = busy;
      button.style.setProperty('--profile-color', profile.color);
      const avatar = document.createElement('span'); avatar.className = 'profile-avatar'; avatar.dataset.initial = Array.from(profile.name.trim())[0]?.toLocaleUpperCase() || '?'; avatar.setAttribute('aria-hidden', 'true');
      const name = document.createElement('span'); name.className = 'profile-name'; name.textContent = profile.name;
      const dot = document.createElement('span'); dot.className = 'profile-network-dot' + (profile.fail_closed_blocked ? ' blocked' : ''); dot.setAttribute('aria-hidden', 'true');
      button.append(avatar, name, dot); button.setAttribute('aria-label', profile.name);
      button.setAttribute('aria-current', String(profile.id === selected));
      button.onclick = () => select(profile.id); return button;
    }));
    if (state.profile_editor) { const request = state.profile_editor; delete state.profile_editor; select(request.create ? null : request.profile_id || state.active_profile_id); }
    else if (!selected && !creating && state.profiles?.length) select(state.active_profile_id || state.profiles[0].id);
  }
  function select(id) {
    creating = !id; selected = id;
    $('identity-editor').open = !id;
    idEdited = false;
    const p = state.profiles.find(row => row.id === id);
    const values = { id:p?.id || '', name:p?.name || '', kind:p?.kind || 'general', tags:p?.tags?.join(', ') || '', color:p?.color || '#4f8ef7',
      'expected-country':p?.network.expected_country || '', 'geo-mode':p?.env.geolocation_mode || 'off', latitude:p?.env.latitude ?? '',longitude:p?.env.longitude ?? '', 'color-scheme':p?.env.color_scheme || 'inherit',dpr:p?.env.dpr ?? '',
      mode:p?.network.mode || 'system', proxy:p?.network.proxy_rules || '', bypass:p?.network.bypass_rules || '',
      webrtc:p?.env.webrtc_policy || 'disable_non_proxied_udp', timezone:p?.env.timezone || 'auto', locale:p?.env.locale || '', language:p?.env.accept_language || '', viewport:p?.env.viewport_preset || 'default',
      'policy-mode':p?.policy.default_mode || 'ask_commit', risk:p?.policy.max_auto_tier || 'draft', origins:p?.policy.allowed_origins.join('\n') || '', denied:p?.policy.denied_origins.join('\n') || '', clients:p?.policy.allowed_clients.join('\n') || '*' };
    for (const [key,value] of Object.entries(values)) $(key).value = value;
    $('id').disabled = Boolean(id); $('remote').checked = p?.policy.allow_remote_relay || false;
    $('pause-drift').checked = p ? p.network.pause_on_ip_drift : true;
    $('ack-drift').hidden = !p?.network.drift_paused;
    $('pool-share').checked = false;
    resetCooldownOverride();
    $('fail-closed').checked = p?.network.fail_closed || false;
    $('delete').disabled = !id || id === 'default';
    $('username').value = ''; $('password').value = '';
    $('auth-status').textContent = tr(p?.network.credential_ref ? 'configured' : 'empty');
    $('egress').textContent = p?.fail_closed_blocked ? 'Fail-Closed' : p?.egress_last_check ? [p.egress_last_check.ip,p.egress_last_check.country,p.egress_last_check.timezone,p.egress_last_check.error].filter(Boolean).join(' · ') : '';
    $('status').textContent = ''; $('error').hidden = true; render(state);
    if (creating) $('name').focus();
  }
  async function run(command,args,after,success) {
    if (busy) return; busy = true; $('error').hidden = true; $('status').textContent = tr('busy');
    const controls = [...document.querySelectorAll('button')]; controls.forEach(el => el.disabled = true);
    try { const result = await window.browserUI.command(command,args);
      if (result?.__profile_error) throw Object.assign(new Error(result.code), {code:result.code,cooldown_matches:result.cooldown_matches});
      await after?.(result); $('status').textContent = success || tr('saved'); }
    catch (error) { $('error').textContent = formatProfileError(error, state?.locale === 'en'); $('error').hidden = false; $('status').textContent = '';
      if (error.code === 'PROXY_IN_COOLDOWN') { $('cooldown-override-row').hidden = false; $('cooldown-conflict').textContent = tr('cooldownConflict') + '\n' + (error.cooldown_matches || []).map(m => [m.profile_name,m.proxy,new Date(m.cooldown_until).toLocaleString()].join(' · ')).join('\n'); }
    }
    finally { busy = false; document.querySelectorAll('button').forEach(el => el.disabled = false); $('delete').disabled = !selected || selected === 'default'; }
  }
  async function refresh(id = selected) { render(await window.browserUI.command('profile-list')); if (id) select(id); }
  function existing(action) { if (!selected) { $('error').textContent = tr('first'); $('error').hidden = false; return; } return action(); }
  $('form').onsubmit = event => {
    event.preventDefault();
    const name = $('name').value.trim(); let auto = false;
    if (creating) {
      let id = $('id').value.trim();
      if (!id || (!idEdited) || (id === name && /[^\x00-\x7f]/.test(id))) {
        id = generateProfileId(name, state.profiles.map(p => p.id)); auto = true; $('id').value = id;
      }
      if (!/^[a-z][a-z0-9_-]{1,39}$/.test(id)) { $('error').textContent = formatProfileError({code:'PROFILE_ID_INVALID'}, state.locale === 'en'); $('error').hidden = false; return; }
      $('id').value = id;
    }
    const input = { name:$('name').value, kind:$('kind').value, tags:$('tags').value.split(',').map(v=>v.trim()).filter(Boolean), color:$('color').value,
      network:{mode:$('mode').value,proxy_rules:$('proxy').value,bypass_rules:$('bypass').value,fail_closed:$('fail-closed').checked,expected_country:$('expected-country').value.toUpperCase() || null,pause_on_ip_drift:$('pause-drift').checked},
      env:{webrtc_policy:$('webrtc').value,timezone:$('timezone').value,locale:$('locale').value,accept_language:$('language').value,viewport_preset:$('viewport').value,ua_mode:'sanitized_default',geolocation_mode:$('geo-mode').value,latitude:$('latitude').value === '' ? null : Number($('latitude').value),longitude:$('longitude').value === '' ? null : Number($('longitude').value),color_scheme:$('color-scheme').value,dpr:$('dpr').value ? Number($('dpr').value) : null},
      policy:{default_mode:$('policy-mode').value,max_auto_tier:$('risk').value,allow_remote_relay:$('remote').checked,allowed_origins:lines('origins'),denied_origins:lines('denied'),allowed_clients:lines('clients')} };
    if (!selected) input.id = $('id').value;
    const id = selected || input.id;
    const success = auto ? (state.locale === 'en' ? 'Generated profile ID: ' : '已自动生成环境标识：') + id + ' · ' + tr('saved') : null;
    run(selected?'profile-update':'profile-create',selected?{profile_id:selected,patch:input}:input,()=>refresh(id),success);
  };
  $('id').oninput = () => { if (creating) idEdited = true; };
  $('name').oninput = () => { if (creating && !idEdited) $('id').value = generateProfileId($('name').value, state.profiles.map(p => p.id)); };
  $('preflight').onclick = () => existing(()=>run('profile-preflight-open',{profile_id:selected}));
  $('ack-drift').onclick = () => existing(()=>run('profile-ack-drift',{profile_id:selected},()=>refresh()));
  $('pool-endpoints').onchange = () => { poolStatus(); resetCooldownOverride(); cancelQuote(); };
  $('create').onclick = () => select(null);
  $('check').onclick = () => existing(()=>run('profile-check-egress',{profile_id:selected},()=>refresh()));
  $('switch').onclick = () => existing(()=>run('profile-switch',{profile_id:selected},()=>refresh()));
  $('delete').onclick = () => existing(()=>{if(confirm(tr('confirm')))run('profile-delete',{profile_id:selected},async()=>{selected=null;creating=false;await refresh(null);});});
  $('save-auth').onclick = () => existing(()=>run('profile-set-proxy-auth',{profile_id:selected,username:$('username').value,password:$('password').value},()=>refresh()));
  $('clear-auth').onclick = () => existing(()=>run('profile-clear-proxy-auth',{profile_id:selected},()=>refresh()));
  $('pool-refresh').onclick = () => run('proxy-pool-list', {}, refreshPool);
  $('pool-add').onclick = () => {
    const payload = { proxy_rules: $('pool-rules').value, label: $('pool-label').value, fail_closed: $('pool-fail').checked, expires_at:$('pool-expiry').value ? new Date($('pool-expiry').value).toISOString() : null,ip_type:$('pool-type').value };
    if ($('pool-username').value || $('pool-password').value) { payload.username = $('pool-username').value; payload.password = $('pool-password').value; }
    $('pool-password').value = ''; $('pool-username').value = '';
    void run('proxy-pool-add', payload, refreshPool);
  };
  $('pool-import').onclick = () => {
    const text = $('pool-lines').value; $('pool-lines').value = '';
    return run('proxy-pool-import-formatted', { text, options: { defaultScheme:$('pool-scheme').value,failClosed:$('pool-fail').checked,
      expiresAt:$('pool-expiry').value ? new Date($('pool-expiry').value).toISOString() : null,ipType:$('pool-type').value } }, refreshPool);
  };
  $('pool-remove').onclick = () => { if ($('pool-endpoints').value) void run('proxy-pool-remove', { endpoint_id: $('pool-endpoints').value }, refreshPool); };
  $('pool-bind').onclick = () => existing(() => { if ($('pool-share').checked && !confirm(tr('shareConfirm'))) return; if ($('pool-endpoints').value) return run('proxy-pool-bind', { endpoint_id: $('pool-endpoints').value, profile_id: selected,allowCollision:$('pool-share').checked,allow_cooldown_override:$('cooldown-override').checked }, async () => { await refresh(); await refreshProviders(); }); });
  Object.assign(words,{syncRequired:['Order accepted; sync static IPs to check delivery. Order: ','订单已受理，请同步静态 IP 核对交付。订单：'],syncFailed:['Last request failed','最近请求失败']});
  let providers = [], cooldowns = [], quote = null, summary = null, pendingOrder = null;
  const providerId = () => $('provider-select').value;
  const provider = () => providers.find(p => p.id === providerId());
  const endpoint = () => pool.find(p => p.id === $('pool-endpoints').value);
  function resetCooldownOverride() { $('cooldown-override').checked = false; $('cooldown-override-row').hidden = true; $('cooldown-conflict').textContent = ''; }
  function cancelQuote() { quote = null; renderQuote(); }
  function renderQuote() {
    $('provider-quote').hidden = !quote; if (!quote) return;
    $('provider-quote-details').textContent = whiteLabel([providerName(quote.provider_id,tr) + ' · ' + quote.summary, quote.amount + ' ' + quote.currency,
      tr('quantity') + ': ' + quote.quantity + ' · ' + tr('duration') + ': ' + quote.duration_days, tr('expires') + ': ' + new Date(quote.expires_at).toLocaleString()].join('\n'),tr);
    $('provider-pay').textContent = tr(quote.action === 'renew' ? 'confirmRenew' : 'confirmAcquire');
  }
  function renderProviderStatus() {
    const p = provider(); if (!p) return;
    $('provider-key-state').textContent = tr(p.has_api_key ? 'keyPresent' : 'keyAbsent');
    $('provider-connection').textContent = tr(!p.enabled ? 'disabled' : p.last_error_code ? 'syncFailed' : p.last_sync_at ? 'connected' : 'notSynced');
    $('provider-order-status').textContent = pendingOrder ? whiteLabel(tr('syncRequired') + pendingOrder,tr) : '';
    $('provider-template-note').textContent = tr(p.template_id === 'ipfoxy' ? 'staticNote' : p.template_id === 'kookeey' ? 'gatewayNote' : p.template_id.includes('lighthouse') || p.template_id.includes('swas') ? 'cloudNote' : 'genericNote');
    const s = p.last_sync_summary;
    $('provider-sync-status').textContent = s ? [new Date(s.synced_at).toLocaleString(), tr('syncTotal') + ': ' + s.total,tr('createdCount') + ': ' + s.created,tr('updatedCount') + ': ' + s.updated,tr('missingCount') + ': ' + s.missing].join(' · ') : '';
    $('provider-balance').textContent = summary ? [tr('balance') + ': ' + (summary.balance ?? tr('noValue')) + ' ' + (summary.currency || ''),tr('activeCount') + ': ' + (summary.active_count ?? tr('noValue')),tr('expiringCount') + ': ' + (summary.expiring_count ?? tr('noValue'))].join(' · ') : '';
  }
  function selectProvider() {
    const p = provider(); if (!p) return;
    $('provider-url').value = /ipfoxy|kookeey/i.test(p.base_url || '') ? '' : p.base_url || '';
    $('provider-url').placeholder = state?.locale === 'en' ? 'Leave blank for default HTTPS gateway' : '留空使用默认通道地址（HTTPS）';
    $('provider-auth-header').value = p.auth_header || (p.template_id === 'ipfoxy' ? 'api-token' : p.template_id === 'kookeey' ? 'X-API-Key' : 'Authorization');
    $('provider-auth-mode').value = p.auth_scheme || (p.template_id === 'generic-http' ? 'bearer' : 'header');
    $('provider-days').value = p.cooldown_days; $('provider-enabled').checked = p.enabled;
    $('provider-paths').value = JSON.stringify(p.endpoints_config || {}, null, 2); $('provider-fields').value = JSON.stringify(p.field_map || {}, null, 2);
    $('provider-key').value = ''; $('provider-secret').value = ''; summary = null; pendingOrder = null; cancelQuote(); renderProviderStatus();
  }
  function renderCooldowns() {
    $('provider-cooldowns').replaceChildren(...cooldowns.map(entry => {
      const row = document.createElement('div'); row.className = 'cooldown-row'; row.setAttribute('role','listitem');
      const text = document.createElement('span'), clear = document.createElement('button'); clear.type = 'button'; clear.textContent = tr('clearEntry');
      text.textContent = whiteLabel([entry.egress_ip || entry.proxy_key || entry.endpoint_id,entry.last_profile_name || '—'].join(' · '),tr);
      const remaining = document.createElement('small'); remaining.className = 'cooldown-days'; remaining.textContent = Math.max(0,Math.ceil((Date.parse(entry.cooldown_until) - Date.now()) / 86400000)) + ' ' + tr('daysLeft'); text.append(remaining);
      clear.onclick = () => { if (confirm(tr('clearConfirm'))) run('ip-provider-cooldown-clear',{id:entry.id},refreshProviders); };
      row.append(text,clear); return row;
    }));
    if (!cooldowns.length) $('provider-cooldowns').textContent = tr('cooldownEmpty');
  }
  async function refreshProviders() {
    const result = await browserUI.command('ip-provider-list'); providers = result.providers;
    cooldowns = (await browserUI.command('ip-provider-cooldown-list')).entries; renderProviderStatus(); renderCooldowns(); await refreshPool();
  }
  function jsonInput(id) { try { const v = JSON.parse($(id).value); if (!v || Array.isArray(v) || typeof v !== 'object') throw Error(); return v; } catch { throw Error(tr('invalidJson')); } }
  $('provider-select').onchange = selectProvider;
  $('provider-config-save').onclick = () => {
    let config; try { config = { base_url:$('provider-url').value || provider()?.base_url || '',auth_header:$('provider-auth-header').value,auth_scheme:$('provider-auth-mode').value,
      enabled:$('provider-enabled').checked,cooldown_days:Number($('provider-days').value),endpoints_config:jsonInput('provider-paths'),field_map:jsonInput('provider-fields') }; }
    catch (error) { $('error').textContent = error.message; $('error').hidden = false; return; }
    run('ip-provider-configure',{provider_id:providerId(),config},async()=>{cancelQuote();await refreshProviders();});
  };
  $('provider-key-save').onclick = () => {
    const payload = {provider_id:providerId(),api_key:$('provider-key').value,api_secret:$('provider-secret').value}; $('provider-key').value = ''; $('provider-secret').value = '';
    run('ip-provider-save-key',payload,async()=>{cancelQuote();await refreshProviders();});
  };
  $('provider-key-clear').onclick = () => run('ip-provider-clear-key',{provider_id:providerId()},async()=>{cancelQuote();await refreshProviders();});
  $('provider-summary').onclick = () => run('ip-provider-summary',{provider_id:providerId()},result=>{summary=result;renderProviderStatus();});
  $('provider-sync').onclick = () => run('ip-provider-sync',{provider_id:providerId()},refreshProviders);
  $('provider-cooldown-refresh').onclick = () => run('ip-provider-cooldown-list',{},result=>{cooldowns=result.entries;renderCooldowns();});
  $('provider-release').onclick = () => { const e = endpoint(); if (e && confirm(tr('releaseConfirm'))) run('ip-provider-release',{provider_id:e.provider_id,endpoint_id:e.id,profile_id:selected},async()=>{await refresh();await refreshProviders();}); };
  const showQuote = result => { quote = result; renderQuote(); $('provider-quote').scrollIntoView({block:'center'}); };
  $('provider-renew-quote').onclick = () => {
    const e = endpoint(); if (!e?.provider_id) return;
    $('provider-select').value = e.provider_id; selectProvider();
    run('ip-provider-quote',{provider_id:e.provider_id,action:'renew',params:{external_id:e.external_id,quantity:1,duration_days:30}},showQuote);
  };
  $('provider-acquire-quote').onclick = () => { let params; try { params=jsonInput('provider-order-params'); } catch (error) { $('error').textContent=error.message;$('error').hidden=false;return; } run('ip-provider-quote',{provider_id:providerId(),action:'acquire',params},showQuote); };
  $('provider-quote-cancel').onclick = cancelQuote;
  $('provider-pay').onclick = () => {
    if (!quote) return;
    if (Date.parse(quote.expires_at) <= Date.now()) { cancelQuote(); $('error').textContent=tr('quoteExpired');$('error').hidden=false;return; }
    const q=quote;cancelQuote();
    run('ip-provider-' + q.action,{quote_id:q.quote_id,quote_hash:q.quote_hash,confirmed:true},async result=>{pendingOrder=result.sync_required?result.order_id:null;await refreshProviders();});
  };
  $('close').onclick = () => window.browserUI.command('profile-modal-close');
  document.addEventListener('keydown',event=>{if(event.key==='Escape')window.browserUI.command('profile-modal-close');});
  window.browserUI.subscribe(render);
  const showError = error => { $('error').textContent = formatProfileError(error, state?.locale === 'en'); $('error').hidden = false; };
  storefront=createStorefront({$,tr,run,existing,refresh:async()=>{await refresh();await refreshProviders();}});
  window.browserUI.command('profile-list').then(render).catch(showError);
  refreshPool().catch(showError);
  refreshProviders().then(selectProvider).catch(showError);
})();
