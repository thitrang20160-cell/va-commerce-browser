(() => {
  const $ = id => document.getElementById(id);
  const node = (tag, text, cls) => { const el = document.createElement(tag); if (text != null) el.textContent = text; if (cls) el.className = cls; return el; };
  let state = null, pending = false;
  const en = () => state?.locale === 'en';
  const tr = (zh, english) => en() ? english : zh;
  async function run(command, payload = {}) {
    if (pending) return;
    pending = true;
    try { await browserUI.command(command, { profile_id: state?.profile_id, ...payload }); await refresh(); $('modules-message').textContent = tr('已更新', 'Updated'); }
    catch (error) { $('modules-message').textContent = String(error.message).replace(/^.*Error: /, '').slice(0, 160); }
    finally { pending = false; }
  }
  const button = (text, action) => { const el = node('button', text, 'btn-outline-sm'); el.type = 'button'; el.onclick = action; return el; };
  function toggle(text, checked, action) {
    const label = node('label', null, 'module-toggle'), input = node('input'); input.type = 'checkbox'; input.checked = checked; input.onchange = () => action(input.checked);
    label.append(input, node('span', text)); return label;
  }
  function render() {
    if (!state) return;
    $('tab-modules').textContent = tr('配件中心', 'Modules');
    $('modules-title').textContent = tr('配件中心', 'Modules');
    $('modules-hint').textContent = tr('按当前 Profile 管理配件。Token 独立加密保存。', 'Manage modules for this Profile. Tokens are encrypted separately.');
    $('modules-import-title').textContent = tr('导入外部 MCP 配件', 'Import external MCP module');
    $('modules-import').textContent = tr('导入 JSON', 'Import JSON');
    $('modules-add-endpoint').textContent = tr('从地址创建', 'Create from endpoint');
    $('modules-json').placeholder = tr('粘贴 vamoon-module.json', 'Paste vamoon-module.json');
    $('modules-panel').placeholder = tr('可选：粘贴首个槽位的 panel.html（沙箱内运行）', 'Optional: paste panel.html for the first UI slot (sandboxed)');
    $('modules-id').placeholder = tr('配件 ID（如 hello-module）', 'Module ID (e.g. hello-module)');
    $('modules-name').placeholder = tr('配件名称', 'Module name');
    $('modules-url').placeholder = 'https://…/mcp';
    $('modules-pack-list').replaceChildren(...state.packs.map(pack => {
      const el = node('article', null, 'module-pack'); el.append(node('strong', en() && pack.id === 'commerce-pack' ? 'Commerce Pack' : pack.name), node('p', `${pack.modules.length} ${tr('个配件', 'modules')} · ${pack.default_layout?.mode || 'single'}`)); return el;
    }));
    $('modules-profile').textContent = `${tr('当前 Profile', 'Current Profile')}: ${state.profile_id}`;
    $('modules-list').replaceChildren(...state.modules.map(module => {
      const card = node('article', null, 'module-card'); card.dataset.moduleId = module.id;
      const status = { healthy: tr('正常', 'Healthy'), unhealthy: tr('不可用', 'Unhealthy'), untested: tr('未探测', 'Not probed') }[module.health] || module.health;
      const heading = node('div', null, 'module-heading'); heading.append(node('strong', en() ? module.name_en || module.name : module.name), node('span', status, 'module-health'));
      card.append(heading, node('p', `${module.id} · ${module.trust_tier} · ${module.permissions.max_risk_tier}`, 'muted'));
      const actions = node('div', null, 'module-actions');
      actions.append(toggle(tr('全局启用', 'Enabled'), module.enabled, enabled => run('module-toggle', { module_id: module.id, enabled })),
        toggle(tr('当前 Profile 启用', 'Enabled in Profile'), module.profile_enabled, enabled => run('module-set-profile-enabled', { module_id: module.id, enabled })));
      if (module.mcp_service || module.tools.length) actions.append(button(tr('探测健康', 'Probe health'), () => run('module-probe', { module_id: module.id })));
      if (module.mcp_service) {
        const select = node('select'); select.setAttribute('aria-label', tr('工具暴露方式', 'Tool exposure'));
        for (const mode of ['gateway', 'promoted']) { const opt = node('option', mode); opt.value = mode; opt.selected = mode === module.external_tool_exposure; select.append(opt); }
        select.onchange = () => run('module-set-exposure', { module_id: module.id, mode: select.value }); actions.append(select);
      }
      if (module.source === 'external') actions.append(button(tr('移除', 'Remove'), () => run('module-remove-external', { module_id: module.id })));
      card.append(actions);
      if (module.mcp_service && module.mcp_service.auth?.type !== 'none') {
        const secret = node('input'); secret.type = 'password'; secret.autocomplete = 'off'; secret.maxLength = 8192; secret.placeholder = module.has_token ? tr('已设置加密 Token', 'Encrypted token set') : tr('可选 Bearer Token', 'Optional Bearer token');
        const tokenRow = node('div', null, 'module-actions'); tokenRow.append(secret,
          button(tr('加密保存', 'Save encrypted'), () => { const token = secret.value; secret.value = ''; void run('module-set-token', { module_id: module.id, token }); }),
          button(tr('清除 Token', 'Clear token'), () => run('module-clear-token', { module_id: module.id }))); card.append(tokenRow);
      }
      if (module.tools.length) {
        const tools = node('details'), summary = node('summary', `${module.tools.length} ${tr('个工具', 'tools')}${module.latency_ms == null ? '' : ` · ${module.latency_ms} ms`}`); tools.append(summary);
        for (const tool of module.tools) {
          const line = node('p');
          if (module.external_tool_exposure === 'promoted') line.append(toggle(tool.name, !module.promoted_tools || module.promoted_tools.includes(tool.name), checked => {
            const selected = new Set(module.promoted_tools || module.tools.map(t => t.name));
            if (checked) selected.add(tool.name); else selected.delete(tool.name);
            void run('module-set-exposure', { module_id: module.id, mode: 'promoted', tools: [...selected] });
          })); else line.append(node('strong', tool.name));
          line.append(node('span', ' — ' + tool.description)); tools.append(line);
        }
        card.append(tools);
      }
      return card;
    }));
  }
  async function refresh() { state = await browserUI.command('module-list'); render(); }
  $('modules-import').onclick = () => {
    try {
      const manifest = JSON.parse($('modules-json').value), html = $('modules-panel').value;
      const ui_documents = html && manifest.ui_slots?.[0]?.entry ? { [manifest.ui_slots[0].entry]: html } : {};
      void run('module-install-external', { manifest, ui_documents });
    }
    catch { $('modules-message').textContent = tr('JSON 格式无效', 'Invalid JSON'); }
  };
  $('modules-add-endpoint').onclick = () => run('module-install-external', { manifest: { schema_version: 'vamoon.module.v1', id: $('modules-id').value, name: $('modules-name').value,
    version: '1.0.0', trust_tier: 'external_mcp', kinds: ['mcp_service'], permissions: { max_risk_tier: 'commit' }, mcp_service: { transport: 'streamable_http', url: $('modules-url').value, auth: { type: 'bearer_optional' } } } });
  window.VaMoonModulesCenter = { refresh, render };
  browserUI.subscribe(next => { if (state) { state.locale = next.locale; state.theme = next.theme; if (!$('view-modules').hidden) void refresh(); } });
})();
