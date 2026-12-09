let current;
const $ = id => document.getElementById(id);
const i18n = window.browserI18n;
const t = (key, ...args) => i18n ? i18n.t(key, ...args) : key;
const permissionInputs = [...document.querySelectorAll('#site-permissions input')];
let appliedLocale = null;
let appliedMode = null;
let activeStudio = 'workspace';
const studioScrolls = new Map();
let tabTaskKey = '';
let topTabKey = '';
let renderedActiveTab = null;

const command = async (name, args = {}) => {
  try { return await window.browserUI.command(name, args); }
  catch (error) {
    $('error').textContent = error.message; $('error').hidden = false;
    setTimeout(() => { $('error').hidden = true; }, 6000);
  }
};

function switchStudio(mode, reveal = true) {
  const panes = {
    timeline: { pane: $('timeline-pane'), tab: $('timeline-toggle') },
    workspace: { pane: $('workspace-pane'), tab: $('workspace-toggle') },
    discovery: { pane: $('product-discovery'), tab: $('discovery-toggle') },
    batch: { pane: $('sellerstar-batch'), tab: $('batch-toggle') },
    settings: { pane: $('settings-pane'), tab: $('settings-toggle') },
    downloads: { pane: $('downloads-pane'), tab: $('downloads-toggle') },
    search: { pane: $('search-pane'), tab: $('quick-find') },
  };
  if (!panes[mode]?.pane || panes[mode]?.tab?.hidden) mode = 'workspace';
  const body = document.querySelector('.studio-body');
  const changed = mode !== activeStudio;
  if (changed && body) studioScrolls.set(activeStudio, body.scrollTop);
  activeStudio = mode;
  for (const [key, item] of Object.entries(panes)) {
    const on = key === mode;
    if (item.pane) item.pane.hidden = !on;
    if (item.tab) {
      item.tab.classList.toggle('active', on);
      item.tab.setAttribute('aria-selected', String(on));
      if (item.tab.hasAttribute('aria-expanded')) item.tab.setAttribute('aria-expanded', String(on));
    }
  }
  if (changed && body) body.scrollTop = studioScrolls.get(mode) || 0;
  if (reveal && current?.sidebar_open === false) command('toggle-sidebar', { open: true });
  window.workspaceShell?.onPaneChange(mode);
}
window.switchStudio = switchStudio;

// Wire custom segmented pill selectors to hidden <select> elements
document.querySelectorAll('.seg-pills[data-sync-select]').forEach(group => {
  const targetId = group.getAttribute('data-sync-select');
  const select = $(targetId);
  const pills = [...group.querySelectorAll('.seg-pill')];
  pills.forEach(pill => {
    pill.onclick = () => {
      const val = pill.getAttribute('data-val') ?? '';
      if (select) select.value = val;
      pills.forEach(p => p.classList.toggle('active', p === pill));
    };
  });
});

// Wire quick prompt preset chips in AI Discovery Studio
document.querySelectorAll('#discovery-presets .preset-chip').forEach(chip => {
  chip.onclick = () => {
    const input = $('discovery-intent');
    const kw = $('discovery-keyword');
    if (input) {
      input.value = chip.getAttribute('data-prompt') || '';
      input.focus();
    }
    if (kw) kw.value = chip.getAttribute('data-keyword') || '';
  };
});

if ($('workspace-toggle')) $('workspace-toggle').onclick = () => switchStudio('workspace');

const extensionUpdaters = (window.browserExtensions || []).map(bind => bind($, command));
const updateSop = typeof bindSopStudio === 'function' ? bindSopStudio($, command) : () => {};
const updateDiscovery = typeof bindProductDiscovery === 'function' ? bindProductDiscovery($, command) : () => {};

function hasPanel(state, name) {
  return Array.isArray(state?.enabled_panels) ? state.enabled_panels.includes(name) : true;
}

