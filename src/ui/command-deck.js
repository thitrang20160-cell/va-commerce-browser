(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const words = {
    en: {
      deck: 'Command Deck', tagline: 'A clear view of every identity. Every change reviewed.', identities: 'Identities', identity: 'Identity', all: 'All',
      sync: '↻ Sync', connectors: 'Connectors', demo: 'Load multi-store demo', close: 'Close', search: 'Search records…', inbox: 'Triage inbox',
      orders: 'Orders', inventory: 'Products & stock', messages: 'Messages', metrics: 'Performance', todo: 'All tasks', P0: 'P0 Urgent', P1: 'P1 To do', P2: 'P2 AI suggestions',
      drafts: 'Review drafts', history: 'Executed / rollback', localReview: 'Changes require local human review.', record: 'Record / identity', value: 'Key value', sla: 'Due',
      native: 'Native currency', identityCount: '{n} identities', oneIdentity: '1 identity', urgent: 'P0 Urgent', pending: 'Review drafts', needsAttention: 'Needs your attention', awaitingReview: 'Awaiting human review',
      records: '{n} records', stageSubtitle: 'Triage by urgency, then work in the correct identity.', open: '↗ Open', web: 'Web', done: 'Done', detail: 'Record details',
      source: 'Source', priority: 'Priority', deadline: 'Deadline', version: 'Version', tags: 'Triage labels', ai: '✧ AI suggestion', original: 'Original values', price: 'Price', quantity: 'Quantity', tracking_number: 'Tracking number', reply_text: 'Reply text',
      noSuggestion: 'Review the original details before making changes.', addBatch: 'Add to batch draft', openIdentity: '↗ Open in {name}',
      selection: '{n} selected ({p} identities)', clear: 'Clear selection', update_inventory: 'Change stock', update_price: 'Change price', ship_order: 'Confirm shipment', reply_message: 'Reply to buyer',
      draftNotice: 'This creates a dry-run diff. Nothing is sent until you review and confirm it.', reason: 'Reason', createDraft: 'Create review draft', cancel: 'Cancel',
      mode: 'Adjustment method', setPrice: 'Set price', percentage: 'Percentage change (%)', setStock: 'Set quantity', deltaStock: 'Add / subtract', amount: 'New value',
      carrier: 'Carrier', tracking: 'Tracking number', reply: 'Reply text', actionScope: '{n} records across {p} identities. Values stay in their original currencies.',
      emptyTitle: 'Your next action, in one place', emptyText: 'Sync a connector or load the multi-store demo to explore this workspace.', noRows: 'No matching records.',
      noPlans: 'No drafts in this view.', planSubtitle: 'Review each identity and native currency before confirming.', normal: 'Normal', retry: 'Retry', rollback: 'Rollback',
      agent: 'Agent', 'remote-agent': 'Remote agent', 'local-ui': 'Local UI', staged: 'Awaiting review', executing: 'Executing', completed: 'Completed', partial_failed: 'Partially failed', failed: 'Failed', cancelled: 'Cancelled',
      multiCurrency: 'Multiple currencies: review each bucket separately. Amounts are never combined.', multiProfile: 'More than five identities are affected. Review the full scope.',
      selectedFlagged: '{s} selected · {f} flagged', beforeAfter: 'Before → after (delta)', HIGH_DECREASE_PCT: 'Price decrease exceeds 20%', ZERO_QUANTITY: 'Quantity will become zero',
      BROWSER_ONLY_DEEP_LINK: 'Browser review required · API execution locked', overrideTitle: 'Review flagged change', overrideReason: 'Required override reason', confirmOverride: 'Include with reason',
      selectedReason: 'Override: {reason}', gate: 'Review checksum', confirmCount: 'Confirm affected identity count (enter {n})', approve: 'Confirm execution ({p} identities · {n} items)', cancelDraft: 'Cancel draft',
      receipts: 'Execution receipts', succeeded: 'Succeeded', skipped: 'Skipped', retryFailed: 'Retry failed items only', rollbackDraft: 'Create rollback draft', recovery: 'Unknown outcome. Reconcile before retrying.',
      planDetails: 'Review scope', planItems: 'Items', author: 'Proposed by', kind: 'Draft kind', status: 'Status', noSelection: 'Select a record to inspect details.',
      vaultNotice: 'Credentials are encrypted with the system key store. Saved values are never returned.', connector: 'Connector', credentialInput: 'Credentials (JSON or key=value; masked)',
      credentialExample: '{"api_key":"…"}', saveKey: 'Save encrypted credentials', clearKey: 'Clear credentials', hasKey: 'Credentials saved', noKey: 'No credentials saved', noAuth: 'No credentials required',
      fillTemplate: 'Fill empty JSON template', testAuth: 'Test auth', required: 'Required', masked: 'Masked', actionPayload: 'Additional action fields (JSON, optional)', configured: 'Configured', unconfigured: 'Unconfigured', ok: 'Ready', expired: 'Authorization expired. Update credentials', error: 'Error', working: 'Working…', ready: 'Up to date', saved: 'Credentials saved securely', cleared: 'Credentials cleared',
      late: '{n}h overdue', dueHours: '{n}h left', noDue: '—', units: '{n} units', reviewOnly: 'Dry-run only · local approval required', syncErrors: '{n} identities could not sync. Other identities updated.',
      validation: 'Check the values and try again.', credentialInvalid: 'Enter a JSON object or key=value pairs.', incompatible: 'Select records of the same supported type.',
      BATCH_PROFILE_COUNT_MISMATCH: 'The identity count does not match the selected scope.', BATCH_STALE_GATE: 'The draft changed. Review the latest diff and confirm again.',
      BATCH_OVERRIDE_REASON_REQUIRED: 'Enter a reason to include this flagged change.', BATCH_NOTHING_SELECTED: 'Select at least one change.', BATCH_STATE_INVALID: 'This draft is no longer awaiting review.',
      sla_urgent: 'Dispatch urgent', sla_soon: 'Dispatch soon', low_stock_critical: 'Critical stock', low_stock: 'Low stock', reply_urgent: 'Reply urgent', reply_due: 'Reply due', health_alert: 'Health alert',
    },
    zh: {
      deck: '统筹台', tagline: '每个身份，一目了然；每次变更，先审后行。', identities: '身份范围', identity: '身份', all: '全部',
      sync: '↻ 同步', connectors: '连接器密钥', demo: '载入多店仿真', close: '关闭', search: '搜索单号、SKU、标题…', inbox: '智能分拣收件箱',
      orders: '订单', inventory: '商品库存', messages: '消息', metrics: '绩效', todo: '全部待办', P0: 'P0 紧急', P1: 'P1 待处理', P2: 'P2 AI 建议',
      drafts: '待审草案', history: '已执行 / 回滚', localReview: '所有写入均需本地人工确认。', record: '记录 / 身份', value: '关键指标', sla: '截止时间',
      native: '原生币种', identityCount: '{n} 个身份', oneIdentity: '1 个身份', urgent: 'P0 紧急', pending: '待审草案', needsAttention: '优先处理', awaitingReview: '等待人工复核',
      records: '{n} 条记录', stageSubtitle: '按优先级分拣，在正确的身份内处理。', open: '↗ 开窗', web: '网页', done: '已完成', detail: '记录详情',
      source: '来源', priority: '优先级', deadline: 'SLA / 截止', version: '版本', tags: '分拣标签', ai: '✧ AI 建议', original: '原值信息', price: '售价', quantity: '库存', tracking_number: '物流单号', reply_text: '回复内容',
      noSuggestion: '先核对原始信息，再决定是否变更。', addBatch: '加入批量草案', openIdentity: '↗ 在 {name} 窗口打开',
      selection: '已选 {n} 项（{p} 个身份）', clear: '清空选择', update_inventory: '改库存', update_price: '改售价', ship_order: '回传单号', reply_message: '回复消息',
      draftNotice: '先生成 Dry-Run Diff 草案，审查并确认后才会执行。', reason: '变更理由', createDraft: '生成待审草案', cancel: '取消',
      mode: '调整方式', setPrice: '统一设价', percentage: '百分比调价（%）', setStock: '统一设值', deltaStock: '增加 / 减少', amount: '新值',
      carrier: '承运商', tracking: '物流单号', reply: '回复内容', actionScope: '{n} 条记录，涉及 {p} 个身份；所有金额保持原币种。',
      emptyTitle: '把下一步，放在同一屏', emptyText: '同步连接器，或载入三店仿真，开始分拣与审批。', noRows: '没有符合筛选条件的记录。',
      noPlans: '此视图暂无草案。', planSubtitle: '逐身份核对变更，逐币种确认差额。', normal: '普通', retry: '重试', rollback: '回滚',
      agent: 'Agent', 'remote-agent': '远端 Agent', 'local-ui': '本地界面', staged: '待审', executing: '执行中', completed: '已完成', partial_failed: '部分失败', failed: '失败', cancelled: '已取消',
      multiCurrency: '涉及多个币种：请分别审查，严禁跨币种混算。', multiProfile: '涉及超过 5 个身份：请逐一确认影响范围。',
      selectedFlagged: '已选 {s} 项 · 异常 {f} 项', beforeAfter: '原合计 → 新合计（差额）', HIGH_DECREASE_PCT: '降价超过 20%', ZERO_QUANTITY: '库存将清零',
      BROWSER_ONLY_DEEP_LINK: '仅网页处理 · 已锁定 API 执行', overrideTitle: '复核异常变更', overrideReason: '覆写理由（必填）', confirmOverride: '填写理由并纳入草案',
      selectedReason: '覆写理由：{reason}', gate: '审批校验', confirmCount: '确认受影响身份数（需填 {n}）', approve: '确认执行（{p} 个身份 · {n} 条）', cancelDraft: '取消草案',
      receipts: '执行回执', succeeded: '成功', skipped: '已跳过', retryFailed: '仅重试失败项', rollbackDraft: '生成回滚草案', recovery: '执行结果不明，请先核查再重试。',
      planDetails: '审批范围', planItems: '变更条数', author: '草案来源', kind: '草案类型', status: '状态', noSelection: '选择一条记录查看详情。',
      vaultNotice: '凭据使用系统密钥库加密保存，保存后不回读明文。', connector: '连接器', credentialInput: '凭据（JSON 或 key=value，输入已遮罩）',
      credentialExample: '{"api_key":"…"}', saveKey: '保存加密凭据', clearKey: '清除凭据', hasKey: '已保存凭据', noKey: '未保存凭据', noAuth: '无需凭据',
      fillTemplate: '填充空模板 JSON', testAuth: '测试授权', required: '必填', masked: '遮罩', actionPayload: '补充动作字段（JSON，可选）',
      configured: '已配置', unconfigured: '未配置', ok: '已就绪', expired: '授权已过期，请更新凭据', error: '错误', working: '处理中…', ready: '已更新', saved: '已加密保存凭据', cleared: '已清除凭据',
      late: '已超时 {n}h', dueHours: '剩余 {n}h', noDue: '—', units: '{n} 件', reviewOnly: '仅预演 · 需本地人工确认', syncErrors: '{n} 个身份同步失败，其他身份已更新。',
      validation: '请检查输入值后重试。', credentialInvalid: '请输入 JSON 对象或 key=value 键值对。', incompatible: '请选择同一受支持类型的记录。',
      BATCH_PROFILE_COUNT_MISMATCH: '身份数与所选范围不一致。', BATCH_STALE_GATE: '草案已变化，请核对最新 Diff 后重新确认。',
      BATCH_OVERRIDE_REASON_REQUIRED: '纳入异常项前请填写理由。', BATCH_NOTHING_SELECTED: '请至少勾选一项变更。', BATCH_STATE_INVALID: '此草案当前不处于待审状态。',
      sla_urgent: '发货紧急', sla_soon: '即将截止', low_stock_critical: '库存告急', low_stock: '低库存', reply_urgent: '回复紧急', reply_due: '待回复', health_alert: '绩效警报',
    },
  };
  const state = { locale: 'zh-CN', theme: 'light', profiles: [], connectors: [], bindings: [], plans: [], rows: [], summary: {}, profileIds: new Set(), type: '', mode: 'all',
    selection: new Set(), detailId: null, planId: null, busy: false, generation: 0 };
  let actionType = null, overrideItem = null, searchTimer;
  const en = () => state.locale.startsWith('en');
  const t = (key, values = {}) => String(words[en() ? 'en' : 'zh'][key] ?? key).replace(/\{(\w+)\}/g, (_, k) => String(values[k] ?? ''));
  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };
  const add = (parent, ...nodes) => { parent.append(...nodes); return parent; };
  const button = (text, cls, click) => { const b = el('button', cls, text); b.type = 'button'; b.addEventListener('click', click); return b; };
  const color = (node, value) => node.style.setProperty('--row-color', /^#[0-9a-f]{6}$/i.test(value) ? value : '#758099');
  const profile = id => state.profiles.find(p => p.id === id) || { id, name: id, color: '#758099' };
  const profileName = id => en() ? ({ demo_us: 'US store A', demo_de: 'DE store B', demo_jp: 'JP store C' }[id] ?? profile(id).name) : profile(id).name;
  const title = row => en() ? row.data?.title_en || row.title : row.title;
  const money = (value, currency) => { try { return new Intl.NumberFormat(en() ? 'en-US' : 'zh-CN', { style: 'currency', currency, currencyDisplay: 'narrowSymbol' }).format(value); } catch { return `${currency} ${value}`; } };
  const currentPlan = () => state.plans.find(p => p.id === state.planId);
  const planMode = () => ['drafts', 'history'].includes(state.mode);
  const setStatus = (text, error = false) => { $('status').textContent = text; $('status').classList.toggle('error', error); };
  async function command(name, args = {}) { const result = await browserUI.command(name, args); if (result?.__deck_error) throw Object.assign(Error(result.code), { code: result.code }); return result; }
  async function run(fn, success = null) {
    if (state.busy) return null;
    state.busy = true; document.body.dataset.busy = 'true'; setStatus(t('working'));
    try { const result = await fn(); setStatus(success ? t(success) : t('ready')); return result; }
    catch (e) { const code = e.code || 'DECK_COMMAND_FAILED'; setStatus(words[en() ? 'en' : 'zh'][code] ? `${t(code)} (${code})` : code, true); return null; }
    finally { state.busy = false; document.body.dataset.busy = 'false'; }
  }
  function translate() {
    document.documentElement.lang = state.locale; document.documentElement.dataset.theme = state.theme;
    for (const n of document.querySelectorAll('[data-text]')) n.textContent = t(n.dataset.text);
    for (const n of document.querySelectorAll('[data-placeholder]')) n.placeholder = t(n.dataset.placeholder);
    $('search').setAttribute('aria-label', t('search'));
  }
  async function refresh() {
    const generation = ++state.generation;
    const data = await command('deck-bootstrap'); if (generation !== state.generation) return;
    Object.assign(state, { locale: data.locale || 'zh-CN', theme: data.theme || 'light', profiles: data.profiles, connectors: data.connectors, bindings: data.bindings, plans: data.plans });
    if (!state.planId && data.selected_plan_id) { state.planId = data.selected_plan_id; state.mode = 'drafts'; }
    const filters = { limit: 500 };
    if (state.profileIds.size) filters.profileIds = [...state.profileIds];
    if (state.type) filters.types = [state.type];
    if ($('search').value.trim()) filters.search = $('search').value.trim();
    const [query, summary] = await Promise.all([command('deck-query', filters), command('deck-summary', Object.fromEntries(Object.entries(filters).filter(([k]) => ['profileIds', 'types'].includes(k))))]);
    if (generation !== state.generation) return;
    state.rows = query.items; state.total = query.total; state.summary = summary;
    state.selection = new Set([...state.selection].filter(id => state.rows.some(r => r.id === id)));
    render();
  }
  function badge(text, cls = 'tag') { return el('span', cls, text); }
  function identityBadge(id) { const n = el('span', 'identity-badge'); color(n, profile(id).color); return add(n, el('span', 'color-dot'), document.createTextNode(profileName(id))); }
  function profilePills() {
    const root = $('profiles'); root.replaceChildren();
    const all = button(`${t('all')} (${state.profiles.length})`, 'profile-pill' + (!state.profileIds.size ? ' active' : ''), () => { state.profileIds.clear(); void run(refresh); });
    all.dataset.profile = 'all'; all.setAttribute('aria-pressed', String(!state.profileIds.size)); root.append(all);
    for (const p of state.profiles) {
      const b = button('', 'profile-pill' + (state.profileIds.has(p.id) ? ' active' : ''), () => { state.profileIds.has(p.id) ? state.profileIds.delete(p.id) : state.profileIds.add(p.id); void run(refresh); });
      b.dataset.profile = p.id; b.setAttribute('aria-pressed', String(state.profileIds.has(p.id))); color(b, p.color); add(b, el('span', 'color-dot'), document.createTextNode(profileName(p.id))); root.append(b);
    }
  }
  const knownTypes = { 'commerce.order.v1': 'orders', 'commerce.inventory_item.v1': 'inventory', 'commerce.customer_message.v1': 'messages', 'commerce.store_metric.v1': 'metrics' };
  function types() {
    const root = $('types'); root.replaceChildren();
    const defs = [['', 'all'], ...Object.entries(knownTypes), ...Object.keys(state.summary.by_type || {}).filter(k => !Object.hasOwn(knownTypes, k)).map(k => [k, k])];
    for (const [type, label] of defs) { const b = button(t(label), type === state.type ? 'active' : '', () => { state.type = type; void run(refresh); }); b.dataset.type = type; b.setAttribute('aria-pressed', String(type === state.type)); root.append(b); }
  }
  function kpis() {
    const root = $('kpis'); root.replaceChildren();
    for (const [iso, bucket] of Object.entries(state.summary.by_currency || {})) {
      const card = el('div', 'kpi'); card.dataset.currency = iso;
      add(card, el('span', 'kpi-label', `${t('native')} · ${iso}`), el('strong', '', `${iso} ${money(bucket.total_amount, iso)}`), el('small', '', t(bucket.profile_count === 1 ? 'oneIdentity' : 'identityCount', { n: bucket.profile_count }))); root.append(card);
    }
    for (const [label, value, cls, sub, target] of [['urgent', state.summary.by_priority?.P0 || 0, 'urgent', 'needsAttention', 'P0'], ['pending', state.plans.filter(p => p.status === 'staged').length, 'review', 'awaitingReview', 'drafts']]) {
      const card = button('', `kpi ${cls}`, () => navigate(target)); card.dataset.kpi = target;
      add(card, el('span', 'kpi-label', t(label)), el('strong', '', String(value).padStart(2, '0')), el('small', '', t(sub))); root.append(card);
    }
  }
  function navigate(mode) { state.mode = mode; render(); }
  function nav() {
    const root = $('nav'); root.replaceChildren();
    for (const [key, label, count] of [['all', 'todo', state.summary.count || 0], ...['P0', 'P1', 'P2'].map(k => [k, k, state.summary.by_priority?.[k] || 0]), ['drafts', 'drafts', state.plans.filter(p => p.status === 'staged').length], ['history', 'history', state.plans.filter(p => p.status !== 'staged').length]]) {
      if (key === 'drafts') root.append(el('div', 'nav-divider'));
      const b = button('', 'nav-item' + (state.mode === key ? ' active' : ''), () => navigate(key)); b.dataset.mode = key;
      const labelNode = el('span'); if (key.startsWith('P')) labelNode.append(el('i', `priority-dot ${key}`)); labelNode.append(document.createTextNode(t(label)));
      add(b, labelNode, el('span', 'nav-count', String(count))); root.append(b);
    }
  }
  function due(row) {
    if (row.status === 'done') return t('done');
    if (row.due_at) { const h = Math.round((Date.parse(row.due_at) - Date.now()) / 3600000); return t(h < 0 ? 'late' : 'dueHours', { n: Math.abs(h) }); }
    if (row.data?.wait_hours != null) return `${row.data.wait_hours}h`;
    return t('noDue');
  }
  const metric = r => r.amount != null && r.currency ? money(r.amount, r.currency) : r.quantity != null ? t('units', { n: r.quantity }) : '—';
  function empty(root, text) { root.append(el('div', 'empty', t(text))); }
  async function deepLink(row) { if (!row.deep_link_url) return; await run(() => command('deck-deep-link', { profile_id: row.profile_id, url: row.deep_link_url })); }
  function rows() {
    const root = $('rows'); root.replaceChildren();
    const visible = state.rows.filter(r => !state.mode.startsWith('P') || r.priority === state.mode);
    $('record-count').textContent = t('records', { n: visible.length });
    if (!visible.length) {
      if (!state.summary.count) { const n = el('div', 'empty'); add(n, el('strong', '', t('emptyTitle')), el('p', '', t('emptyText'))); root.append(n); }
      else empty(root, 'noRows');
    }
    for (const row of visible) {
      const item = el('article', 'record-row' + (state.detailId === row.id ? ' selected' : '')); item.dataset.recordId = row.id; item.dataset.externalId = row.external_id; item.dataset.profileId = row.profile_id; item.setAttribute('role', 'listitem'); color(item, profile(row.profile_id).color);
      const check = el('input'); check.type = 'checkbox'; check.checked = state.selection.has(row.id); check.setAttribute('aria-label', title(row));
      check.addEventListener('click', e => e.stopPropagation()); check.addEventListener('change', () => { check.checked ? state.selection.add(row.id) : state.selection.delete(row.id); renderBatch(); });
      const titleCell = el('div', 'row-title-cell'), meta = el('div', 'row-meta'); add(meta, identityBadge(row.profile_id), badge(row.transport === 'api' ? 'API' : t('web'), 'source-badge'));
      add(titleCell, meta, el('div', 'record-title', title(row)), el('div', 'external-id', row.external_id));
      const value = el('div', 'row-metric'); add(value, el('strong', '', metric(row)), badge(row.priority === 'done' ? t('done') : row.priority, `priority-badge ${row.priority}`));
      const open = button(t('open'), 'open-link', e => { e.stopPropagation(); void deepLink(row); }); open.disabled = !row.deep_link_url;
      add(item, check, titleCell, value, el('span', 'sla' + (row.due_at && Date.parse(row.due_at) < Date.now() && row.status !== 'done' ? ' late' : ''), due(row)), open);
      item.tabIndex = 0; item.addEventListener('click', () => { state.detailId = row.id; rows(); detail(); });
      item.addEventListener('keydown', e => { if (e.target === item && ['Enter', ' '].includes(e.key)) { e.preventDefault(); state.detailId = row.id; rows(); detail(); } }); root.append(item);
    }
  }
  function detail() {
    const root = $('detail'); root.replaceChildren();
    if (planMode()) {
      const p = currentPlan(); root.append(el('p', 'detail-label', t('planDetails'))); if (!p) return;
      add(root, el('h2', '', p.title), badge(t('reviewOnly')));
      const dl = el('dl', 'detail-section'); for (const [k, v] of [['status', t(p.status)], ['kind', t(p.kind)], ['author', t(p.created_by)], ['planItems', String(p.items.length)]]) add(dl, el('dt', '', t(k)), el('dd', '', v)); root.append(dl);
      root.append(el('p', 'notice', p.reason || t('draftNotice'))); return;
    }
    const row = state.rows.find(r => r.id === state.detailId) || state.rows[0]; if (!row) { empty(root, 'noSelection'); return; }
    const stripe = el('div', 'identity-line'); color(stripe, profile(row.profile_id).color); add(stripe, el('p', 'detail-label', t('detail')), identityBadge(row.profile_id)); root.append(stripe);
    add(root, el('h2', '', title(row)), el('p', 'external-id', row.external_id));
    const dl = el('dl', 'detail-section'); for (const [k, v] of [['source', row.transport === 'api' ? 'API' : t('web')], ['priority', row.priority === 'done' ? t('done') : row.priority], ['deadline', due(row)], ['version', String(row.version ?? '—')]]) add(dl, el('dt', '', t(k)), el('dd', '', v)); root.append(dl);
    const tags = el('div', 'detail-section'); tags.append(el('p', 'detail-label', t('tags'))); const taglist = el('div', 'tags'); for (const tag of row.triage_tags) taglist.append(badge(t(tag))); tags.append(taglist); root.append(tags);
    const ai = el('div', 'ai-note'); add(ai, el('div', 'ai-label', t('ai')), el('p', '', (en() ? row.data?.ai_suggestion_en : row.data?.ai_suggestion) || t('noSuggestion'))); root.append(ai);
    const original = el('div', 'detail-section'); add(original, el('p', 'detail-label', t('original')), el('p', '', `${metric(row)}${row.quantity != null ? ' · ' + t('units', { n: row.quantity }) : ''}`)); root.append(original);
    const actions = el('div', 'detail-actions'); const select = button(t('addBatch'), '', () => { state.selection.add(row.id); rows(); renderBatch(); }); select.disabled = row.status === 'done';
    const open = button(t('openIdentity', { name: profileName(row.profile_id) }), 'open-link', () => void deepLink(row)); open.disabled = !row.deep_link_url; add(actions, select, open); root.append(actions);
  }
  const actionTypes = { update_inventory: ['commerce.inventory_item.v1', 'quantity'], update_price: ['commerce.inventory_item.v1', 'price'], ship_order: ['commerce.order.v1', 'tracking_number'], reply_message: ['commerce.customer_message.v1', 'reply_text'] };
  const selectedRows = () => state.rows.filter(r => state.selection.has(r.id));
  function renderBatch() {
    const selected = selectedRows(); $('batch-bar').hidden = !selected.length || planMode();
    $('selection-count').textContent = t('selection', { n: selected.length, p: new Set(selected.map(r => r.profile_id)).size });
    $('batch-actions').replaceChildren();
    for (const [type, [recordType]] of Object.entries(actionTypes)) {
      const b = button(t(type), '', () => openAction(type)); b.dataset.action = type;
      b.disabled = !selected.length || selected.some(r => r.type !== recordType || r.transport !== 'api' || r.status === 'done'); b.title = b.disabled ? t('incompatible') : t(type); $('batch-actions').append(b);
    }
  }
  function labelField(label, input) { const l = el('label'); add(l, el('span', '', t(label)), input); return l; }
  function openAction(type) {
    actionType = type; const selected = selectedRows(); if (!selected.length) return;
    $('action-title').textContent = t(type); $('action-scope').textContent = t('actionScope', { n: selected.length, p: new Set(selected.map(r => r.profile_id)).size });
    $('action-fields').replaceChildren(); $('action-form').reset();
    if (['update_price', 'update_inventory'].includes(type)) {
      const mode = el('select'); mode.id = 'adjust-mode';
      for (const [value, key] of [['set', type === 'update_price' ? 'setPrice' : 'setStock'], ['relative', type === 'update_price' ? 'percentage' : 'deltaStock']]) { const opt = el('option', '', t(key)); opt.value = value; mode.append(opt); }
      const input = el('input'); input.id = 'adjust-value'; input.type = 'number'; input.step = type === 'update_inventory' ? '1' : '0.01'; input.required = true;
      add($('action-fields'), labelField('mode', mode), labelField('amount', input));
    } else {
      for (const key of type === 'ship_order' ? ['carrier', 'tracking'] : ['reply']) { const input = el('input'); input.id = 'action-' + key; input.required = true; input.maxLength = key === 'reply' ? 3000 : 200; $('action-fields').append(labelField(key, input)); }
    }
    const extra = el('textarea'); extra.id = 'action-payload'; extra.maxLength = 16000; extra.placeholder = '{}'; $('action-fields').append(labelField('actionPayload', extra));
    $('action-dialog').showModal();
  }
  function choosePlan(plan) { state.planId = plan.id; state.mode = plan.status === 'staged' ? 'drafts' : 'history'; state.selection.clear(); }
  async function stageAction(event) {
    event.preventDefault(); await run(async () => {
      const selected = selectedRows(), [, field] = actionTypes[actionType];
      const extra = $('action-payload').value.trim() ? parseCredentials($('action-payload').value) : {};
      const items = selected.map(r => {
        const before = field === 'price' ? r.amount : field === 'quantity' ? r.quantity : r.data[field] ?? '';
        let after;
        if (['price', 'quantity'].includes(field)) {
          const input = Number($('adjust-value').value);
          after = $('adjust-mode').value === 'set' ? input : field === 'price' ? Math.round(before * (1 + input / 100) * 100) / 100 : before + input;
          if (!Number.isFinite(after) || after < 0 || (field === 'quantity' && !Number.isInteger(after))) throw Error('Invalid value');
        } else after = $('action-' + (field === 'tracking_number' ? 'tracking' : 'reply')).value.trim();
        return { profile_id: r.profile_id, connector_id: r.connector_id, external_id: r.external_id, title: title(r), field,
          unit_kind: field === 'price' ? 'price' : field === 'quantity' ? 'quantity' : 'text', before_value: before, after_value: after,
          currency: r.currency, expected_version: r.version, deep_link_url: r.deep_link_url, payload: { ...(r.data.action_payload || {}), ...extra }, ...(field === 'tracking_number' ? { carrier: $('action-carrier').value.trim() } : {}) };
      });
      const plan = await command('deck-stage-batch', { title: t(actionType), actionType, items, reason: $('action-reason').value.trim() });
      choosePlan(plan); $('action-dialog').close(); await refresh();
    });
  }
  const itemValue = (item, value) => item.currency && ['price', 'amount'].includes(item.field) ? money(value, item.currency) : typeof value === 'object' ? JSON.stringify(value) : String(value ?? '—');
  function plans() {
    const plans = state.plans.filter(p => state.mode === 'drafts' ? ['staged', 'executing'].includes(p.status) : !['staged', 'executing'].includes(p.status));
    if (!plans.some(p => p.id === state.planId)) state.planId = plans[0]?.id || null;
    const list = $('plan-list'); list.replaceChildren(); $('record-count').textContent = String(plans.length);
    for (const p of plans) {
      const b = button('', 'plan-choice' + (p.id === state.planId ? ' active' : ''), () => { state.planId = p.id; render(); }); b.dataset.planId = p.id;
      add(b, el('strong', '', p.title), add(el('div', 'tags'), badge(t(p.kind)), badge(t(p.created_by)), badge(t(p.status)))); list.append(b);
    }
    const root = $('plan-detail'); root.replaceChildren(); const p = currentPlan();
    if (!p) { empty(root, 'noPlans'); return; }
    root.dataset.planId = p.id; root.dataset.status = p.status;
    add(root, el('h2', '', p.title), el('p', 'muted', t('planSubtitle')));
    for (const flag of p.flags) root.append(el('p', 'notice warning', t(flag.code === 'MULTI_CURRENCY_MIX' ? 'multiCurrency' : 'multiProfile')));
    const deltas = el('div', 'currency-deltas');
    for (const [iso, b] of Object.entries(p.currency_summary)) { const n = el('div', 'delta'); n.dataset.currency = iso; add(n, el('strong', '', `${iso} · ${t('beforeAfter')}`), document.createTextNode(`${money(b.before_total, iso)} → ${money(b.after_total, iso)} (${b.delta >= 0 ? '+' : ''}${money(b.delta, iso)})`)); deltas.append(n); } root.append(deltas);
    for (const group of p.diff_groups) {
      const g = el('section', 'diff-group'); g.dataset.profileId = group.profile_id; color(g, profile(group.profile_id).color);
      add(g, add(el('div', 'diff-group-heading'), identityBadge(group.profile_id), el('small', '', t('selectedFlagged', { s: group.selected_count, f: group.flagged_count }))));
      for (const itemId of group.item_ids) {
        const item = p.items.find(i => i.item_id === itemId), row = el('div', 'diff-row' + (item.flagged ? ' flagged' : '') + (item.non_overridable ? ' blocked' : ''));
        row.dataset.itemId = item.item_id; row.dataset.externalId = item.external_id;
        const check = el('input'); check.type = 'checkbox'; check.checked = item.selected; check.disabled = item.non_overridable || p.status !== 'staged'; check.setAttribute('aria-label', item.title || item.external_id);
        check.addEventListener('change', () => {
          if (check.checked && item.flagged) { check.checked = false; overrideItem = item; $('override-warning').textContent = item.flags.map(f => t(f.code)).join(' · '); $('override-reason').value = ''; $('override-dialog').showModal(); }
          else void run(async () => { await command('deck-plan-toggle', { plan_id: p.id, item_id: item.item_id, selected: check.checked }); await refresh(); });
        });
        const data = el('div', 'diff-item'); add(data, el('div', 'diff-title', item.title || item.external_id), el('div', 'external-id', item.external_id),
          el('div', 'diff-field', `${t(item.field)} · ${t('version')} ${item.expected_version ?? '—'}`),
          add(el('div', 'diff-values'), el('span', 'before', itemValue(item, item.before_value)), el('span', 'muted', '→'), el('span', 'after', itemValue(item, item.after_value))));
        for (const f of item.flags) data.append(el('div', 'flag-label', `${t(f.code)}${f.drop_pct != null ? ` (−${f.drop_pct}%)` : ''}`));
        if (item.override_reason) data.append(el('p', 'muted', t('selectedReason', { reason: item.override_reason })));
        if (item.non_overridable) { const link = button(t('openIdentity', { name: profileName(item.profile_id) }), 'open-link', () => void deepLink(item)); link.disabled = !item.deep_link_url; data.append(link); }
        add(row, check, data); g.append(row);
      }
      root.append(g);
    }
    if (p.status === 'staged') {
      const selected = p.items.filter(i => i.selected), count = new Set(selected.map(i => i.profile_id)).size, form = el('form', 'approval');
      add(form, el('span', 'gate', `${t('gate')} · ${p.gate_hash.slice(0, 12)}`));
      const input = el('input'); input.id = 'confirmed-profile-count'; input.type = 'number'; input.min = '1'; input.step = '1'; input.required = true; input.placeholder = String(count); input.setAttribute('aria-label', t('confirmCount', { n: count }));
      add(form, add(el('label'), el('span', '', t('confirmCount', { n: count })), input));
      const approve = el('button', 'primary', t('approve', { p: count, n: selected.length })); approve.type = 'submit'; approve.id = 'approve-plan'; approve.disabled = !count;
      const cancel = button(t('cancelDraft'), '', () => void run(async () => { const result = await command('deck-plan-cancel', { plan_id: p.id }); choosePlan(result); await refresh(); }));
      add(form, add(el('div', 'approval-actions'), cancel, approve));
      form.addEventListener('submit', e => { e.preventDefault(); void run(async () => { const result = await command('deck-plan-approve', { plan_id: p.id, gate_hash: p.gate_hash, confirmed_profile_count: Number(input.value) }); choosePlan(result); await refresh(); }); }); root.append(form);
    }
    if (['completed', 'partial_failed', 'failed'].includes(p.status)) {
      root.append(el('h3', 'detail-section', t('receipts')));
      for (const r of p.receipts) { const n = el('div', `receipt-row ${r.status}`); add(n, el('span', '', `${profileName(r.profile_id)} · ${r.external_id}`), el('strong', '', `${t(r.status)}${r.error_code ? ': ' + r.error_code : ''}`)); root.append(n); }
      if (p.recovery_required) root.append(el('p', 'notice warning', t('recovery')));
      const actions = el('div', 'recovery-actions');
      const unknown = p.recovery_required || p.receipts.some(r => r.error_code === 'BATCH_EXECUTION_UNKNOWN');
      if (!unknown && p.receipts.some(r => r.status === 'failed')) { const retry = button(t('retryFailed'), '', () => void run(async () => { choosePlan(await command('deck-plan-retry', { plan_id: p.id })); await refresh(); })); retry.id = 'retry-plan'; actions.append(retry); }
      if (p.items.some(i => i.reversible && p.receipts.some(r => r.item_id === i.item_id && r.status === 'succeeded'))) { const rollback = button(t('rollbackDraft'), '', () => void run(async () => { choosePlan(await command('deck-plan-rollback', { plan_id: p.id })); await refresh(); })); rollback.id = 'rollback-plan'; actions.append(rollback); }
      root.append(actions);
    }
  }
  function render() {
    translate(); profilePills(); types(); kpis(); nav();
    $('records-view').hidden = planMode(); $('plans-view').hidden = !planMode();
    $('stage-title').textContent = t(planMode() ? state.mode : state.mode === 'all' ? 'todo' : state.mode);
    $('stage-subtitle').textContent = t(planMode() ? 'planSubtitle' : 'stageSubtitle');
    if (planMode()) plans(); else rows(); detail(); renderBatch();
    if ($('credential-dialog').open) credentialStatus();
  }
  function credentialStatus() {
    const p = $('credential-profile').value, c = $('credential-connector').value, binding = state.bindings.find(b => b.profile_id === p && b.connector_id === c), connector = state.connectors.find(d => d.id === c);
    const status = binding?.auth_status || 'unconfigured';
    $('credential-status').dataset.authStatus = status;
    $('credential-status').textContent = `${t(status)} · ${t(connector?.requires_credentials === false ? 'noAuth' : binding?.has_credentials ? 'hasKey' : 'noKey')}`;
    $('credential-fields').replaceChildren();
    for (const f of connector?.credential_fields || []) {
      const key = el('dt', '', f.key), description = el('dd', '', `${state.locale === 'en' ? f.label_en || f.label : f.label}${f.required ? ' · ' + t('required') : ''}${f.masked ? ' · ' + t('masked') : ''}${f.options ? ' · ' + f.options.join(' | ') : ''}${f.placeholder ? ' · ' + f.placeholder : ''}`);
      add($('credential-fields'), key, description);
    }
    $('credential-docs').textContent = state.locale === 'en' ? connector?.docs_note_en || connector?.docs_note || '' : connector?.docs_note || '';
    $('credential-docs').hidden = !$('credential-docs').textContent;
    $('credential-template').hidden = !connector?.credential_fields?.length;
    $('credential-check-auth').disabled = connector?.requires_credentials !== false && !binding?.has_credentials;
  }
  function openCredentials() {
    for (const [id, values] of [['credential-profile', state.profiles.map(p => [p.id, profileName(p.id)])], ['credential-connector', state.connectors.map(c => [c.id, state.locale === 'en' ? c.name_en || c.name : c.name])]]) { $(id).replaceChildren(); for (const [value, text] of values) { const opt = el('option', '', text); opt.value = value; $(id).append(opt); } }
    $('credential-value').value = ''; $('credential-auth-result').textContent = ''; credentialStatus(); $('credential-dialog').showModal();
  }
  function parseCredentials(text) {
    try {
      let value;
      if (text.trim().startsWith('{')) value = JSON.parse(text);
      else { value = Object.create(null); for (const pair of text.split(/[;\n]+/).filter(v => v.trim())) { const n = pair.indexOf('='); if (n <= 0) throw Error(); const key = pair.slice(0, n).trim(); if (Object.hasOwn(value, key) || ['__proto__', 'constructor', 'prototype'].includes(key)) throw Error(); value[key] = pair.slice(n + 1).trim(); } }
      if (!value || Array.isArray(value) || typeof value !== 'object' || !Object.keys(value).length) throw Error(); return value;
    } catch { throw Object.assign(Error('CONNECTOR_CREDENTIAL_INVALID'), { code: 'CONNECTOR_CREDENTIAL_INVALID' }); }
  }
  $('seed-demo').addEventListener('click', () => void run(async () => { await command('deck-seed-demo'); state.mode = 'all'; await refresh(); }));
  $('sync').addEventListener('click', () => void run(async () => { const result = await command('deck-sync'); await refresh(); if (result.errors.length) throw Object.assign(Error(), { code: 'DECK_SYNC_FAILED' }); }));
  $('close').addEventListener('click', () => void command('deck-close'));
  $('connectors').addEventListener('click', openCredentials);
  $('search').addEventListener('input', () => { clearTimeout(searchTimer); searchTimer = setTimeout(() => void run(refresh), 150); });
  $('clear-selection').addEventListener('click', () => { state.selection.clear(); render(); });
  $('action-form').addEventListener('submit', stageAction);
  $('override-form').addEventListener('submit', e => { e.preventDefault(); void run(async () => { await command('deck-plan-toggle', { plan_id: state.planId, item_id: overrideItem.item_id, selected: true, override_reason: $('override-reason').value.trim() }); $('override-dialog').close(); await refresh(); }); });
  for (const b of document.querySelectorAll('.dialog-close')) b.addEventListener('click', () => b.closest('dialog').close());
  for (const id of ['credential-profile', 'credential-connector']) $(id).addEventListener('change', () => { $('credential-value').value = ''; $('credential-auth-result').textContent = ''; credentialStatus(); });
  $('credential-template').addEventListener('click', () => {
    const connector = state.connectors.find(d => d.id === $('credential-connector').value);
    $('credential-value').value = JSON.stringify(Object.fromEntries((connector?.credential_fields || []).map(f => [f.key, f.key === 'sandbox' ? false : f.options?.[0] || ''])));
  });
  $('credential-check-auth').addEventListener('click', () => void run(async () => {
    const scope = { profile_id: $('credential-profile').value, connector_id: $('credential-connector').value };
    try { await command('deck-connector-check-auth', scope); $('credential-auth-result').textContent = 'ok'; }
    catch (e) { $('credential-auth-result').textContent = e.code || 'CONNECTOR_FAILED'; throw e; }
    finally { await refresh(); credentialStatus(); }
  }));
  $('credential-dialog').addEventListener('close', () => { $('credential-value').value = ''; });
  $('credential-form').addEventListener('submit', e => { e.preventDefault(); void run(async () => { const credentials = parseCredentials($('credential-value').value); try { await command('deck-connector-save-key', { profile_id: $('credential-profile').value, connector_id: $('credential-connector').value, credentials }); } finally { $('credential-value').value = ''; for (const k of Object.keys(credentials)) credentials[k] = null; } await refresh(); credentialStatus(); }, 'saved'); });
  $('credential-clear').addEventListener('click', () => void run(async () => { await command('deck-connector-clear-key', { profile_id: $('credential-profile').value, connector_id: $('credential-connector').value }); $('credential-value').value = ''; $('credential-auth-result').textContent = ''; await refresh(); credentialStatus(); }, 'cleared'));
  browserUI.subscribeDeck(event => {
    const localeChanged = event.locale && event.locale !== state.locale;
    if (event.locale) state.locale = event.locale; if (event.theme) state.theme = event.theme;
    if (localeChanged) setStatus(t('ready'));
    if (event.selected_plan_id) { state.planId = event.selected_plan_id; const p = currentPlan(); state.mode = p && p.status !== 'staged' ? 'history' : 'drafts'; }
    if (event.changed) void refresh().catch(e => setStatus(e.code || 'DECK_COMMAND_FAILED', true)); else render();
  });
  void run(refresh);
document.addEventListener('keydown', event => { if (event.key === 'Escape' && !event.defaultPrevented && !document.querySelector('dialog[open]')) { event.preventDefault(); void browserUI.command('self-window-close'); } });
})();
