(() => {
  'use strict';
  const anchors = Object.freeze(['rail_panel', 'toolbar_badge', 'context_menu', 'record_action', 'workspace_widget', 'detached_window']);
  const messages = new Set(['va.slot.ready', 'va.slot.action', 'va.slot.resize']);
  const csp = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; connect-src 'none'; frame-src 'none'; base-uri 'none'; form-action 'none'";
  function safeJson(value, depth = 0) {
    if (depth > 16) return false;
    if (value === null || typeof value === 'string' || typeof value === 'boolean') return true;
    if (typeof value === 'number') return Number.isFinite(value);
    if (Array.isArray(value)) return value.length <= 1000 && value.every(v => safeJson(v, depth + 1));
    return value && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype &&
      Object.entries(value).every(([k, v]) => !['__proto__', 'constructor', 'prototype'].includes(k) && safeJson(v, depth + 1));
  }
  function renderSlotDescriptors(anchor, { modules = [], profile, recordType, locale = 'en' } = {}) {
    if (!anchors.includes(anchor)) throw Error('SLOT_ANCHOR_INVALID');
    const enabled = profile?.policy?.enabled_modules;
    return modules.filter(m => m.enabled !== false && m.profile_enabled !== false && (!Array.isArray(enabled) || enabled.includes(m.id)))
      .flatMap(m => (m.ui_slots || []).filter(s => s.anchor === anchor && (!s.record_type || s.record_type === recordType))
        .map((s, index) => ({ moduleId: m.id, slotId: s.id || `${anchor}-${index}`, anchor,
          label: (locale === 'en' ? s.label_en || m.name_en : s.label || m.name) || s.label || m.name,
          entry: s.entry, recordType: s.record_type || null })));
  }
  function mountSandboxedSlot(container, { moduleId, slotId, html, context = {}, onMessage = () => {} }) {
    if (typeof html !== 'string' || html.length > 262144 || !safeJson(context)) throw Error('SLOT_CONTENT_INVALID');
    // Only inline bundle content and inline images; no navigation-bearing elements.
    const parsed = new DOMParser().parseFromString(html, 'text/html');
    if (parsed.querySelector('base,meta,iframe,frame,object,embed,form,link')) throw Error('SLOT_CONTENT_INVALID');
    for (const node of parsed.querySelectorAll('*')) for (const attr of [...node.attributes]) {
      if (/^on/i.test(attr.name)) throw Error('SLOT_CONTENT_INVALID');
      if (['href', 'src', 'action', 'formaction', 'srcset', 'xlink:href'].includes(attr.name.toLowerCase()) &&
          !(node.tagName === 'IMG' && attr.name === 'src' && /^data:image\/(?:png|jpeg|webp|gif);base64,[a-zA-Z0-9+/=]+$/.test(attr.value))) throw Error('SLOT_URL_DENIED');
    }
    const nonce = /'nonce-([^']+)'/.exec(document.querySelector('meta[http-equiv="Content-Security-Policy"]')?.content || '')?.[1];
    if (!nonce) throw Error('SLOT_POLICY_UNAVAILABLE');
    for (const node of parsed.querySelectorAll('script,style')) node.setAttribute('nonce', nonce);
    let styleIndex = 0;
    for (const node of parsed.querySelectorAll('[style]')) {
      const id = `va-slot-style-${styleIndex++}`, style = parsed.createElement('style'); style.setAttribute('nonce', nonce);
      style.textContent = `.${id}{${node.getAttribute('style')}}`; node.classList.add(id); node.removeAttribute('style'); parsed.body.append(style);
    }
    const frame = document.createElement('iframe'); frame.className = 'va-slot-frame';
    frame.setAttribute('sandbox', 'allow-scripts'); frame.setAttribute('referrerpolicy', 'no-referrer');
    frame.setAttribute('title', `${moduleId} · ${slotId}`);
    const receive = event => {
      if (event.source !== frame.contentWindow || !safeJson(event.data) || !messages.has(event.data?.type)) return;
      const encoded = JSON.stringify(event.data);
      if (new TextEncoder().encode(encoded).length > 32768) return;
      if (event.data.type === 'va.slot.resize') {
        if (!Number.isFinite(event.data.height) || event.data.height < 40 || event.data.height > 1200) return;
        frame.height = String(Math.round(event.data.height));
      }
      if (event.data.type === 'va.slot.ready') frame.contentWindow.postMessage({ type: 'va.slot.context', context: JSON.parse(JSON.stringify(context)) }, '*');
      try { const result = onMessage(JSON.parse(encoded), { moduleId, slotId }); result?.catch?.(() => {}); } catch {}
    };
    window.addEventListener('message', receive);
    frame.srcdoc = `<!doctype html><meta http-equiv="Content-Security-Policy" content="${csp}"><meta name="referrer" content="no-referrer">${parsed.head.innerHTML}${parsed.body.innerHTML}`;
    container.append(frame);
    return { iframe: frame, dispose() { window.removeEventListener('message', receive); frame.remove(); } };
  }
  window.VaMoonSlotHost = Object.freeze({ anchors, renderSlotDescriptors, mountSandboxedSlot });
})();