function updateTabTasks(tabs) {
  if (current?.profile_filter === 'active') tabs = tabs.filter(tab => tab.profile_id === current.active_profile_id);
  const list = $('tab-tasks');
  const query = ($('tab-search')?.value || '').toLocaleLowerCase().trim();
  const key = JSON.stringify([tabs.map(tab => [tab.id, tab.title, tab.url, tab.active, tab.owner, tab.loading, tab.collecting, tab.watching]), appliedLocale, query]);
  if (key === tabTaskKey) return;
  tabTaskKey = key;
  const tasks = tabs.filter(tab => `${tab.title} ${tab.url}`.toLocaleLowerCase().includes(query));
  list.replaceChildren(...tasks.map(tab => {
    const item = document.createElement('button');
    item.type = 'button';
    item.className = 'tab-task';
    if (tab.active) item.setAttribute('aria-current', 'true');
    const title = document.createElement('strong');
    title.textContent = tab.title;
    title.title = tab.title;
    const detail = document.createElement('small');
    const phases = [tab.active ? t('tabForeground') : t('tabBackground')];
    if (tab.loading) phases.push(t('tabLoading'));
    if (tab.owner) phases.push(tab.owner);
    if (tab.collecting) phases.push(t('tabCollecting'));
    for (const kind of tab.watching ?? []) phases.push(kind === 'video' ? t('tabWatchVideo') : t('tabWatchPage'));
    detail.textContent = phases.join(' · ');
    item.onclick = () => command('switch', { tab_id: tab.id });
    item.append(title, detail);
    return item;
  }));
  if (!tasks.length) {
    const empty = document.createElement('p'); empty.className = 'empty-note';
    empty.textContent = appliedLocale === 'en' ? 'No matching tabs' : '没有匹配的标签页'; list.append(empty);
  }
}
window.filterBrowserTabs = () => { if (current) updateTabTasks(current.tabs); };

function updateTopTabs(state) {
  state = { ...state, tabs: state.profile_filter === 'active' ? state.tabs.filter(tab => tab.profile_id === state.active_profile_id) : state.tabs };
  const key = JSON.stringify([state.tabs.map(tab => [tab.id, tab.title, tab.url, tab.owner, tab.collecting, tab.watching, tab.loading, tab.profile_color, tab.profile_name]), state.active, appliedLocale]);
  if (key === topTabKey) return;
  topTabKey = key;
  const container = $('tabs'), nodes = new Map([...container.children].map(el => [el.dataset.tabId, el]));
  const liveIds = new Set(state.tabs.map(tab => tab.id));
  for (const [id, el] of nodes) if (!liveIds.has(id)) el.remove();
  state.tabs.forEach((tab, index) => {
    let item = nodes.get(tab.id);
    if (!item) {
      item = document.createElement('div'); item.dataset.tabId = tab.id; item.setAttribute('role', 'tab');
      const dot = document.createElement('span'); dot.className = 'tab-dot';
      const profileDot = document.createElement('span'); profileDot.className = 'profile-tab-dot';
      const title = document.createElement('span'); title.className = 'tab-title';
      const close = document.createElement('button'); close.type = 'button'; close.textContent = '×';
      close.onclick = event => { event.stopPropagation(); command('close', { tab_id: tab.id }); };
      item.onclick = () => command('switch', { tab_id: tab.id });
      item.onkeydown = event => {
        if (event.target !== item) return;
        if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); item.click(); }
        if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
          event.preventDefault(); const items = [...container.children], i = items.indexOf(item);
          const next = items[(i + (event.key === 'ArrowRight' ? 1 : -1) + items.length) % items.length]; next?.click(); next?.focus();
        }
      };
      item.append(profileDot, dot, title, close);
    }
    const on = tab.id === state.active;
    item.className = 'tab' + (on ? ' active' : ''); item.tabIndex = on ? 0 : -1;
    item.setAttribute('aria-selected', String(on)); item.setAttribute('aria-label', tab.title);
    item.querySelector('.profile-tab-dot').style.backgroundColor = tab.profile_color || '#4f8ef7';
    item.querySelector('.profile-tab-dot').title = tab.profile_name || '';
    item.querySelector('.tab-dot').hidden = !(tab.owner || tab.collecting || tab.watching?.length);
    const title = item.querySelector('.tab-title'); title.textContent = tab.title; title.title = tab.url;
    const close = item.querySelector('button'); close.title = t('closeTabTitle'); close.setAttribute('aria-label', t('closeTabTitle') + ': ' + tab.title);
    if (container.children[index] !== item) container.insertBefore(item, container.children[index] || null);
  });
  if (state.active !== renderedActiveTab) {
    renderedActiveTab = state.active;
    requestAnimationFrame(() => {
      container.querySelector('.active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      window.workspaceShell?.syncTabStrip?.();
    });
  } else {
    requestAnimationFrame(() => window.workspaceShell?.syncTabStrip?.());
  }
}

