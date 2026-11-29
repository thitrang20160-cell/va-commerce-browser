function bindProductDiscovery($, command) {
  let state, result, busy = false;
  const selected = new Set();
  const i18n = window.browserI18n;
  const t = (key, ...args) => i18n ? i18n.t(key, ...args) : key;
  const L=(zh,en)=>state?.locale==='en'?en:zh;
  const panel = $('product-discovery');
  const message = $('discovery-message');
  const statuses = {
    verification_required: '亚马逊要求验证。请打开新标签中的验证页，完成后点「分析当前页」。',
    sign_in_required: '亚马逊要求登录。登录后可分析当前页面。',
    browser_busy: '浏览器当前处于「暂停接管」或忙碌状态，请先点击上方「恢复 Agent」再试。',
    keyword_needed: '暂未自动映射到英文词，已为你展开下方「Amazon 英文搜索词」，填写后点「开始发掘」即可。',
    no_results: '本页还未识别到商品。可换关键词或分析已打开的搜索页。',
    page_loading: '页面还在加载，请稍后分析当前页。',
    unsupported_store: '请先打开 Amazon 美国站的搜索结果页。',
  };

  function hasSellerStar() {
    return Array.isArray(state?.enabled_panels) ? state.enabled_panels.includes('sellerstar-batch') : true;
  }

  function updateButtons() {
    const confirmBtn = $('discovery-confirm');
    const batch = state?.sellerstar_batch;
    const ssEnabled = hasSellerStar();
    confirmBtn.hidden = !ssEnabled;
    confirmBtn.disabled = busy || !selected.size || result?.account?.status !== 'connected' ||
      ['running', 'paused'].includes(batch?.phase) || Boolean(state?.paused);
    confirmBtn.textContent = t('discoveryConfirm', selected.size);
    $('discovery-search').disabled = busy;
    $('discovery-current').disabled = busy;
    if ($('discovery-open-modal')) $('discovery-open-modal').disabled = busy || !result?.items?.length;
    if ($('discovery-export-csv')) $('discovery-export-csv').disabled = busy || !result?.items?.length;
    if ($('discovery-export-json')) $('discovery-export-json').disabled = busy || !result?.items?.length;
  }

  function openGalleryModal(focusAsin = null) {
    if (!result?.items?.length) return;
    command('discovery-modal-open', { result, focus_asin: focusAsin });
  }

  function render() {
    $('discovery-ranked').hidden = !result?.items?.length;
    if (!result?.items?.length) return;
    const ssEnabled = hasSellerStar();
    $('discovery-items').replaceChildren(...result.items.map(item => {
      const row = document.createElement('div');
      row.className = 'batch-row discovery-thumb-row';
      if (ssEnabled && window.discoveryCanCollect(item)) {
        const pick = document.createElement('input');
        pick.type = 'checkbox';
        pick.checked = selected.has(item.asin);
        pick.onclick = e => e.stopPropagation();
        pick.onchange = () => {
          if (pick.checked) selected.add(item.asin);
          else selected.delete(item.asin);
          updateButtons();
        };
        row.append(pick);
      }
      if (item.image) {
        const img = document.createElement('img');
        img.className = 'mini-thumb';
        img.src = item.image;
        img.alt = item.title || item.asin;
        img.loading = 'lazy';
        img.onerror = () => img.remove();
        row.append(img);
      }
      const block = document.createElement('div');
      const title = document.createElement('strong');
      title.textContent = item.rank + ' · ' + item.title;
      const meta = document.createElement('small');
      const price = window.discoveryMoney(item.data.listed_price,item);
      const decision = item.decision === 'eligible' ? L('符合条件','Eligible') : L('待补充数据','Needs evidence');
      const tags = [item.marketplace||'amazon_us',item.asin, price, decision];
      if (item.already_collected) tags.push('塞星已有');
      if (item.risk_flags?.length) tags.push('⚠ ' + item.risk_flags[0].label);
      meta.textContent = tags.join(' · ');
      const reasons = document.createElement('small');
      reasons.textContent = (state?.locale==='en'?(item.reasons_en||item.reasons):item.reasons).slice(0, 2).join(' · ');
      const actions = document.createElement('div');
      actions.className = 'mini-row-links';
      const previewBtn = document.createElement('button');
      previewBtn.type = 'button';
      previewBtn.className = 'mini-link-btn';
      previewBtn.textContent = t('discoveryPreviewItem');
      previewBtn.onclick = e => { e.stopPropagation(); openGalleryModal(item.asin); };
      const openBtn = document.createElement('button');
      openBtn.type = 'button';
      openBtn.className = 'mini-link-btn';
      openBtn.textContent = t('discoveryOpenProduct');
      openBtn.onclick = e => { e.stopPropagation(); command('new', { url: item.url }); };
      actions.append(previewBtn, openBtn);
      block.append(title, meta, reasons, actions);
      row.onclick = () => openGalleryModal(item.asin);
      row.append(block);
      return row;
    }));
    updateButtons();
  }

  async function search(useCurrent) {
    if (busy) return;
    const input = { intent: $('discovery-intent').value.trim() };
    const keyword = $('discovery-keyword').value.trim();
    if (keyword) input.keyword = keyword;
    if(!useCurrent)input.marketplace=$('discovery-marketplace').value;
    for (const key of ['strategy', 'fulfillment']) {
      const value = $('discovery-' + key).value;
      if (value) input[key] = value;
    }
    for (const control of $('discovery-metrics').querySelectorAll('input')) {
      if (control.value !== '' && !control.checkValidity()) { message.textContent = '请检查筛选字段的数值。'; return; }
      if (control.value !== '') input[control.dataset.field] = Number(control.value);
    }
    if ($('discovery-ip').checked) input.require_ip_review = true;
    const evidence = $('discovery-evidence').value.trim();
    if (evidence) {
      try { input.evidence = JSON.parse(evidence); }
      catch { message.textContent = '补充数据不是有效的 JSON。'; return; }
    }
    if (useCurrent && state?.active) input.tab_id = state.active;
    result = null;
    selected.clear();
    render();
    busy = true;
    updateButtons();
    message.textContent = L('正在读取目标平台商品…','Reading marketplace products…');
    try {
      result = await command('product-discovery', input);
      if (!result) { message.textContent = '读取失败，请根据提示检查页面。'; return; }
      if (result.status !== 'ok') {
        const en={verification_required:'Verification required. Complete it manually in the foreground, then analyze the current page.',sign_in_required:'Sign in manually, then analyze the current page.',unsupported_store:'Open a supported marketplace page.',browser_busy:'Resume the browser before searching.',keyword_needed:'Enter a search keyword.',no_results:'No product cards were recognized.',page_loading:'Page loading; try analyzing it after loading.'};
        message.textContent = L(({verification_required:'平台要求验证，请到前台手动完成后分析当前页。',sign_in_required:'平台要求登录，请手动登录后分析当前页。',unsupported_store:'请打开支持的站点页面。'})[result.status]||statuses[result.status]||'当前页没有可读数据。',en[result.status]||'No readable product data.');
        if (result.status === 'keyword_needed') {
          const drawer = panel.querySelector('.advanced-drawer');
          if (drawer) drawer.open = true;
          $('discovery-keyword')?.focus();
        }
        return;
      }
      const { plan } = result;
      const basis = result.items[0]?.ranking_basis;
      const ranking = basis === 'monthly_contribution_scenario' ? '按月贡献情景排序。' : basis === 'unit_contribution' ? '按单件贡献排序。' : '';
      const ssHint = hasSellerStar() && result.account?.status !== 'connected' ? ' 登录塞星后可确认采集。' : '';
      message.textContent = (plan.keyword ? plan.keyword + ' · ' : '') + L('已读取 '+result.observed_count+' 件，排除 '+result.excluded_count+' 件，列出 '+result.items.length+' 件。'+ssHint+ranking,`Observed ${result.observed_count} · Excluded ${result.excluded_count} · Ranked ${result.items.length}`);
      render();
      openGalleryModal();
    } finally { busy = false; updateButtons(); }
  }

  async function exportReport(format) {
    if (busy || !result?.items?.length) return;
    busy = true;
    updateButtons();
    try {
      const exported = await command('discovery-export', { format, result });
      if (exported?.path) {message.textContent=L('选品报表已导出。','Discovery report exported.');ExportBar.show('discovery-export-result',exported);}
    } finally { busy = false; updateButtons(); }
  }

  $('discovery-toggle').onclick = () => {
    if (typeof window.switchStudio === 'function') window.switchStudio('discovery');
  };
  $('discovery-search').onclick = () => search(false);
  $('discovery-current').onclick = () => search(true);
  if ($('discovery-open-modal')) $('discovery-open-modal').onclick = () => openGalleryModal();
  $('discovery-select').onclick = () => {
    selected.clear();
    const isDist = state?.sop?.mode === 'distribution';
    for (const row of result?.items ?? []) {
      if (window.discoveryCanCollect(row) && (isDist ? row.distribution_safe : row.decision === 'eligible')) selected.add(row.asin);
    }
    render();
  };
  if ($('discovery-export-csv')) $('discovery-export-csv').onclick = () => exportReport('csv');
  if ($('discovery-export-json')) $('discovery-export-json').onclick = () => exportReport('json');
  $('discovery-confirm').onclick = async () => {
    if ($('discovery-confirm').disabled) return;
    busy = true; updateButtons();
    try {
      const chosen = result.items.filter(row => selected.has(row.asin)&&window.discoveryCanCollect(row));
      const collectionMode = state?.sop?.distribution?.collection_mode || 'all_variants';
      const job = await command('sellerstar-batch-start', {
        tenant_id: result.account.tenant_id,
        links: chosen.map(row => row.url),
        collection_mode: collectionMode,
      });
      if (job) { selected.clear(); render(); $('batch-toggle').click(); }
    } finally { busy = false; updateButtons(); }
  };
  function marketControls(){
    const select=$('discovery-marketplace'),old=select.value||'amazon_us';
    if(state?.discovery_providers?.length){select.replaceChildren(...state.discovery_providers.map(p=>{const o=document.createElement('option');o.value=p.id;o.textContent=L(p.label,p.label_en)+' · '+p.currency;return o;}));select.value=state.discovery_providers.some(p=>p.id===old)?old:'amazon_us';}
    $('discovery-marketplace-label').textContent=L('目标站点 / 平台','Target marketplace / platform');
    const provider=state?.discovery_providers?.find(p=>p.id===select.value),symbol=provider?.currency_symbol||'$';
    const names=[['最低售价','Min price'],['最高售价','Max price'],['月需求下限','Min monthly demand'],['评价数上限','Max reviews'],['最低评分','Min rating'],['最高竞争度','Max competition'],['上架天数上限','Max listing age'],['单件成本','Unit cost'],['最低单件利','Min unit contribution'],['月利润目标','Monthly profit target'],['近月曝光下限','Min monthly exposure']];
    [...$('discovery-metrics').children].forEach((label,i)=>{label.firstChild.textContent=L(...names[i])+([0,1,7,8,9].includes(i)?' '+symbol:'');});
    $('discovery-currency-note').textContent=L(`金额筛选以 ${provider?.currency||'USD'} 计；其他币种保留原价并标记待核，不自动换汇。仅 Amazon US 可推送现有塞星采集。`,`Amount filters use ${provider?.currency||'USD'}. Other currencies stay native and need review; no automatic FX. Existing SellerStar collection supports Amazon US only.`);
  }
  $('discovery-marketplace').onchange=marketControls;
  return next => {const changed=state?.locale!==next.locale;state = next;marketControls();if(changed)render();updateButtons();};
}
