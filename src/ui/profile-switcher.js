(() => {
  const host = document.getElementById('profile-switcher');
  if (!host) return;
  const dot = document.createElement('span'); dot.className = 'profile-color';
  const select = document.createElement('select');
  const health = document.createElement('span'); health.className = 'profile-health'; health.setAttribute('role', 'status');
  const manage = document.createElement('button'); manage.type = 'button'; manage.append(window.vaIcon('settings', 13));
  const filter = document.createElement('button'); filter.type = 'button';
  const checkup = document.createElement('button'); checkup.type = 'button';
  const banner = document.getElementById('profile-drift-notice');
  const resume = document.createElement('button'); resume.type = 'button';
  const notice = document.createElement('span'); if (banner) banner.append(notice,resume);
  host.append(dot, select, health, checkup, manage, filter);
  let current;
  const command = async (name, args) => {
    try { await window.browserUI.command(name, args); }
    catch (error) { const box = document.getElementById('error'); if (box) { box.textContent = error.message; box.hidden = false; } }
  };
  select.onchange = () => command('profile-switch', { profile_id: select.value });
  checkup.onclick = () => command('profile-preflight-open', {profile_id:current?.active_profile_id});
  resume.onclick = () => command('profile-ack-drift', {profile_id:current?.active_profile_id});
  manage.onclick = () => command('profile-modal-open', { profile_id: current?.active_profile_id });
  filter.onclick = () => command('profile-filter', { mode: current?.profile_filter === 'active' ? 'all' : 'active' });
  function update(state) {
    current = state;
    const english = state.locale === 'en';
    const profile = state.profiles?.find(row => row.id === state.active_profile_id);
    select.setAttribute('aria-label', english ? 'Work profile' : '工作身份');
    const signature = JSON.stringify(state.profiles?.map(row => [row.id, row.name]));
    if (select.dataset.signature !== signature) {
      select.replaceChildren(...(state.profiles || []).map(row => { const option = document.createElement('option'); option.value = row.id; option.textContent = row.name; return option; }));
      select.dataset.signature = signature;
    }
    select.value = profile?.id || 'default';
    dot.style.backgroundColor = profile?.color || '#4f8ef7';
    host.style.setProperty('--profile-color', profile?.color || '#4f8ef7');
    host.classList.toggle('active-space', state.profile_filter === 'active');
    health.classList.toggle('blocked', Boolean(profile?.fail_closed_blocked));
    health.textContent = profile?.fail_closed_blocked ? '● Fail-Closed' : profile?.egress_last_check?.ok
      ? '● ' + (profile.egress_last_check.country || 'OK') : '○';
    health.title = profile?.fail_closed_blocked ? (english ? 'Proxy blocked. Check egress.' : '代理已阻断，请自检出口。') : (english ? 'Egress health' : '出口状态');
    const drift = profile?.drift_paused;
    host.classList.toggle('drift-paused', Boolean(drift));
    if (drift) health.textContent = english ? '● Writes paused' : '● 写入已暂停';
    if (profile?.collisions?.length) { health.textContent += ' ⚠'; health.title = english ? 'Shared endpoint / egress detected' : '检测到代理或出口冲突'; }
    if (banner) { banner.hidden = !drift; notice.textContent = english ? 'Egress IP changed. Writes paused for this profile.' : '出口 IP 已变更，已暂停该身份写入'; resume.textContent = english ? 'Confirm new IP and resume' : '确认新 IP 并恢复'; }
    checkup.textContent = english ? 'Checkup' : '体检'; checkup.title = english ? 'Environment preflight report' : '环境启动体检报告';
    manage.title = english ? 'Manage profiles' : '管理身份'; manage.setAttribute('aria-label', manage.title);
    filter.textContent = state.profile_filter === 'active' ? (english ? 'Current' : '当前') : (english ? 'All' : '全部');
    filter.title = english ? 'Filter tabs by profile' : '按身份筛选标签';
    filter.setAttribute('aria-pressed', String(state.profile_filter === 'active'));
  }
  window.browserUI.subscribe(update);
  window.profileSwitcher = { update };
})();