function update(state) {
  if (!state?.tabs) return;
  current = state;
  window.profileSwitcher?.update(state);
  const nextLocale = state.locale || 'zh-CN';
  const nextMode = state.mode || 'internal';
  const nextTheme = state.theme === 'light' ? 'light' : 'dark';
  document.documentElement.dataset.theme = nextTheme;
  if (state.platform) document.documentElement.dataset.platform = state.platform;
  if ($('theme-icon-sun')) $('theme-icon-sun').hidden = nextTheme === 'light';
  if ($('theme-icon-moon')) $('theme-icon-moon').hidden = nextTheme !== 'light';

  const sidebarOpen = state.sidebar_open !== false;
  document.body.classList.toggle('sidebar-collapsed', !sidebarOpen);
  if ($('sidebar-toggle')) $('sidebar-toggle').setAttribute('aria-pressed', String(sidebarOpen));

  if (i18n && (appliedLocale !== nextLocale || appliedMode !== nextMode)) {
    i18n.setLocale(nextLocale);
    i18n.applyStatic(nextMode);
    appliedLocale = nextLocale;
    appliedMode = nextMode;
    document.title = nextMode === 'oss' ? t('brandOss') : t('brandName');
  }

  const discoveryEnabled = hasPanel(state, 'product-discovery');
  if ($('discovery-toggle')) $('discovery-toggle').hidden = !discoveryEnabled;
  if (!discoveryEnabled && activeStudio === 'discovery') switchStudio('workspace');

  const active = state.tabs.find(tab => tab.id === state.active);
  if (document.activeElement !== $('address')) $('address').value = active?.url || '';
  $('zoom').textContent = Math.round((active?.zoom || 1) * 100) + '%';
  updateTopTabs(state);

  const chip = $('state-chip');
  if (chip) {
    chip.className = 'state-chip' + (state.paused ? ' is-paused' : active?.owner ? ' is-agent' : '');
    chip.textContent = state.paused ? t('statePaused') : active?.owner ? t('stateAgent') : state.agent_control_automatic ? t('stateAuto') : t('stateReady');
  }
  $('ownership').textContent = state.paused
    ? (state.pause_reason === 'uncertain_outcome'
      ? t('ownershipAutoPaused', state.pause_detail?.tool, state.pause_detail?.request_id)
      : t('ownershipPaused'))
    : active?.owner ? t('ownershipActive', active.owner) : state.agent_control_automatic ? t('ownershipAuto') : t('ownershipIdle');
  $('takeover').hidden = state.paused;
  $('resume').hidden = !state.paused;
  $('agent-control-auto').checked = Boolean(state.agent_control_automatic);

  const clipboard = $('clipboard-write');
  const clipboardDefault = $('clipboard-default');
  clipboardDefault.checked = Boolean(state.clipboard_default_allowed);
  clipboard.hidden = clipboardDefault.checked || !active?.clipboard_write_available || active.clipboard_write_remembered;
  clipboard.textContent = active?.clipboard_write_allowed ? t('clipboardRevokeOnce') : t('clipboardAllowOnce');
  clipboard.setAttribute('aria-pressed', String(Boolean(active?.clipboard_write_allowed)));
  const siteClipboard = $('clipboard-site');
  siteClipboard.hidden = clipboardDefault.checked || !active?.clipboard_write_available;
  siteClipboard.textContent = active?.clipboard_write_remembered ? t('clipboardRevokeSite') : t('clipboardAllowSite');
  siteClipboard.setAttribute('aria-pressed', String(Boolean(active?.clipboard_write_remembered)));
  siteClipboard.title = siteClipboard.hidden ? '' : new URL(active.url).origin;

  $('site-permissions').hidden = !active?.site_permission_origin;
  $('permission-origin').textContent = active?.site_permission_origin ?? '';
  for (const input of permissionInputs) input.checked = Boolean(active?.site_permissions?.[input.name]);
  if ($('site-controls-card')) {
    $('site-controls-card').hidden = false;
  }
  renderAgentSecretPermissions(state, active);

  for (const updater of extensionUpdaters) updater(state, active);
  updateSop(state);
  if (discoveryEnabled) updateDiscovery(state);
  switchStudio(activeStudio, false);

  $('status').textContent = t('statusLocal', state.version);
  $('empty').hidden = state.tabs.some(tab => !state.stage?.detached_ids.includes(tab.id) && (state.profile_filter !== 'active' || tab.profile_id === state.active_profile_id)) || state.stage?.slot_ids.some(id => state.surfaces.some(row => row.id === id && row.type !== 'web'));
  updateTabTasks(state.tabs);

  const badge = $('mcp-badge');
  if (badge) {
    badge.hidden = !state.clients.length;
    badge.textContent = String(state.clients.length);
  }

  $('clients').replaceChildren();
  if (!state.clients.length) $('clients').textContent = t('clientsEmpty');
  for (const client of state.clients) {
    const node = document.createElement('div');
    node.className = 'client';
    node.textContent = client.name;
    $('clients').append(node);
  }

  $('receipts').replaceChildren();
  if (!state.receipts.length) $('receipts').textContent = t('receiptsEmpty');
  for (const receipt of state.receipts.slice(-8).reverse()) {
    const node = document.createElement('div');
    node.className = 'receipt';
    const title = document.createElement('strong');
    title.textContent = receipt.tool.replace('browser_', '');
    const detail = document.createElement('small');
    detail.textContent = receipt.client + ' · ' + receipt.status;
    node.append(title, detail);
    $('receipts').append(node);
  }
  window.workspaceShell?.update(state);
}

