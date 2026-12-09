(() => {
  const $ = id => document.getElementById(id), command = (name, payload = {}) => browserUI.command(name, payload);
  const stateNames = { draft: '草稿', pending_confirmation: '待你确认', sending: '发送中', accepted: '服务器已受理', unknown: '回执未知 · 禁止重发', cancelled: '已取消', failed_before_send: '连接失败 · 未提交', sent_copy_found: '已找到发件副本' };
  let state, folder = 'INBOX', validity, beforeUid, activeDraft = null, attachments = [], listingDrafts = false, query = '', rendering = false;
  function showError(err) { $('message').textContent = String(err.message || err).replace(/^Error invoking remote method '[^']+': Error: /, ''); }
  async function run(fn) { try { return await fn(); } catch (err) { showError(err); } }
  const element = (tag, text, className) => { const el = document.createElement(tag); el.textContent = text || ''; if (className) el.className = className; return el; };
  const addresses = s => s.split(/[,;，；\s]+/).map(v => v.trim()).filter(Boolean);
  const names = v => (v || []).map(a => a.name ? `${a.name} <${a.address}>` : a.address || '').join(', ');
  function receiptMessage(d) {
    if (d.status === 'accepted') return '邮箱服务器已受理。此回执不代表已送达收件箱。';
    if (d.status === 'unknown') return '发送结果未知，已锁定防止重复发信。请核对网页邮箱发件箱；可以只读核对 Message-ID，不能自动重发。';
    return stateNames[d.status] || d.status;
  }
  async function refreshState() {
    if (rendering) return; rendering = true;
    try {
      state = await command('mail-data');
      $('workspace').hidden = !state.configured; $('setup').hidden = state.configured && $('setup').hidden;
      if (!state.configured) { $('setup').hidden = false; if (!$('account-email').value) $('account-email').value = state.default_email || ''; }
      if (state.account) { $('account-display').textContent = state.account.email; $('account-email').value = state.account.email; $('account-name').value = state.account.name || ''; $('provider').value = state.account.provider; }
      $('disconnect').hidden = !state.configured;
      if (state.error) $('message').textContent = '安全存储不可用，邮箱功能暂不可用：' + state.error;
      if (state.selected_draft) await showDraft(state.selected_draft);
    } finally { rendering = false; }
  }
  async function loadFolders() {
    const result = await command('mail-folders'); $('folder').replaceChildren();
    for (const f of result.folders) { const option = element('option', f.name || f.path); option.value = f.path; $('folder').append(option); }
    $('folder').value = 'INBOX';
  }
  async function loadMail(more = false) {
    listingDrafts = false; $('message').textContent = '正在读取邮件…';
    const result = await command('mail-search', { folder, text: query, limit: 20, ...(more && beforeUid ? { before_uid: beforeUid } : {}) });
    validity = result.uid_validity; beforeUid = result.next_before_uid;
    if (!more) $('mail-items').replaceChildren();
    $('list-title').textContent = $('folder').selectedOptions[0]?.textContent || folder; $('count').textContent = `${result.total} 封`;
    for (const mail of result.messages) {
      const button = element('button', '', 'mail-item'); button.type = 'button';
      button.append(element('b', (mail.unread ? '● ' : '') + mail.subject), element('small', names(mail.from)), element('small', mail.date ? new Date(mail.date).toLocaleString() : ''));
      button.onclick = () => run(async () => { document.querySelectorAll('.mail-item').forEach(el => el.classList.remove('active')); button.classList.add('active'); await showMail(mail.uid); });
      $('mail-items').append(button);
    }
    if (!result.messages.length && !more) $('mail-items').append(element('p', '没有找到邮件。', 'hint'));
    $('more').hidden = result.messages.length < 20; $('message').textContent = '';
  }
  async function showMail(uid) {
    const mail = await command('mail-read', { folder, uid, uid_validity: validity });
    activeDraft = null; const detail = $('detail'); detail.replaceChildren();
    detail.append(element('span', '邮件内容 · 仅文本', 'eyebrow'), element('h1', mail.subject),
      element('div', `发件人：${names(mail.from)}\n收件人：${names(mail.to)}\n${mail.date ? new Date(mail.date).toLocaleString() : ''}`, 'email-meta'));
    const reply = element('button', '起草回复'); reply.type = 'button'; reply.onclick = () => compose({ to: mail.from.map(a => a.address), subject: 'Re: ' + mail.subject, text: '\n\n—— 原邮件 ——\n' + mail.text.slice(0, 20000) }); detail.append(reply);
    detail.append(element('pre', mail.text || '此邮件没有可用的文字正文，请到网页邮箱查看。', 'email-body'));
    for (const a of mail.attachments || []) detail.append(element('span', `${a.filename || '附件'} · ${a.size} 字节`, 'attachment'));
    if (mail.text_truncated) detail.append(element('p', '正文已截断，请到网页邮箱查看全文。', 'hint'));
  }
  async function showDrafts() {
    listingDrafts = true; state = await command('mail-data'); $('mail-items').replaceChildren(); $('list-title').textContent = '草稿与发送记录'; $('count').textContent = state.drafts.length + ' 封'; $('more').hidden = true;
    for (const d of state.drafts.slice().reverse()) {
      const button = element('button', '', 'mail-item'); button.type = 'button'; button.append(element('b', d.subject), element('small', d.to.join(', ')), element('small', stateNames[d.status] || d.status));
      button.onclick = () => run(() => showDraft(d.id)); $('mail-items').append(button);
    }
  }
  function compose(initial = {}) {
    activeDraft = initial.id || null; attachments = initial.attachments || []; $('message').textContent = '';
    $('detail').replaceChildren($('compose-template').content.cloneNode(true)); const form = $('draft-form');
    for (const key of ['to', 'cc', 'bcc']) form.elements[key].value = (initial[key] || []).join(', ');
    for (const key of ['subject', 'text']) form.elements[key].value = initial[key] || '';
    function renderAttachments() { $('attachment-list').replaceChildren(); for (const a of attachments) { const button = element('button', a.filename + ' ×', 'attachment'); button.type = 'button'; button.onclick = () => { attachments = attachments.filter(x => x.id !== a.id); renderAttachments(); }; $('attachment-list').append(button); } }
    renderAttachments();
    const save = async () => {
      const data = Object.fromEntries(['to', 'cc', 'bcc'].map(key => [key, addresses(form.elements[key].value)]));
      const draft = await command('mail-draft', { ...data, subject: form.elements.subject.value, text: form.elements.text.value, attachment_ids: attachments.map(a => a.id), ...(activeDraft ? { draft_id: activeDraft } : {}) }); activeDraft = draft.id; return draft;
    };
    $('attach').onclick = () => run(async () => { const result = await command('mail-attach'); attachments = attachments.concat(result.attachments); renderAttachments(); });
    $('save-draft').onclick = () => run(async () => { const d = await save(); $('message').textContent = d.reused ? receiptMessage(d) : '草稿已加密保存，尚未发送。'; await showDrafts(); });
    form.onsubmit = event => { event.preventDefault(); run(async () => { const d = await save(); await command('mail-request-send', { draft_id: d.id }); await showDraft(d.id); await showDrafts(); }); };
  }
  async function showDraft(id) {
    activeDraft = id; const draft = await command('mail-draft-read', { draft_id: id });
    let review = null;
    if (draft.status === 'pending_confirmation') review = await command('mail-review', { draft_id: id });
    const detail = $('detail'); detail.replaceChildren();
    detail.append(element('span', stateNames[draft.status] || draft.status, 'status-tag'), element('h1', draft.subject));
    detail.append(element('div', `发件人：${draft.from}\n收件人：${draft.to.join(', ')}\n抄送：${draft.cc.join(', ') || '无'}\n密送：${draft.bcc.join(', ') || '无'}`, 'email-meta'));
    detail.append(element('pre', draft.text, 'email-body'));
    for (const a of draft.attachments) detail.append(element('span', `${a.filename} · ${a.size} 字节`, 'attachment'));
    const actions = element('div', '', 'row');
    if (review) {
      detail.append(element('p', '请核对以上完整邮件。点击「确认发送」后，仅发送这一版内容；修改后需要重新确认。', 'confirmation'));
      const send = element('button', '确认发送', 'primary'); send.type = 'button';
      send.onclick = () => run(async () => { send.disabled = true; try { const result = await command('mail-send-reviewed', { draft_id: id, review_token: review.review_token }); $('message').textContent = receiptMessage(result); await showDraft(id); await showDrafts(); } catch (err) { await showDraft(id); throw err; } }); actions.append(send);
      const cancel = element('button', '取消发送'); cancel.type = 'button'; cancel.onclick = () => run(async () => { await command('mail-cancel', { draft_id: id }); await showDraft(id); await showDrafts(); }); actions.append(cancel);
    }
    if (['draft', 'pending_confirmation', 'cancelled', 'failed_before_send'].includes(draft.status)) {
      const edit = element('button', '编辑草稿'); edit.type = 'button'; edit.onclick = () => compose(draft); actions.append(edit);
      if (draft.status === 'draft') { const request = element('button', '预览并确认发送', 'primary'); request.type = 'button'; request.onclick = () => run(async () => { await command('mail-request-send', { draft_id: id }); await showDraft(id); }); actions.append(request); }
    }
    if (draft.status === 'unknown') { const reconcile = element('button', '只读核对发件箱'); reconcile.type = 'button'; reconcile.onclick = () => run(async () => { const result = await command('mail-reconcile', { draft_id: id }); $('message').textContent = result.reconciliation?.note || receiptMessage(result); await showDraft(id); }); actions.append(reconcile); }
    if (['accepted', 'unknown', 'sent_copy_found'].includes(draft.status)) detail.append(element('p', receiptMessage(draft), 'confirmation'));
    detail.append(actions, element('p', `草稿 ${draft.id} · 版本 ${draft.revision}`, 'hint'));
  }
  $('setup-toggle').onclick = () => { $('setup').hidden = !$('setup').hidden; };
  $('mail-close').onclick = () => run(() => command('mail-close'));
  $('webmail').onclick = () => run(() => command('mail-web', { provider: $('provider').value }));
  $('connect-form').onsubmit = event => { event.preventDefault(); run(async () => { $('connect').disabled = true; $('message').textContent = '正在验证收信和发信授权，不会发送邮件…';
    try { const secret = $('account-secret').value; $('account-secret').value = ''; await command('mail-connect', { provider: $('provider').value, email: $('account-email').value.trim(), name: $('account-name').value.trim(), secret }); $('message').textContent = '邮箱已连接，凭据已加密保存。'; $('setup').hidden = true; await refreshState(); await loadFolders(); await loadMail(); }
    finally { $('connect').disabled = false; } }); };
  $('disconnect').onclick = () => run(async () => { if (!confirm('移除本机保存的邮箱授权？邮件和发送记录会保留。')) return; await command('mail-disconnect'); await refreshState(); });
  $('compose').onclick = () => compose(); $('drafts-tab').onclick = () => run(showDrafts);
  $('folder').onchange = () => run(async () => { folder = $('folder').value; beforeUid = null; query = ''; $('query').value = ''; await loadMail(); });
  $('search-form').onsubmit = event => { event.preventDefault(); query = $('query').value; beforeUid = null; run(() => loadMail()); };
  $('refresh').onclick = () => run(() => listingDrafts ? showDrafts() : loadMail()); $('more').onclick = () => run(() => loadMail(true));
  browserUI.subscribeMail?.(() => run(refreshState));
  run(async () => { await refreshState(); if (state.configured) { await loadFolders(); await loadMail(); } });
document.addEventListener('keydown', event => { if (event.key === 'Escape' && !event.defaultPrevented) { event.preventDefault(); void window.browserUI.command('self-window-close'); } });
})();
