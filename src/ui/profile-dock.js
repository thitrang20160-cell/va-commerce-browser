(() => {
  const make = (tag, cls, text) => { const node = document.createElement(tag); if (cls) node.className = cls; if (text !== undefined) node.textContent = text; return node; };
  const dock = make('section'); dock.id = 'profile-dock'; dock.hidden = true; dock.setAttribute('aria-label', '独立环境');
  const top = make('div', 'dock-heading'), label = make('strong'), count = make('span', 'dock-count');
  const list = make('div', 'dock-list'), footer = make('div', 'dock-footer'), status = make('div', 'dock-status'); status.setAttribute('role', 'status');
  let state, signature = '';
  const en = () => state?.locale === 'en';
  const send = async (name, args = {}) => { try { status.textContent = ''; return await window.browserUI.command(name, args); } catch { status.textContent = en() ? 'Action unavailable. Check the profile settings.' : '操作未完成，请检查环境设置。'; } };
  function button(text, tip, action, cls = '') { const b = make('button', cls, text); b.type = 'button'; b.title = tip; b.setAttribute('aria-label', tip); b.onclick = action; return b; }
  const all = button('', '', () => send('profile-filter', { mode: 'all' }), 'dock-all');
  const collapse = button('', '', () => send('profile-dock-toggle', { open: false }), 'dock-collapse');
  const add = button('', '', () => send('profile-modal-open', { create: true }), 'dock-create');
  top.append(label, count, all, collapse); footer.append(status, add); dock.append(top, list, footer); document.body.append(dock);
  const toggle = button('', '', () => send('profile-dock-toggle'), 'rail-button'); toggle.id = 'profile-dock-toggle';
  const glyph = make('span', 'dock-rail-glyph'), toggleLabel = make('span'); glyph.append(window.vaIcon('spaces', 18)); toggle.append(glyph, toggleLabel); collapse.append(window.vaIcon('chevrons-left', 14));
  document.querySelector('#workspace-toggle')?.after(toggle);
  function layout(value) {
    if (!value) return;
    document.documentElement.style.setProperty('--dock-w', (value.dock || 0) + 'px');
    dock.hidden = !state?.profile_dock_open || !value.dock;
  }
  function network(p) {
    if (p.drift_paused) return en() ? 'Writes paused' : '停写';
    if (p.collisions?.length) return en() ? '⚠ Conflict' : '⚠ 冲突';
    if (p.fail_closed_blocked) return en() ? 'Blocked' : '阻断';
    const mode = (en() ? { direct: 'Direct', system: 'System', fixed_servers: 'Fixed proxy' } : { direct: '直连', system: '系统', fixed_servers: '固定代理' })[p.network?.mode] || '';
    return '' + [p.egress_last_check?.country || p.network?.expected_country, mode].filter(Boolean).join(' · ');
  }
  function render(next) {
    state = next; layout(state.chrome_layout);
    toggleLabel.textContent = en() ? 'Spaces' : '环境'; toggle.title = en() ? 'Toggle spaces' : '展开或收起独立环境'; toggle.setAttribute('aria-label', toggle.title);
    toggle.classList.toggle('active', state.profile_dock_open); toggle.setAttribute('aria-expanded', String(!dock.hidden));
    label.textContent = en() ? 'Spaces' : '独立环境'; dock.setAttribute('aria-label', label.textContent);
    count.textContent = String(state.profiles?.length || 0); all.textContent = en() ? 'All' : '全部'; all.title = en() ? 'Show all profiles’ tabs' : '查看全部身份的标签'; all.setAttribute('aria-label', all.title);
    all.setAttribute('aria-pressed', String(state.profile_filter === 'all'));
    collapse.title = en() ? 'Collapse spaces' : '收起独立环境'; collapse.setAttribute('aria-label', collapse.title);
    const addLabel = en() ? 'New space' : '新建独立环境'; add.replaceChildren(window.vaIcon('plus', 14), document.createTextNode(addLabel)); add.title = addLabel; add.setAttribute('aria-label', addLabel);
    const key = JSON.stringify([state.locale, state.active_profile_id, state.profile_filter, state.active, state.profiles, state.tabs.map(t => [t.id, t.profile_id, t.title]), state.detached_tabs]);
    if (signature === key) return; signature = key;
    const scroll = list.scrollTop, nested = list.querySelector('.dock-tabs')?.scrollTop || 0;
    list.replaceChildren(...(state.profiles || []).map(p => {
      const selected = state.active_profile_id === p.id;
      const card = make('section', 'dock-card' + (selected ? ' selected' : '')); card.dataset.profileId = p.id; card.style.setProperty('--profile-color', p.color);
      const title = button('', p.name, () => send('profile-select-space', { profile_id: p.id }), 'dock-select');
      title.setAttribute('aria-current', String(selected));
      const dot = make('span', 'dock-dot'), name = make('strong', 'dock-name', p.name), total = make('span', 'dock-tab-count', String(p.tab_count || 0)); name.title = p.name;
      dot.textContent = Array.from(p.name.trim())[0]?.toLocaleUpperCase() || '?';
      const copy = make('span', 'dock-copy'); copy.append(name); title.append(dot, copy, total);
      if (p.detached_count) title.append(make('span', 'dock-detached-badge', en() ? 'Window' : '独窗'));
      const net = make('div', 'dock-network', network(p)); net.title = [net.textContent, p.egress_last_check?.ip].filter(Boolean).join(' · ');
      if (p.drift_paused || p.collisions?.length || p.fail_closed_blocked) net.classList.add('warning');
      copy.append(net);
      const actions = make('div', 'dock-actions');
      for (const [text, tip, command, args, action] of [
        ['', en() ? 'New tab in this space' : '新开此环境标签', 'profile-new-tab', {}, 'new-tab'],
        ['', en() ? 'Open independent window' : '独立窗口打开此环境', 'profile-open-window', {}, 'open-window'],
        [en() ? 'Checkup' : '体检', en() ? 'Environment checkup' : '环境体检', 'profile-preflight-open', {}, 'checkup'],
        ['', en() ? 'Space settings' : '设置此环境', 'profile-modal-open', {}, 'settings'],
      ]) { const icon = { 'new-tab': 'plus', 'open-window': 'popout', checkup: 'shield-check', settings: 'settings' }[action]; const b = button('', tip, () => send(command, { profile_id: p.id, ...args })); b.append(window.vaIcon(icon, 13)); if (action === 'checkup') b.append(document.createTextNode(text)); b.dataset.action = action; actions.append(b); }
      card.append(title, actions);
      if (selected) {
        const tabs = make('div', 'dock-tabs'); tabs.setAttribute('aria-label', en() ? 'Tabs in this space' : '此环境的标签');
        const rows = state.tabs.filter(t => t.profile_id === p.id);
        for (const tab of rows) {
          const detached = state.detached_tabs?.some(t => t.id === tab.id), row = make('div', 'dock-tab' + (state.active === tab.id ? ' active' : '')); row.dataset.tabId = tab.id;
          const focus = button(tab.title, tab.title, () => send('switch', { tab_id: tab.id }), 'dock-tab-title');
          const pop = button('', detached ? (en() ? 'Reclaim tab' : '收回标签') : (en() ? 'Detach tab' : '弹出标签'), () => send(detached ? 'profile-reclaim-window' : 'profile-open-window', { profile_id: p.id, tab_id: tab.id }));
          const close = button('', en() ? 'Close tab' : '关闭标签', () => send('close', { tab_id: tab.id }));
          pop.append(window.vaIcon(detached ? 'reclaim' : 'popout', 12)); close.append(window.vaIcon('close', 12)); row.append(focus, pop, close); tabs.append(row);
        }
        if (!rows.length) {
          const empty = make('div', 'dock-empty', en() ? 'A fresh space, ready for your next page.' : '独立环境已就绪，从一个新标签开始。');
          empty.append(button(en() ? 'New tab' : '新开标签', en() ? 'New tab' : '新开标签', () => send('profile-new-tab', { profile_id: p.id })),
            button(en() ? 'Open window' : '独立窗口打开', en() ? 'Open window' : '独立窗口打开', () => send('profile-open-window', { profile_id: p.id }))); tabs.append(empty);
        }
        card.append(tabs);
      }
      return card;
    }));
    list.scrollTop = scroll; const tabs = list.querySelector('.dock-tabs'); if (tabs) tabs.scrollTop = nested;
  }
  window.browserUI.subscribe(render); window.browserUI.subscribeLayout(layout);
})();