window.workspaceShell?.bind(command, switchStudio);
window.browserUI.subscribe(update);
$('address-form').onsubmit = event => {
  event.preventDefault();
  let url = $('address').value.trim(); if (!/^https?:|^about:/.test(url)) url = 'https://' + url;
  command(current.tabs.length ? 'navigate' : 'new', { url });
};
$('new').onclick = () => command('new');
for (const name of ['back', 'forward', 'reload']) $(name).onclick = () => command(name);
$('takeover').onclick = () => command('pause');
$('resume').onclick = () => command('resume');
$('clipboard-write').onclick = () => command('toggle-clipboard', { tab_id: current.active });
$('clipboard-default').onchange = event => command('set-clipboard-default', { allowed: event.target.checked });
$('agent-control-auto').onchange = event => command('set-agent-control', { automatic: event.target.checked });
$('clipboard-site').onclick = () => command('toggle-site-clipboard', { tab_id: current.active });

const openMcp = () => command('mcp-connector-open');
for (const id of ['mcp-toggle', 'mcp-open-from-card', 'mcp-open-from-clients']) {
  if ($(id)) $(id).onclick = openMcp;
}
if ($('theme-toggle')) {
  $('theme-toggle').onclick = () => {
    const next = (current?.theme || 'dark') === 'dark' ? 'light' : 'dark';
    command('set-theme', { theme: next });
  };
}
if ($('sidebar-toggle')) {
  $('sidebar-toggle').onclick = () => command('toggle-sidebar');
}
if ($('lang-toggle')) {
  $('lang-toggle').onclick = () => {
    const next = (current?.locale || 'zh-CN') === 'zh-CN' ? 'en' : 'zh-CN';
    command('set-locale', { locale: next });
  };
}
for (const input of permissionInputs) input.onchange = async () => {
  const active = current.tabs.find(tab => tab.id === current.active);
  const state = await command('set-site-permission', {
    tab_id: active?.id, origin: active?.site_permission_origin, permission: input.name, allowed: input.checked,
  });
  update(state ?? current);
};
function renderAgentSecretPermissions(state, active) {
  const card = $('agent-secret-card');
  const perms = state?.agent_permissions;
  if (!card || !perms) return;
  const mode = perms.mode || 'ask';
  const modeEl = $('agent-secret-mode');
  if (modeEl && modeEl.value !== mode) modeEl.value = mode;
  const blockRemoteEl = $('agent-secret-block-remote');
  if (blockRemoteEl) blockRemoteEl.checked = perms.block_remote !== false;
  const badge = $('secret-perm-badge');
  if (badge) {
    badge.className = 'secret-badge' + (mode === 'deny' ? ' is-deny' : mode === 'allow_trusted' ? ' is-trusted' : '');
    badge.textContent = mode === 'deny' ? t('secretBadgeDeny') : mode === 'allow_trusted' ? t('secretBadgeTrusted') : t('secretBadgeAsk');
  }

  const origin = active?.site_permission_origin || null;
  const activeSecret = active?.agent_secret_permissions || null;
  const siteBox = $('secret-site-box');
  if (siteBox) {
    siteBox.hidden = !origin;
    if (origin) {
      $('secret-site-origin').textContent = origin;
      $('secret-scope-clipboard').checked = Boolean(activeSecret?.clipboard_read);
      $('secret-scope-protected').checked = Boolean(activeSecret?.protected_field_read);
      const tempExp = activeSecret?.temp_expires_at ? Date.parse(activeSecret.temp_expires_at) : 0;
      const tempLeft = tempExp > Date.now() ? Math.max(1, Math.ceil((tempExp - Date.now()) / 60000)) : 0;
      const tempNote = $('secret-temp-note');
      if (tempNote) {
        tempNote.hidden = tempLeft === 0;
        if (tempLeft > 0) tempNote.textContent = t('secretTempActive', tempLeft);
      }
      const hasAny = Boolean(activeSecret?.clipboard_read || activeSecret?.protected_field_read || tempLeft > 0);
      const revokeSiteBtn = $('secret-revoke-site');
      if (revokeSiteBtn) revokeSiteBtn.hidden = !hasAny;
    }
  }

  const listEl = $('secret-grants-list');
  const revokeAllBtn = $('secret-revoke-all');
  if (listEl) {
    const merged = new Map();
    for (const s of perms.sites || []) {
      merged.set(s.origin, { origin: s.origin, permanent: new Set(s.scopes || []), tempMins: 0, tempScopes: new Set() });
    }
    for (const tg of perms.temp_grants || []) {
      const row = merged.get(tg.origin) || { origin: tg.origin, permanent: new Set(), tempMins: 0, tempScopes: new Set() };
      for (const sc of tg.scopes || []) row.tempScopes.add(sc);
      row.tempMins = Math.max(row.tempMins, Math.max(1, Math.ceil((tg.remaining_seconds || 0) / 60)));
      merged.set(tg.origin, row);
    }
    const rows = [...merged.values()].sort((a, b) => a.origin.localeCompare(b.origin));
    if (revokeAllBtn) revokeAllBtn.hidden = rows.length === 0;
    listEl.replaceChildren();
    if (!rows.length) {
      listEl.textContent = t('secretGrantsEmpty');
    } else {
      for (const item of rows) {
        const row = document.createElement('div');
        row.className = 'secret-grant-row';
        const meta = document.createElement('div');
        meta.className = 'secret-grant-meta';
        const origEl = document.createElement('div');
        origEl.className = 'secret-grant-origin';
        origEl.textContent = item.origin === 'clipboard://local' ? t('secretClipboardOrigin') : item.origin;
        const tags = document.createElement('div');
        tags.className = 'secret-tags';
        if (item.permanent.has('clipboard_read') || item.tempScopes.has('clipboard_read')) {
          const tag = document.createElement('span');
          tag.className = 'secret-tag';
          tag.textContent = t('secretTagClip');
          tags.append(tag);
        }
        if (item.permanent.has('protected_field_read') || item.tempScopes.has('protected_field_read')) {
          const tag = document.createElement('span');
          tag.className = 'secret-tag';
          tag.textContent = t('secretTagField');
          tags.append(tag);
        }
        if (item.tempMins > 0) {
          const tag = document.createElement('span');
          tag.className = 'secret-tag is-temp';
          tag.textContent = t('secretTagTemp', item.tempMins);
          tags.append(tag);
        }
        meta.append(origEl, tags);
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'secret-revoke-one';
        btn.textContent = t('secretRevokeBtn');
        btn.onclick = () => command('revoke-agent-secret-origin', { origin: item.origin }).then(s => s && update(s));
        row.append(meta, btn);
        listEl.append(row);
      }
    }
  }

  const audit = perms.audit || [];
  const countEl = $('secret-audit-count');
  if (countEl) countEl.textContent = audit.length ? `(${audit.length})` : '';
  const clearBtn = $('secret-audit-clear');
  if (clearBtn) clearBtn.hidden = audit.length === 0;
  const auditEl = $('secret-audit-list');
  if (auditEl) {
    auditEl.replaceChildren();
    if (!audit.length) {
      auditEl.textContent = t('secretAuditEmpty');
    } else {
      for (const entry of audit) {
        const row = document.createElement('div');
        row.className = 'secret-audit-row';
        const top = document.createElement('div');
        top.className = 'secret-audit-top';
        const left = document.createElement('span');
        left.textContent = entry.client + (entry.remote ? ` [${t('secretRemoteLabel')}]` : '');
        const right = document.createElement('span');
        const ok = String(entry.decision || '').startsWith('allowed');
        right.className = ok ? 'is-allow' : 'is-deny';
        right.textContent = (ok ? t('secretDecisionAllowed') : t('secretDecisionDenied')) + ` · ${String(entry.at || '').slice(11, 19)}`;
        top.append(left, right);
        const sub = document.createElement('div');
        sub.className = 'secret-audit-sub';
        const dispOrig = entry.origin === 'clipboard://local' ? t('secretClipboardOrigin') : entry.origin;
        const previewPart = entry.preview ? ` · ${entry.preview} (${entry.length ?? 0})` : '';
        sub.textContent = `${entry.action} · ${dispOrig}${previewPart}`;
        row.append(top, sub);
        auditEl.append(row);
      }
    }
  }
}

