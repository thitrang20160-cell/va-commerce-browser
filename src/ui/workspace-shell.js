// The shell reorganizes existing controls. Business handlers stay in their original modules.
(() => {
  const $ = id => document.getElementById(id);
  const make = (tag, cls, text) => {
    const el = document.createElement(tag); if (cls) el.className = cls;
    if (text) el.textContent = text; return el;
  };
  const paths = {
    browse: '<rect x="3" y="4" width="18" height="16" rx="3"/><path d="M3 9h18M8 4v5"/>',
    search: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 5 5"/>',
    download: '<path d="M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4"/>',
    settings: '<path d="M4 7h16M4 17h16"/><circle cx="9" cy="7" r="3"/><circle cx="15" cy="17" r="3"/>',
    close: '<path d="m6 6 12 12M6 18l12-12"/>',
    arrow: '<path d="m9 5 7 7-7 7"/>',
    chevLeft: '<path d="m15 18-6-6 6-6"/>',
    chevRight: '<path d="m9 18 6-6-6-6"/>',
    link: '<path d="M14 3h7v7m0-7L11 13M10 5H5v14h14v-5"/>',
    folder: '<path d="M3 7V5h6l2 2h10v13H3Z"/>',
    shield: '<path d="M12 3 5 6v6c0 4.5 3 7.5 7 9 4-1.5 7-4.5 7-9V6l-7-3Z"/><path d="m9.5 12 1.8 1.8 3.5-3.8"/>',
    rocket: '<path d="M4.5 16.5c-1.5 1.26-2 5-2 5s3.74-.5 5-2c.71-.84.7-2.13-.09-2.91a2.18 2.18 0 0 0-2.91-.09Z"/><path d="m12 15-3-3a22 22 0 0 1 2-3.95A12.88 12.88 0 0 1 22 2c0 2.72-.78 7.5-6 11a22.35 22.35 0 0 1-4 2Z"/><path d="M9 12H4s.55-3.03 2-4c1.62-1.08 5 0 5 0"/><path d="M12 15v5s3.03-.55 4-2c1.08-1.62 0-5 0-5"/>',
    spark: '<path d="m12 3-1.9 5.8a2 2 0 0 1-1.3 1.3L3 12l5.8 1.9a2 2 0 0 1 1.3 1.3L12 21l1.9-5.8a2 2 0 0 1 1.3-1.3L21 12l-5.8-1.9a2 2 0 0 1-1.3-1.3Z"/>',
  };
  const icon = name => {
    const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('fill', 'none');
    s.setAttribute('stroke', 'currentColor'); s.setAttribute('stroke-width', '1.7');
    s.setAttribute('stroke-linecap', 'round'); s.setAttribute('stroke-linejoin', 'round');
    s.setAttribute('aria-hidden', 'true'); s.innerHTML = paths[name] || paths.browse; return s;
  };
  const button = (id, cls, name) => {
    const el = make('button', cls); el.id = id; el.type = 'button';
    if (name) el.append(icon(name)); return el;
  };
  const labels = {
    'zh-CN': {
      workspace: ['浏览工作台', '标签、任务和运行记录'], discovery: ['AI 选品', '从找商品到完成立项'],
      batch: ['采集队列', '整理商品，确认后入库'], settings: ['浏览器设置', '外观、语言和当前网站权限'],
      downloads: ['下载文件', '查看本次浏览中的下载'], search: ['快速查找', '搜索标签页或功能入口'],
      browse: '浏览', discover: '选品', collect: '采集', connect: '连接', download: '下载', setting: '设置',
      searchHint: '搜索标签或功能…', tabHint: '搜索已打开的标签…', empty: '没有匹配的标签或功能',
      appearance: '外观与语言', theme: '深浅主题', language: '界面语言', site: '当前网站',
      pages: '已打开的标签', noDownloads: '暂无下载文件', downloadHint: '网页下载的文件会出现在这里。',
      reveal: '打开所在文件夹', open: '打开文件', close: '收起工作台', resize: '调整工作台宽度',
      status: { progressing: '下载中', completed: '已完成', cancelled: '已取消', interrupted: '已中断' },
      help: '快捷键', shortcuts: 'Ctrl+L 地址栏 · Ctrl+K 快速查找 · Ctrl+T 新标签 · Ctrl+Shift+E 工作台',
      quickTitle: '继续你的工作', quickHint: '按任务选择入口，网页始终留在当前窗口。',
      quickDiscover: '发现与分析商品', quickBatch: '整理待采集商品', about: '本机浏览器',
      siteEmpty: '打开一个网页后，在这里管理它的权限。',
      scrollTabsLeft: '向左滚动标签页', scrollTabsRight: '向右滚动标签页',
      ecoTitle: 'VaMoon 跨境云套件', ecoHint: '选品后可直连官方账号、合规、ERP 与生图服务。',
      ecoAccountTitle: 'VaMoon 账号控制台', ecoAccountSub: '统一登录 · 云网络 IP · 余额互通', ecoAccountTag: '官网登录',
      ecoSafeTitle: 'SafeSellAI 侵权查册', ecoSafeSub: 'TRO 钓鱼库 · 外观专利 · 美标版权',
      ecoErpTitle: '塞星 SellerStar ERP', ecoErpSub: '多平台 AI 铺货 · 暂存区修复 · 全店运营',
      ecoImgTitle: 'VaMoon AI 商品生图', ecoImgSub: '高张力主图与场景图', ecoImgTag: '首图免费',
    },
    en: {
      workspace: ['Browser workspace', 'Tabs, agents and activity'], discovery: ['Product discovery', 'Research, compare and qualify'],
      batch: ['Collection queue', 'Review products before collecting'], settings: ['Browser settings', 'Appearance, language and site permissions'],
      downloads: ['Downloads', 'Files from this browsing session'], search: ['Quick find', 'Search tabs and tools'],
      browse: 'Browse', discover: 'Discover', collect: 'Collect', connect: 'Connect', download: 'Files', setting: 'Settings',
      searchHint: 'Search tabs or tools…', tabHint: 'Search open tabs…', empty: 'No matching tabs or tools',
      appearance: 'Appearance & language', theme: 'Color theme', language: 'Language', site: 'Current site',
      pages: 'Open tabs', noDownloads: 'No downloads yet', downloadHint: 'Files downloaded from a page will appear here.',
      reveal: 'Show in folder', open: 'Open file', close: 'Hide workspace', resize: 'Resize workspace',
      status: { progressing: 'Downloading', completed: 'Completed', cancelled: 'Cancelled', interrupted: 'Interrupted' },
      help: 'Keyboard shortcuts', shortcuts: 'Ctrl+L Address · Ctrl+K Quick find · Ctrl+T New tab · Ctrl+Shift+E Workspace',
      quickTitle: 'Continue your work', quickHint: 'Pick a task and keep the page in view.',
      quickDiscover: 'Discover products', quickBatch: 'Prepare collection', about: 'Local browser',
      siteEmpty: 'Open a web page to manage its permissions here.',
      scrollTabsLeft: 'Scroll tabs left', scrollTabsRight: 'Scroll tabs right',
      ecoTitle: 'VaMoon Commerce Suite', ecoHint: 'Sign in once for cloud IP, IP compliance, ERP & AI visuals.',
      ecoAccountTitle: 'VaMoon Account Console', ecoAccountSub: 'Unified sign-in · Cloud IP · Shared wallet', ecoAccountTag: 'Sign in',
      ecoSafeTitle: 'SafeSellAI IP Check', ecoSafeSub: 'TRO alerts · Design patents · Trademarks',
      ecoErpTitle: 'SellerStar Cross-Border ERP', ecoErpSub: 'Multi-channel AI listing & store ops',
      ecoImgTitle: 'VaMoon AI Image Studio', ecoImgSub: 'High-converting product visuals', ecoImgTag: '1st free',
    },
  };
  let state, command, switchPane, active = 'workspace', locale = 'zh-CN';
  let searchKey = '', downloadsKey = '';
  let slotKey = '', slotMounts = [];
  function renderModuleSlots(next) {
    const host = window.VaMoonSlotHost; if (!host) return;
    const signature = JSON.stringify([next.modules, next.active_profile_id, next.locale, next.records]);
    if (signature === slotKey) return; slotKey = signature;
    for (const mounted of slotMounts) mounted.dispose(); slotMounts = [];
    let widgets = $('module-widgets'), badges = $('module-badges'), actions = $('module-record-actions');
    if (!widgets) { widgets = make('div', 'va-slot-widgets'); widgets.id = 'module-widgets'; $('workspace-pane').append(widgets); }
    if (!badges) { badges = make('div', 'va-slot-actions'); badges.id = 'module-badges'; toolbar.append(badges); }
    if (!actions) { actions = make('div', 'va-slot-actions'); actions.id = 'module-record-actions'; widgets.before(actions); }
    widgets.replaceChildren(); badges.replaceChildren(); actions.replaceChildren();
    const profile = { policy: { enabled_modules: (next.modules || []).filter(m => m.profile_enabled).map(m => m.id) } };
    const render = (anchor, container, recordType) => {
      for (const slot of host.renderSlotDescriptors(anchor, { modules: next.modules, profile, locale: next.locale, recordType })) {
        const card = make('div'), action = make('button', '', slot.label); action.type = 'button'; action.dataset.moduleId = slot.moduleId;
        let mounted = null, loading = false;
        action.onclick = async () => {
          if (mounted) { mounted.dispose(); slotMounts = slotMounts.filter(m => m !== mounted); mounted = null; return; }
          if (loading) return;
          if (slot.moduleId === 'commerce-discovery') return $('discovery-toggle')?.click();
          if (slot.moduleId === 'mod-mailbox') return command?.('mail-open');
          loading = true;
          try {
            const result = await command('module-slot-content', { module_id: slot.moduleId, slot_id: slot.slotId, profile_id: next.active_profile_id });
            if (result?.html && slotKey === signature) { mounted = host.mountSandboxedSlot(card, { ...slot, html: result.html,
              context: { profile_id: next.active_profile_id, record_type: recordType || null }, onMessage: message => {
                if (message.type === 'va.slot.action') void command('mcp-connector-open', { tab: 'modules' });
              } }); slotMounts.push(mounted); }
          } catch { void command('mcp-connector-open', { tab: 'modules' }); }
          finally { loading = false; }
        };
        card.append(action); container.append(card);
      }
    };
    render('workspace_widget', widgets); render('toolbar_badge', badges);
    for (const type of new Set((next.records || []).map(r => r.type))) render('record_action', actions, type);
  }
  const tr = key => (labels[locale] || labels['zh-CN'])[key];
  const aside = document.querySelector('aside'); aside.id = 'workbench';
  const toolbar = document.querySelector('body > nav'); toolbar.classList.add('browser-toolbar');
  toolbar.setAttribute('aria-label', '浏览导航');
  const rail = make('div', 'workspace-rail'); rail.setAttribute('role', 'navigation');
  rail.setAttribute('aria-label', '工作空间'); document.body.append(rail);
  const mainRail = make('div', 'rail-main'); const lowerRail = make('div', 'rail-lower');
  rail.append(mainRail, lowerRail);
  const railMap = [
    ['workspace-toggle', 'browse', 'browse'], ['discovery-toggle', 'discover'], ['batch-toggle', 'collect'], ['mcp-toggle', 'connect'],
  ];
  const railLabels = [];
  for (const [id, key, glyph] of railMap) {
    const el = $(id); if (!el) continue;
    el.className = 'rail-button'; el.removeAttribute('role'); el.removeAttribute('aria-selected');
    el.removeAttribute('data-i18n-title'); el.removeAttribute('aria-expanded');
    let span = el.querySelector('span:not(.mcp-badge)'); if (!span) { span = make('span'); el.append(span); }
    if (id !== 'batch-toggle') span.removeAttribute('data-i18n'); span.dataset.shellLabel = key;
    if (glyph) { el.querySelector('svg')?.remove(); el.prepend(icon(glyph)); }
    mainRail.append(el); railLabels.push({ el, span, key });
  }
  for (const [id, key, glyph] of [['downloads-toggle', 'download', 'download'], ['settings-toggle', 'setting', 'settings']]) {
    const el = button(id, 'rail-button', glyph), span = make('span');
    el.append(span); lowerRail.append(el); railLabels.push({ el, span, key });
  }
  document.querySelector('.studio-tabs')?.remove();
  const modeBar = document.querySelector('.sop-topbar');
  if (modeBar && $('product-discovery')) $('product-discovery').prepend(modeBar);

  const head = make('div', 'workbench-heading'), titleBlock = make('div');
  const title = make('h1'); title.id = 'workbench-title';
  const subtitle = make('p'); subtitle.id = 'workbench-subtitle';
  titleBlock.append(title, subtitle); head.append(titleBlock);
  const close = button('workbench-close', 'icon-square', 'close'); head.append(close); aside.prepend(head);
  const resizer = make('div', 'workbench-resizer'); resizer.id = 'workbench-resizer';
  resizer.setAttribute('role', 'separator'); resizer.setAttribute('aria-orientation', 'vertical');
  resizer.tabIndex = 0; aside.prepend(resizer);

  const agentStrip = document.querySelector('.agent-strip'); toolbar.append(agentStrip);
  toolbar.append($('sidebar-toggle'));
  const headerEl = document.querySelector('header');
  const tabsEl = $('tabs');
  const tabStripShell = make('div', 'tab-strip-shell');
  const tabScrollLeft = button('tabs-scroll-left', 'tab-scroll-btn', 'chevLeft');
  const tabScrollRight = button('tabs-scroll-right', 'tab-scroll-btn', 'chevRight');
  tabScrollLeft.hidden = true; tabScrollRight.hidden = true;
  headerEl.insertBefore(tabStripShell, tabsEl);
  tabStripShell.append(tabScrollLeft, tabsEl, tabScrollRight);
  const dragSpacer = make('div', 'header-drag-spacer');
  dragSpacer.setAttribute('aria-hidden', 'true');
  const find = button('quick-find', 'icon-square', 'search');
  headerEl.insertBefore(dragSpacer, $('new'));
  headerEl.insertBefore(find, $('new'));
  const topUtils = document.querySelector('.top-utils');

  const body = document.querySelector('.studio-body');
  function pane(id) { const el = make('section', 'studio-pane'); el.id = id; el.hidden = true; body.append(el); return el; }
  const settings = pane('settings-pane');
  const appearance = make('section', 'card settings-card');
  const appearanceTitle = make('h2'); appearanceTitle.dataset.shellText = 'appearance'; appearance.append(appearanceTitle);
  for (const [id, key] of [['theme-toggle', 'theme'], ['lang-toggle', 'language']]) {
    const row = make('div', 'settings-row'), text = make('span'); text.dataset.shellText = key;
    row.append(text, $(id)); appearance.append(row);
  }
  const siteEmpty = make('p', 'muted'); siteEmpty.id = 'site-empty'; siteEmpty.dataset.shellText = 'siteEmpty';
  const help = make('section', 'card'), helpTitle = make('h2'), helpText = make('p', 'shortcut-help');
  helpTitle.dataset.shellText = 'help'; helpText.dataset.shellText = 'shortcuts'; help.append(helpTitle, helpText);
  settings.append(appearance, $('site-controls-card'), ...($('agent-secret-card') ? [$('agent-secret-card')] : []), siteEmpty, help); topUtils?.remove();
  // All existing permission switches stay bound to the same IPC; opening Settings grants nothing.
  $('site-permissions').open = true;

  const downloads = pane('downloads-pane'), downloadList = make('div', 'download-list'); downloadList.id = 'download-list';
  downloads.append(downloadList);
  const searchPane = pane('search-pane'), search = make('input', 'shell-search');
  search.id = 'command-search'; search.type = 'search'; search.autocomplete = 'off';
  const searchResults = make('div', 'command-results'); searchResults.id = 'command-results';
  searchPane.append(search, searchResults);
  const tabSearch = make('input', 'shell-search'); tabSearch.id = 'tab-search'; tabSearch.type = 'search';
  $('tab-tasks').before(tabSearch);
  const intro = make('section', 'workspace-intro'), introHeading = make('h2'), introText = make('p');
  introHeading.dataset.shellText = 'quickTitle'; introText.dataset.shellText = 'quickHint';
  const quickActions = make('div', 'workspace-actions');
  for (const [id, key] of [['quick-discover', 'quickDiscover'], ['quick-batch', 'quickBatch']]) {
    const b = button(id, 'workspace-action'); const label = make('span'); label.dataset.shellText = key;
    b.append(label, icon('arrow')); quickActions.append(b);
  }
  const ECOSYSTEM_ITEMS = [
    { id: 'eco-account', icon: 'link', titleKey: 'ecoAccountTitle', subKey: 'ecoAccountSub', tagKey: 'ecoAccountTag', url: 'https://zeyuan-xinyi.com/login.html?from=desktop', keys: 'vamoon account login 账号 登录 控制台 云网络 ip' },
    { id: 'eco-safesellai', icon: 'shield', titleKey: 'ecoSafeTitle', subKey: 'ecoSafeSub', url: 'https://safesellai.com/?utm_source=vamoon_browser&utm_medium=workspace_suite', keys: 'safesellai 侵权 tro 专利 版权 商标 合规 ip' },
    { id: 'eco-sellerstar', icon: 'rocket', titleKey: 'ecoErpTitle', subKey: 'ecoErpSub', url: 'https://portal.safesellai.com/?utm_source=vamoon_browser&utm_medium=workspace_suite', keys: 'sellerstar 塞星 erp 铺货 上架 暂存区 店铺' },
    { id: 'eco-ai-image', icon: 'spark', titleKey: 'ecoImgTitle', subKey: 'ecoImgSub', tagKey: 'ecoImgTag', url: 'https://portal.safesellai.com/mcp-image-connect?utm_source=vamoon_browser&utm_medium=workspace_suite', keys: 'vamoon 生图 ai 主图 场景图 商品图 image' },
  ];
  const ecoCard = make('section', 'ecosystem-card'), ecoHeading = make('h2'), ecoHint = make('p', 'ecosystem-hint');
  ecoHeading.dataset.shellText = 'ecoTitle'; ecoHint.dataset.shellText = 'ecoHint';
  const ecoList = make('div', 'ecosystem-list');
  for (const item of ECOSYSTEM_ITEMS) {
    const b = button(item.id, 'ecosystem-btn', item.icon);
    const copy = make('span', 'ecosystem-copy');
    const headRow = make('span', 'ecosystem-head');
    const strong = make('strong'); strong.dataset.shellText = item.titleKey;
    headRow.append(strong);
    if (item.tagKey) {
      const badge = make('span', 'ecosystem-tag'); badge.dataset.shellText = item.tagKey;
      headRow.append(badge);
    }
    const sub = make('small'); sub.dataset.shellText = item.subKey;
    copy.append(headRow, sub);
    b.append(copy, icon('link'));
    b.dataset.ecoUrl = item.url;
    ecoList.append(b);
  }
  ecoCard.append(ecoHeading, ecoHint, ecoList);
  intro.append(introHeading, introText, quickActions); $('workspace-pane').prepend(intro, ecoCard);
  // Single-product collection belongs next to the batch queue, not among browser settings.
  if ($('sellerstar')) $('sellerstar-batch')?.prepend($('sellerstar'));
  const footerLink = $('mcp-open-from-card'); if (footerLink) footerLink.hidden = true;
  const footerHint = make('button', 'footer-link', 'Ctrl K'); footerHint.type = 'button'; footerHint.id = 'footer-find';
  document.querySelector('.studio-footer').append(footerHint);
  const tabs = $('tabs'); tabs.setAttribute('role', 'tablist'); tabs.setAttribute('aria-label', '网页标签');

  const menuEntries = () => [
    { name: tr('workspace')[0], keys: 'tabs 浏览 标签 工作台', mode: 'workspace', icon: 'browse' },
    ...(state?.enabled_panels?.includes('product-discovery') ? [{ name: tr('discovery')[0], keys: '商品 产品 精品 铺货 选品 sellerlens 1688 safesellai', mode: 'discovery', icon: 'search' }] : []),
    ...(state?.enabled_panels?.includes('sellerstar-batch') ? [{ name: tr('batch')[0], keys: 'batch collection 采集 塞星 变体 查重', mode: 'batch', icon: 'browse' }] : []),
    { name: tr('connect'), keys: 'mcp agent 连接 工具 hub', action: () => $('mcp-toggle').click(), icon: 'link' },
    ...(state?.commerce_suite_enabled !== false ? ECOSYSTEM_ITEMS.map(item => ({ name: tr(item.titleKey), keys: item.keys, action: () => command('new', { url: item.url }), icon: item.icon })) : []),
    { name: tr('downloads')[0], keys: 'download 文件 下载', mode: 'downloads', icon: 'download' },
    { name: tr('settings')[0], keys: 'settings theme language permissions 主题 语言 权限 复制', mode: 'settings', icon: 'settings' },
  ];
  function renderSearch() {
    const q = search.value.toLocaleLowerCase().trim();
    const key = JSON.stringify([q, locale, state?.enabled_panels, state?.tabs.map(t => [t.id, t.title, t.url])]);
    if (key === searchKey) return;
    searchKey = key; searchResults.replaceChildren();
    const matching = menuEntries().filter(e => `${e.name} ${e.keys}`.toLocaleLowerCase().includes(q));
    for (const entry of matching) {
      const row = button('', 'command-row', entry.icon); row.append(make('span', '', entry.name));
      row.onclick = () => entry.action ? entry.action() : switchPane(entry.mode); searchResults.append(row);
    }
    for (const tab of (state?.tabs || []).filter(t => `${t.title} ${t.url}`.toLocaleLowerCase().includes(q))) {
      const row = button('', 'command-row', 'browse'), copy = make('span', 'command-copy');
      copy.append(make('strong', '', tab.title), make('small', '', tab.url)); row.append(copy);
      row.onclick = () => { command('switch', { tab_id: tab.id }); switchPane('workspace'); }; searchResults.append(row);
    }
    if (!searchResults.children.length) searchResults.append(make('p', 'empty-note', tr('empty')));
  }
  function renderDownloads() {
    const rows = state?.downloads || [];
    const key = JSON.stringify([rows, locale]); if (key === downloadsKey) return;
    downloadsKey = key; downloadList.replaceChildren();
    if (!rows.length) {
      const empty = make('div', 'download-empty'); empty.append(icon('download'), make('h2', '', tr('noDownloads')), make('p', '', tr('downloadHint')));
      downloadList.append(empty); return;
    }
    for (const file of [...rows].reverse()) {
      const row = make('section', 'download-row');
      row.append(make('small', '', tr('status')[file.state] || file.state));
      row.append(ExportBar.create(file,{downloadId:file.id,disabled:file.state!=='completed'}));downloadList.append(row);
    }
  }
  function applyLocale() {
    for (const { el, span, key } of railLabels) { span.textContent = tr(key); el.title = tr(key); el.setAttribute('aria-label', tr(key)); }
    document.querySelectorAll('[data-shell-text]').forEach(el => { el.textContent = tr(el.dataset.shellText); });
    search.placeholder = tr('searchHint'); search.setAttribute('aria-label', tr('searchHint'));
    tabSearch.placeholder = tr('tabHint'); tabSearch.setAttribute('aria-label', tr('tabHint'));
    find.title = tr('search')[0] + ' (Ctrl+K)'; find.setAttribute('aria-label', find.title);
    close.title = tr('close'); close.setAttribute('aria-label', tr('close'));
    tabScrollLeft.title = tr('scrollTabsLeft'); tabScrollLeft.setAttribute('aria-label', tabScrollLeft.title);
    tabScrollRight.title = tr('scrollTabsRight'); tabScrollRight.setAttribute('aria-label', tabScrollRight.title);
    if ($('sop-mode-boutique')) $('sop-mode-boutique').textContent = locale === 'en' ? 'Boutique research' : '精品研究';
    if ($('sop-mode-distribution')) $('sop-mode-distribution').textContent = locale === 'en' ? 'Distribution' : '铺货选品';
    resizer.setAttribute('aria-label', tr('resize')); $('tab-tasks').previousElementSibling.previousElementSibling.querySelector('h2').textContent = tr('pages');
    onPaneChange(active);
  }
  function onPaneChange(mode) {
    active = mode; title.textContent = mode === 'timeline' ? (locale === 'en' ? 'Visual timeline' : '?????') : tr(mode)?.[0] || tr('workspace')[0]; subtitle.textContent = mode === 'timeline' ? (locale === 'en' ? 'Recent steps ? private previews' : '???? ? ??????') : tr(mode)?.[1] || '';
    for (const { el } of railLabels) {
      const selected = ({'workspace-toggle':'workspace', 'discovery-toggle':'discovery', 'batch-toggle':'batch', 'settings-toggle':'settings', 'downloads-toggle':'downloads'})[el.id] === mode && state?.sidebar_open !== false;
      el.classList.toggle('active', selected); if (selected) el.setAttribute('aria-current', 'page'); else el.removeAttribute('aria-current');
    }
    if (mode === 'search') renderSearch();
    if (mode === 'downloads') renderDownloads();
  }
  function applyLayout(layout) {
    if (!layout) return;
    if (state) state.chrome_layout = layout;
    const style = document.documentElement.style;
    style.setProperty('--rail-width', layout.rail + 'px'); style.setProperty('--chrome-height', layout.top + 'px');
    style.setProperty('--dock-w', (layout.dock || 0) + 'px');
    style.setProperty('--panel-width', layout.panel + 'px');
    resizer.setAttribute('aria-valuenow', String(layout.panel)); resizer.setAttribute('aria-valuemin', '300'); resizer.setAttribute('aria-valuemax', '600');
  }
  function syncTabStrip() {
    const overflow = tabsEl.scrollWidth > tabStripShell.clientWidth + 1;
    tabScrollLeft.hidden = !overflow;
    tabScrollRight.hidden = !overflow;
    if (!overflow) return;
    tabScrollLeft.disabled = tabsEl.scrollLeft <= 1;
    tabScrollRight.disabled = tabsEl.scrollLeft + tabsEl.clientWidth >= tabsEl.scrollWidth - 1;
  }
  tabScrollLeft.onclick = () => tabsEl.scrollBy({ left: -240, behavior: 'smooth' });
  tabScrollRight.onclick = () => tabsEl.scrollBy({ left: 240, behavior: 'smooth' });
  tabStripShell.addEventListener('wheel', e => {
    if (tabsEl.scrollWidth <= tabsEl.clientWidth + 2) return;
    const delta = Math.abs(e.deltaY) > Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
    if (!delta) return;
    e.preventDefault();
    tabsEl.scrollLeft += delta;
    syncTabStrip();
  }, { passive: false });
  tabsEl.addEventListener('scroll', syncTabStrip, { passive: true });
  if (typeof ResizeObserver !== 'undefined') {
    let resizeFrame = null;
    const ro = new ResizeObserver(() => {
      if (resizeFrame !== null) return;
      resizeFrame = requestAnimationFrame(() => { resizeFrame = null; syncTabStrip(); });
    });
    ro.observe(tabsEl);
    ro.observe(headerEl);
  }
  window.addEventListener('resize', syncTabStrip);

  window.workspaceShell = {
    onPaneChange,
    syncTabStrip,
    update(next) {
      state = next; locale = next.locale === 'en' ? 'en' : 'zh-CN'; applyLayout(next.chrome_layout); applyLocale();
      renderModuleSlots(next);
      const hasCommerce = next.commerce_suite_enabled !== false;
      intro.hidden = !hasCommerce && !next.enabled_panels?.includes('product-discovery') && !next.enabled_panels?.includes('sellerstar-batch');
      ecoCard.hidden = !hasCommerce;
      $('quick-discover').hidden = !next.enabled_panels?.includes('product-discovery');
      $('quick-batch').hidden = !next.enabled_panels?.includes('sellerstar-batch');
      const activeTab = next.tabs.find(t => t.id === next.active);
      $('site-empty').hidden = Boolean(activeTab?.site_permission_origin);
      $('ownership').title = $('ownership').textContent;
      if (active === 'search' && document.activeElement === search) renderSearch();
      if (active === 'downloads') renderDownloads();
      syncTabStrip();
    },
    bind(runCommand, changePane) {
      command = runCommand; switchPane = changePane;
      const openSearch = () => { switchPane('search'); search.focus(); search.select(); };
      find.onclick = openSearch; footerHint.onclick = openSearch;
      $('settings-toggle').onclick = () => switchPane('settings');
      $('downloads-toggle').onclick = () => switchPane('downloads');
      $('quick-discover').onclick = () => $('discovery-toggle')?.click();
      $('quick-batch').onclick = () => $('batch-toggle')?.click();
      for (const item of ECOSYSTEM_ITEMS) {
        const el = $(item.id);
        if (el) el.onclick = () => command('new', { url: item.url });
      }
      close.onclick = () => command('toggle-sidebar', { open: false });
      search.oninput = renderSearch;
      tabSearch.oninput = () => window.filterBrowserTabs?.(tabSearch.value);
      searchPane.onkeydown = e => {
        const rows = [...searchResults.querySelectorAll('button')];
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault(); const i = rows.indexOf(document.activeElement), step = e.key === 'ArrowDown' ? 1 : -1;
          rows[(i + step + rows.length) % rows.length]?.focus();
        } else if (e.key === 'Enter' && document.activeElement === search) { e.preventDefault(); rows[0]?.click(); }
        else if (e.key === 'Escape') switchPane('workspace');
      };
      let resizeStart = null;
      resizer.onpointerdown = e => { if (e.button !== 0) return; e.preventDefault(); resizeStart = { x: e.clientX, width: state.chrome_layout.panel }; resizer.setPointerCapture(e.pointerId); document.body.classList.add('resizing'); };
      resizer.onpointermove = e => { if (resizeStart) command('set-panel-width', { width: resizeStart.width + resizeStart.x - e.clientX }); };
      const endResize = () => { resizeStart = null; document.body.classList.remove('resizing'); };
      resizer.onpointerup = endResize; resizer.onlostpointercapture = endResize;
      resizer.onkeydown = e => { if (!['ArrowLeft', 'ArrowRight', 'Home'].includes(e.key)) return; e.preventDefault(); command('set-panel-width', { width: e.key === 'Home' ? 0 : state.chrome_layout.panel + (e.key === 'ArrowLeft' ? 20 : -20) }); };
      window.browserUI.subscribeLayout?.(applyLayout);
      window.browserUI.subscribeShortcut?.(name => {
        if (name === 'address') { $('address').focus(); $('address').select(); }
        if (name === 'search') openSearch();
        if (name === 'new') $('new').click();
        if (name === 'close-tab' && state?.active) command('close', { tab_id: state.active });
        if (name === 'sidebar') $('sidebar-toggle').click();
        if (name === 'next-tab' || name === 'previous-tab') {
          const items = (state?.tabs || []).filter(tab => state?.profile_filter !== 'active' || tab.profile_id === state.active_profile_id), at = items.findIndex(t => t.id === state.active);
          const target = items[(at + (name === 'next-tab' ? 1 : -1) + items.length) % items.length];
          if (target) command('switch', { tab_id: target.id });
        }
      });
    },
  };
})();
