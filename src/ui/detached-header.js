(() => {
  const $ = id => document.getElementById(id); let state;
  const send = async (name, args = {}) => { try { return await window.browserUI.command(name, args); } catch { $('identity-error').hidden = false; $('identity-error').textContent = state?.locale === 'en' ? 'Action unavailable' : '操作未完成'; } };
  function update(next) {
    state = next; if (!state?.profile) return;
    const p = state.profile, en = state.locale === 'en';
    document.documentElement.lang = en ? 'en' : 'zh-CN'; document.documentElement.dataset.theme = state.theme;
    document.documentElement.style.setProperty('--color', p.color);
    $('identity-name').textContent = p.name; $('identity-name').title = p.name;
    const mode = (en ? { system: 'System', direct: 'Direct', fixed_servers: 'Fixed proxy' } : { system: '系统', direct: '直连', fixed_servers: '固定代理' })[p.mode];
    $('identity-network').textContent = [p.country, p.ip, mode, p.fail_closed ? 'Fail-Closed' : ''].filter(Boolean).join(' · '); $('identity-network').title = $('identity-network').textContent;
    $('identity-isolated').textContent = p.blocked ? (en ? 'Blocked' : '已阻断') : p.drift_paused ? (en ? 'Writes paused' : '漂移停写') : p.collision ? (en ? 'Conflict' : '环境冲突') : (en ? 'Isolated' : '独立隔离');
    $('identity-header').classList.toggle('warning', Boolean(p.drift_paused || p.collision)); $('identity-header').classList.toggle('blocked', Boolean(p.blocked));
    $('identity-new').title = en ? 'New tab in this space' : '新开此环境标签'; $('identity-new').setAttribute('aria-label', $('identity-new').title);
    $('identity-new').replaceChildren(window.vaIcon('plus', 13));
    for (const [id, icon, text] of [['identity-checkup', 'shield-check', en ? 'Checkup' : '体检'], ['identity-reclaim', 'reclaim', en ? 'Back to main' : '收回主窗']]) { $(id).replaceChildren(window.vaIcon(icon, 13), document.createTextNode(text)); $(id).setAttribute('aria-label', text); }
    $('identity-tabs').replaceChildren(...state.tabs.map(tab => {
      const row = document.createElement('div'); row.className = 'identity-tab'; row.setAttribute('role', 'tab'); row.setAttribute('aria-selected', String(tab.id === state.tab_id));
      const b = document.createElement('button'); b.type = 'button'; b.className = 'identity-tab-title'; b.textContent = tab.title; b.title = tab.title; b.onclick = () => send('detached-select-tab', { tab_id: tab.id });
      const close = document.createElement('button'); close.type = 'button'; close.append(window.vaIcon('close', 11)); close.title = en ? 'Close tab' : '关闭标签'; close.setAttribute('aria-label', close.title); close.onclick = () => send('detached-close-tab', { tab_id: tab.id });
      row.append(b, close); return row;
    }));
    $('identity-tabs').hidden = state.tabs.length < 2;
  }
  $('identity-new').onclick = () => send('detached-new-tab'); $('identity-checkup').onclick = () => send('detached-preflight'); $('identity-reclaim').onclick = () => send('detached-reclaim');
  window.browserUI.subscribeDetached(update); send('detached-data').then(update);
document.addEventListener('keydown', event => { if (event.key === 'Escape' && !event.defaultPrevented) { event.preventDefault(); void window.browserUI.command('self-window-close'); } });
})();