$('agent-secret-mode')?.addEventListener('change', event => {
  command('set-agent-secret-mode', { mode: event.target.value }).then(s => s && update(s));
});
$('agent-secret-block-remote')?.addEventListener('change', event => {
  command('set-agent-secret-block-remote', { blocked: event.target.checked }).then(s => s && update(s));
});
$('secret-scope-clipboard')?.addEventListener('change', event => {
  const active = current?.tabs?.find(tab => tab.id === current.active);
  if (!active?.site_permission_origin) return;
  command('set-agent-secret-site-scope', { origin: active.site_permission_origin, scope: 'clipboard_read', allowed: event.target.checked }).then(s => s && update(s));
});
$('secret-scope-protected')?.addEventListener('change', event => {
  const active = current?.tabs?.find(tab => tab.id === current.active);
  if (!active?.site_permission_origin) return;
  command('set-agent-secret-site-scope', { origin: active.site_permission_origin, scope: 'protected_field_read', allowed: event.target.checked }).then(s => s && update(s));
});
$('secret-allow-temp')?.addEventListener('click', () => {
  const active = current?.tabs?.find(tab => tab.id === current.active);
  if (!active?.site_permission_origin) return;
  command('grant-agent-secret-temp', { origin: active.site_permission_origin, scopes: ['clipboard_read', 'protected_field_read'] }).then(s => s && update(s));
});
$('secret-revoke-site')?.addEventListener('click', () => {
  const active = current?.tabs?.find(tab => tab.id === current.active);
  if (!active?.site_permission_origin) return;
  command('revoke-agent-secret-origin', { origin: active.site_permission_origin }).then(s => s && update(s));
});
$('secret-revoke-all')?.addEventListener('click', () => {
  command('revoke-agent-secret-all', {}).then(s => s && update(s));
});
$('secret-audit-clear')?.addEventListener('click', () => {
  command('clear-agent-secret-audit', {}).then(s => s && update(s));
});

$('zoom-in').onclick = () => command('zoom', { zoom: (current.tabs.find(t => t.id === current.active)?.zoom || 1) + 0.1 });
$('zoom-out').onclick = () => command('zoom', { zoom: (current.tabs.find(t => t.id === current.active)?.zoom || 1) - 0.1 });
command('state').then(update);
