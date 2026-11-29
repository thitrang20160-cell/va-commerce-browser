function bindCadPreview($, command) {
  let active = null, locale = 'zh-CN', meshKey = '', viewer = null, serial = 0, busy = false, pending = null, view = 'blueprint';
  const en = () => locale === 'en';
  let message = ['', ''], lastError = null;
  const say = (zh, english = zh) => { lastError = null; message = [zh, english]; $('cad-view-message').textContent = message[en() ? 1 : 0]; };
  const showError = error => { lastError = error; $('cad-view-message').textContent = errorText(error); };
  const translations = {
    'cad-view-blueprint': ['蓝图', 'Blueprint'], 'cad-view-3d': ['3D 预览', '3D preview'],
    'cad-expand':['⛶ 放大预览','⛶ Expand'],'bt-cad-copy-dir':['复制工程包路径','Copy draft path'],
    'cad-front': ['前视', 'Front'], 'cad-top': ['顶视', 'Top'], 'cad-iso': ['等轴', 'Iso'],
    'cad-export-png': ['导出 PNG', 'Export PNG'], 'cad-recheck': ['🛡 改款图复查外观专利', '🛡 Recheck design patents'],
    'cad-review-confirm': ['确认上传并复查', 'Confirm upload & check'], 'cad-review-cancel': ['取消', 'Cancel'],
    'cad-category-label': ['专利检索类目', 'Patent search category'], 'cad-budget-label': ['本次预算上限（S算力）', 'Maximum budget (Scoin)'],
    'cad-view-help': ['拖动旋转 · 滚轮缩放 · 方向键旋转 · 0 复位', 'Drag to rotate · wheel to zoom · arrows to rotate · 0 to reset'],
    'bt-cad-open-dir': ['📂 打开工程包', '📂 Open draft folder'], 'bt-cad-apply-wt': ['⚖ 回填克重', '⚖ Apply weight'],
    'bt-cad-copy-rfq': ['📋 复制工厂 RFQ', '📋 Copy RFQ'], 'bt-cad-kernel-badge': ['✓ OCCT 实体内核', '✓ OCCT solid kernel'],
  };
  function errorText(error) {
    const codes = {
      CAD_SAFESELL_MCP_REQUIRED: ['请先在产品 Hub 连接你自己的 SafeSellAI MCP 账户。', 'Connect your SafeSellAI MCP account in Product Hub first.'],
      CAD_DESIGN_UPLOAD_UNAVAILABLE: ['当前授权未开放外观专利上传，请核对权限。', 'Design-patent upload is unavailable for this account.'],
      CAD_PRICE_UNAVAILABLE: ['未获取到费用，已暂停复查。', 'Price unavailable. Recheck paused.'],
      CAD_BUDGET_BALANCE: ['账户余额不足，已暂停复查。', 'Insufficient balance. Recheck paused.'],
      CAD_BUDGET_EXCEEDED: ['当前单价超过预算，已暂停；请重新核对费用。', 'Price exceeds budget. Recheck paused; review the quote again.'],
      CAD_OUTCOME_UNKNOWN: ['上次结果未知，已停止重发。请先核对 SafeSellAI 查询记录与扣费。', 'Previous outcome unknown. No resend. Check SafeSellAI history and billing first.'],
      CAD_PAUSED: ['浏览器已暂停，请恢复后再确认复查。', 'Browser paused. Resume before confirming the recheck.'],
      CAD_STALE_MODEL: ['模型已改变，请为最新模型重新导出并确认。', 'Model changed. Export and approve the latest model.'],
      CAD_PATH_REJECTED: ['草稿路径不在本浏览器的模型目录中，请重新生成草稿。', 'Draft is outside the model folder. Generate a local draft first.'],
    };
    const message = error?.message || String(error);
    const code = Object.keys(codes).find(k => message.includes(k));
    return code ? codes[code][en() ? 1 : 0] : (en() ? 'Operation stopped: ' : '操作已停止：') + message;
  }
  function refresh() {
    for (const [id, pair] of Object.entries(translations)) if ($(id)) $(id).textContent = pair[en() ? 1 : 0];
    const labels = en() ? ['Kitchen', 'Home / furniture', 'Electronics', 'Tools / hardware', 'Pet'] : ['厨房用品', '家居 / 家具', '电子产品', '工具 / 五金', '宠物用品'];
    [...$('cad-review-category').options].forEach((o, i) => { o.textContent = labels[i]; });
    $('cad-stl-canvas').setAttribute('aria-label', en() ? 'Interactive STL model. Arrow keys rotate, plus/minus zoom, zero resets.' : '交互式 STL 模型：方向键旋转，加减号缩放，0 复位。');
    $('cad-view-message').textContent = lastError ? errorText(lastError) : message[en() ? 1 : 0];
    $('cad-view-blueprint').setAttribute('aria-pressed', String(view === 'blueprint'));
    $('cad-view-3d').setAttribute('aria-pressed', String(view === '3d'));
    $('bt-cad-svg').hidden = view !== 'blueprint'; $('cad-3d-wrap').hidden = view !== '3d';
    for (const id of ['cad-export-png', 'cad-recheck', 'cad-review-confirm']) $(id).disabled = busy || !active?.model_draft;
    $('cad-review-category').disabled = busy;
    $('cad-review-consent').hidden = !pending;
    if (pending) $('cad-review-disclosure').textContent = en()
      ? `Upload this model's render to your SafeSellAI account for design-patent search only. Estimated maximum: ${pending.cost} Scoin. If price increases or the result is unknown, stop without resending.`
      : `将此模型渲染图上传到你的 SafeSellAI 账户，仅复查外观专利。预计最高 ${pending.cost} S算力；涨价或结果未知时暂停，不重复发送。`;
    const draft = active?.model_draft, report = draft?.design_recheck;
    const r = report && report.stl_sha256 === draft.render?.stl_sha256 && report.image_sha256 === draft.render?.image_sha256 ? report : null;
    const result = $('cad-review-result'); result.replaceChildren(); result.hidden = !r;
    if (r) {
      result.className = 'cad-review-result ' + (r.scanned !== true ? 'is-unscanned' : r.status === 'clear' ? 'is-clear' : 'is-review');
      const title = document.createElement('strong');
      title.textContent = r.scanned !== true ? (en() ? 'Not scanned — no clearance' : '未查成，不能作为通过依据') : r.status === 'clear' ? (en() ? 'Rechecked · no candidates returned' : '已复查 · 本次未检出候选') : (en() ? 'Patent candidates — manual review required' : '检出相似专利，需人工复核');
      result.append(title);
      for (const p of r.refs || []) {
        const row = document.createElement('p'); row.textContent = `${p.label || '—'} · ${p.similarity_pct == null ? '—' : p.similarity_pct + '%'} · ${p.title || ''}`; result.append(row);
      }
      const caveat = document.createElement('small'); caveat.textContent = en() ? 'Image-search evidence only; not legal clearance. Included in RFQ and brief.' : '仅为图像检索线索，不等于法律结论；已写入工艺单与立项包。'; result.append(caveat);
    }
  }
  async function loadMesh() {
    if (!active?.model_draft || viewer?.mesh) return;
    const ticket = serial, asin = active.asin;
    try {
      const data = await command('cad-read-stl', { asin }); if (ticket !== serial) return;
      viewer ||= new VaStl.Viewer($('cad-stl-canvas')); viewer.load(data.base64);
      say(`${data.triangles} 个三角面 · 离线预览`, `${data.triangles} triangles · offline`);
    } catch (error) { if (ticket === serial) showError(error); }
  }
  async function action(fn) {
    if (busy || !active?.model_draft) return;
    busy = true; const ticket = serial; refresh();
    try { await fn(active.asin, ticket); }
    catch (error) { if (ticket === serial) showError(error); }
    finally { if (ticket === serial) { busy = false; refresh(); } }
  }
  $('cad-view-blueprint').onclick = () => { view = 'blueprint'; refresh(); };
  const expand=()=>active?.model_draft&&command('preview-open',{type:view==='3d'?'cad_3d':'cad_blueprint',asin:active.asin});
  $('cad-expand').onclick=expand;$('cad-stl-canvas').ondblclick=expand;$('bt-cad-svg').ondblclick=expand;
  $('cad-view-3d').onclick = () => { view = '3d'; refresh(); void loadMesh(); viewer?.schedule(); };
  for (const preset of ['front', 'top', 'iso']) $('cad-' + preset).onclick = () => viewer?.reset(preset);
  $('cad-export-png').onclick = () => action(async (asin, ticket) => {
    say('正在离线渲染…', 'Rendering offline…');
    const result=await command('cad-render-views', { asin });
    if (ticket === serial) {say('渲染图已保存。', 'Render saved.');if(result?.path)ExportBar.show('cad-export-result',result);}
  });
  $('cad-recheck').onclick = () => action(async (asin, ticket) => {
    pending = null; say('正在准备渲染图并核对费用…', 'Preparing render and checking price…');
    await command('cad-render-views', { asin }); if (ticket !== serial) return;
    const category = $('cad-review-category').value;
    const quote = await command('sop-cad-ip-recheck', { asin, category }); if (ticket !== serial || category !== $('cad-review-category').value) return;
    if (quote.cached) {
      await command('sop-cad-ip-recheck', { ...quote, approved: true, budget: 0 });
      say('已复用同图回执，未重新扫描或扣费。', 'Existing receipt reused. No new scan or charge.');
    } else { pending = quote; $('cad-review-budget').value = quote.cost; say(''); }
  });
  $('cad-review-category').onchange = () => { pending = null; refresh(); };
  $('cad-review-cancel').onclick = () => { pending = null; refresh(); };
  $('cad-review-confirm').onclick = () => action(async (_asin, ticket) => {
    if (!pending) return;
    const approval = { ...pending, approved: true, budget: Number($('cad-review-budget').value) }; pending = null;
    say('SafeSellAI 正在复查此渲染图…', 'SafeSellAI is checking this render…'); refresh();
    await command('sop-cad-ip-recheck', approval);
    if (ticket === serial) say('结果已保存到此模型、工艺单与立项包。', 'Result saved to this model, RFQ and brief.');
  });
  return (item, language) => {
    active = item; locale = language;
    const key = [item?.asin, item?.model_draft?.files?.stl, item?.model_draft?.created_at, item?.model_draft?.kernel].join('|');
    if (key !== meshKey) {
      meshKey = key; serial++; busy = false; pending = null; viewer?.destroy(); viewer = null; say('');$('cad-export-result').replaceChildren();
      $('cad-review-category').value = item?.model_draft?.spec?.template === 'silicone_mat' ? 'kitchen utensil' : 'home furniture';
    }
    refresh(); if (view === '3d' && active?.model_draft) void loadMesh();
  };
}
