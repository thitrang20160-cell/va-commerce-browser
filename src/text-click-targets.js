// Runs in the page. Reads visible DOM affordances only (including open Shadow DOM);
// it never invokes handlers and never reads input values, framework state, storage,
// credentials, or cookies.
export function visibleTextClickTargets(nameFilter = '', maxTargets = 80) {
  const filter = String(nameFilter || '').toLowerCase();
  const native = 'button,a[href],input,textarea,select,[role="button"],[role="link"],' +
    '[role="checkbox"],[role="radio"],[role="switch"],[role="tab"],[role="menuitem"]';
  const selector = 'span,div,li,a,label,summary,article,[role="option"],[role="listitem"],[tabindex]:not([tabindex="-1"])';
  const skipTags = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'SVG', 'HEAD', 'META', 'LINK', 'TITLE']);
  const formTags = new Set(['INPUT', 'TEXTAREA', 'SELECT']);
  const isCandidateTag = el => el.matches(selector) || (el.tagName && el.tagName.includes('-'));
  const parentOf = el => {
    if (!el) return null;
    if (el.assignedSlot) return el.assignedSlot;
    if (el.parentElement) return el.parentElement;
    const root = el.getRootNode?.();
    return typeof ShadowRoot !== 'undefined' && root instanceof ShadowRoot ? root.host : null;
  };
  const visualParentOf = el => {
    let cur = parentOf(el);
    while (cur && (cur.tagName === 'SLOT' || getComputedStyle(cur).display === 'contents')) {
      cur = parentOf(cur);
    }
    return cur;
  };
  const closestComposed = (el, sel) => {
    for (let cur = el; cur; cur = parentOf(cur)) {
      if (cur.nodeType === 1 && cur.matches?.(sel)) return cur;
    }
    return null;
  };
  const containsComposed = (anc, node) => {
    for (let cur = node; cur; cur = parentOf(cur)) {
      if (cur === anc) return true;
    }
    return false;
  };
  const isHiddenStyle = el => {
    const s = getComputedStyle(el);
    return s.display === 'none' || s.visibility === 'hidden' || s.visibility === 'collapse' || Number(s.opacity) === 0;
  };
  const hasNativeDescendant = rootEl => {
    const stack = [];
    const seen = new Set([rootEl]);
    const pushChildren = node => {
      if (node.tagName === 'SLOT' && typeof node.assignedElements === 'function') {
        const assigned = node.assignedElements({ flatten: true });
        for (const ch of assigned.length ? assigned : node.children) {
          if (!seen.has(ch)) { seen.add(ch); stack.push(ch); }
        }
        return;
      }
      if (node.shadowRoot) {
        for (const ch of node.shadowRoot.children) {
          if (!seen.has(ch)) { seen.add(ch); stack.push(ch); }
        }
      }
      for (const ch of node.children || []) {
        if (!seen.has(ch)) { seen.add(ch); stack.push(ch); }
      }
    };
    pushChildren(rootEl);
    let steps = 0;
    while (stack.length && steps < 250) {
      const cur = stack.pop();
      steps++;
      if (!cur || cur.nodeType !== 1 || skipTags.has(cur.tagName)) continue;
      if (cur.matches?.(native)) return true;
      pushChildren(cur);
    }
    return false;
  };
  const hasNestedShadow = rootEl => {
    if (rootEl.shadowRoot) return true;
    const stack = Array.from(rootEl.children || []);
    let steps = 0;
    while (stack.length && steps < 200) {
      const cur = stack.pop();
      steps++;
      if (!cur || cur.nodeType !== 1 || skipTags.has(cur.tagName)) continue;
      if (cur.shadowRoot) return true;
      for (const ch of cur.children || []) stack.push(ch);
    }
    return false;
  };
  const composedText = rootEl => {
    const parts = [];
    const seen = new Set();
    let steps = 0;
    const visit = node => {
      if (!node || steps >= 400 || seen.has(node)) return;
      seen.add(node);
      steps++;
      if (node.nodeType === 3) {
        const txt = (node.nodeValue || '').replace(/\s+/g, ' ').trim();
        if (txt) parts.push(txt);
        return;
      }
      if (node.nodeType !== 1) return;
      if (skipTags.has(node.tagName) || formTags.has(node.tagName)) return;
      if (node.getAttribute('aria-hidden') === 'true' || node.hasAttribute('inert')) return;
      if (node !== rootEl && node.tagName !== 'SLOT' && isHiddenStyle(node)) return;
      if (node.tagName === 'SLOT' && typeof node.assignedNodes === 'function') {
        const assigned = node.assignedNodes({ flatten: true });
        for (const ch of assigned.length ? assigned : node.childNodes) visit(ch);
        return;
      }
      if (node.shadowRoot) {
        for (const ch of node.shadowRoot.childNodes) visit(ch);
        return;
      }
      for (const ch of node.childNodes) visit(ch);
    };
    visit(rootEl);
    return parts.join(' ').replace(/\s+/g, ' ').trim();
  };
  const labelOf = el => {
    const aria = el.getAttribute('aria-label');
    if (aria && aria.trim()) return aria.replace(/\s+/g, ' ').trim();
    if (!hasNestedShadow(el)) return (el.innerText || '').replace(/\s+/g, ' ').trim();
    return composedText(el);
  };
  const isCompactEligible = el => {
    if (!el || el === document.body || el === document.documentElement) return false;
    if (el.tagName === 'UL' || el.tagName === 'OL' || el.tagName === 'NAV' || el.tagName === 'MENU') return false;
    if (!isCandidateTag(el)) return false;
    if (closestComposed(el, native) || hasNativeDescendant(el)) return false;
    const text = labelOf(el);
    return Boolean(text && text.length <= 200);
  };
  const isElementVisible = el => {
    if (typeof el.checkVisibility === 'function') {
      return el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
    }
    return !isHiddenStyle(el);
  };
  const targets = [];
  const start = document.body || document.documentElement;
  if (!start) return targets;
  const stack = [start];
  const visited = new Set();
  let scanned = 0;
  while (stack.length && scanned < 4000) {
    const element = stack.pop();
    if (!element || element.nodeType !== 1 || visited.has(element)) continue;
    visited.add(element);
    if (skipTags.has(element.tagName)) continue;
    if (element.getAttribute('aria-hidden') === 'true' || element.hasAttribute('inert')) continue;
    const style = getComputedStyle(element);
    if (style.display === 'none' || Number(style.opacity) === 0) continue;
    scanned++;
    // Push light DOM children first, then open shadowRoot children so shadow tree
    // is visited in flat visual pre-order before slotted light children.
    const lightChildren = element.children || [];
    for (let i = lightChildren.length - 1; i >= 0; i--) stack.push(lightChildren[i]);
    if (element.shadowRoot) {
      const shadowChildren = element.shadowRoot.children || [];
      for (let i = shadowChildren.length - 1; i >= 0; i--) stack.push(shadowChildren[i]);
    }
    if (element === document.body || element === document.documentElement) continue;
    if (!isCandidateTag(element)) continue;
    if (closestComposed(element, native) || hasNativeDescendant(element)) continue;
    if (closestComposed(element, '[aria-hidden="true"],[inert]')) continue;
    if (!isElementVisible(element) || !element.getClientRects().length) continue;
    const rect = element.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1 || style.pointerEvents === 'none') continue;
    const handler = typeof element.onclick === 'function' || element.hasAttribute('onclick');
    const role = (element.getAttribute('role') || '').toLowerCase();
    const semanticOption = role === 'option' ||
      element.hasAttribute('aria-selected') ||
      element.hasAttribute('data-selected');
    const focusableCard = element.hasAttribute('tabindex') && element.tabIndex >= 0;
    const parent = visualParentOf(element);
    const parentHasPointer = Boolean(parent && getComputedStyle(parent).cursor === 'pointer');
    const pointerBoundary = style.cursor === 'pointer' &&
      (!parentHasPointer || !isCompactEligible(parent));
    if (!handler && !semanticOption && !focusableCard && !pointerBoundary) continue;
    const name = labelOf(element);
    if (!name || name.length > 200 || (filter && !name.toLowerCase().includes(filter))) continue;
    if (targets.some(existing => containsComposed(existing, element) || containsComposed(element, existing))) continue;
    targets.push(element);
    if (targets.length >= maxTargets) break;
  }
  return targets;
}

// Finds bounded compact card/row candidates (light DOM + open Shadow DOM) that lack
// explicit pointer/ARIA/onclick affordances, for read-only CDP click-listener inspection.
export function visibleListenerClickCandidates(nameFilter = '', maxCandidates = 48) {
  const filter = String(nameFilter || '').toLowerCase();
  const native = 'button,a[href],input,textarea,select,[role="button"],[role="link"],' +
    '[role="checkbox"],[role="radio"],[role="switch"],[role="tab"],[role="menuitem"]';
  const selector = 'div,li,article,summary,span,[role="listitem"]';
  const skipTags = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'SVG', 'HEAD', 'META', 'LINK', 'TITLE']);
  const formTags = new Set(['INPUT', 'TEXTAREA', 'SELECT']);
  const isCandidateTag = el => el.matches(selector) || (el.tagName && el.tagName.includes('-'));
  const parentOf = el => {
    if (!el) return null;
    if (el.assignedSlot) return el.assignedSlot;
    if (el.parentElement) return el.parentElement;
    const root = el.getRootNode?.();
    return typeof ShadowRoot !== 'undefined' && root instanceof ShadowRoot ? root.host : null;
  };
  const closestComposed = (el, sel) => {
    for (let cur = el; cur; cur = parentOf(cur)) {
      if (cur.nodeType === 1 && cur.matches?.(sel)) return cur;
    }
    return null;
  };
  const isHiddenStyle = el => {
    const s = getComputedStyle(el);
    return s.display === 'none' || s.visibility === 'hidden' || s.visibility === 'collapse' || Number(s.opacity) === 0;
  };
  const hasNativeDescendant = rootEl => {
    const stack = [];
    const seen = new Set([rootEl]);
    const pushChildren = node => {
      if (node.tagName === 'SLOT' && typeof node.assignedElements === 'function') {
        const assigned = node.assignedElements({ flatten: true });
        for (const ch of assigned.length ? assigned : node.children) {
          if (!seen.has(ch)) { seen.add(ch); stack.push(ch); }
        }
        return;
      }
      if (node.shadowRoot) {
        for (const ch of node.shadowRoot.children) {
          if (!seen.has(ch)) { seen.add(ch); stack.push(ch); }
        }
      }
      for (const ch of node.children || []) {
        if (!seen.has(ch)) { seen.add(ch); stack.push(ch); }
      }
    };
    pushChildren(rootEl);
    let steps = 0;
    while (stack.length && steps < 200) {
      const cur = stack.pop();
      steps++;
      if (!cur || cur.nodeType !== 1 || skipTags.has(cur.tagName)) continue;
      if (cur.matches?.(native)) return true;
      pushChildren(cur);
    }
    return false;
  };
  const hasNestedShadow = rootEl => {
    if (rootEl.shadowRoot) return true;
    const stack = Array.from(rootEl.children || []);
    let steps = 0;
    while (stack.length && steps < 200) {
      const cur = stack.pop();
      steps++;
      if (!cur || cur.nodeType !== 1 || skipTags.has(cur.tagName)) continue;
      if (cur.shadowRoot) return true;
      for (const ch of cur.children || []) stack.push(ch);
    }
    return false;
  };
  const composedText = rootEl => {
    const parts = [];
    const seen = new Set();
    let steps = 0;
    const visit = node => {
      if (!node || steps >= 300 || seen.has(node)) return;
      seen.add(node);
      steps++;
      if (node.nodeType === 3) {
        const txt = (node.nodeValue || '').replace(/\s+/g, ' ').trim();
        if (txt) parts.push(txt);
        return;
      }
      if (node.nodeType !== 1) return;
      if (skipTags.has(node.tagName) || formTags.has(node.tagName)) return;
      if (node.getAttribute('aria-hidden') === 'true' || node.hasAttribute('inert')) return;
      if (node !== rootEl && node.tagName !== 'SLOT' && isHiddenStyle(node)) return;
      if (node.tagName === 'SLOT' && typeof node.assignedNodes === 'function') {
        const assigned = node.assignedNodes({ flatten: true });
        for (const ch of assigned.length ? assigned : node.childNodes) visit(ch);
        return;
      }
      if (node.shadowRoot) {
        for (const ch of node.shadowRoot.childNodes) visit(ch);
        return;
      }
      for (const ch of node.childNodes) visit(ch);
    };
    visit(rootEl);
    return parts.join(' ').replace(/\s+/g, ' ').trim();
  };
  const labelOf = el => {
    const aria = el.getAttribute('aria-label');
    if (aria && aria.trim()) return aria.replace(/\s+/g, ' ').trim();
    if (!hasNestedShadow(el)) return (el.innerText || '').replace(/\s+/g, ' ').trim();
    return composedText(el);
  };
  const vpArea = Math.max(1, (window.innerWidth || 1280) * (window.innerHeight || 720));
  const candidates = [];
  const start = document.body || document.documentElement;
  if (!start) return candidates;
  const stack = [start];
  const visited = new Set();
  let scanned = 0;
  while (stack.length && scanned < 2500) {
    const element = stack.pop();
    if (!element || element.nodeType !== 1 || visited.has(element)) continue;
    visited.add(element);
    if (skipTags.has(element.tagName)) continue;
    if (element.getAttribute('aria-hidden') === 'true' || element.hasAttribute('inert')) continue;
    const style = getComputedStyle(element);
    if (style.display === 'none' || Number(style.opacity) === 0) continue;
    scanned++;
    const lightChildren = element.children || [];
    for (let i = lightChildren.length - 1; i >= 0; i--) stack.push(lightChildren[i]);
    if (element.shadowRoot) {
      const shadowChildren = element.shadowRoot.children || [];
      for (let i = shadowChildren.length - 1; i >= 0; i--) stack.push(shadowChildren[i]);
    }
    if (element === document.body || element === document.documentElement) continue;
    if (!isCandidateTag(element)) continue;
    if (closestComposed(element, native) || hasNativeDescendant(element)) continue;
    if (closestComposed(element, '[aria-hidden="true"],[inert]')) continue;
    if (typeof element.checkVisibility === 'function' &&
        !element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) continue;
    if (!element.getClientRects().length) continue;
    const rect = element.getBoundingClientRect();
    if (rect.width < 20 || rect.height < 18 || rect.height > 320 || style.pointerEvents === 'none') continue;
    if ((rect.width * rect.height) / vpArea > 0.85) continue;
    // Skip nodes already handled by primary affordance discovery.
    const role = (element.getAttribute('role') || '').toLowerCase();
    if (style.cursor === 'pointer' || typeof element.onclick === 'function' ||
        element.hasAttribute('onclick') || role === 'option' ||
        element.hasAttribute('aria-selected') || element.hasAttribute('data-selected') ||
        (element.hasAttribute('tabindex') && element.tabIndex >= 0)) continue;
    const name = labelOf(element);
    if (!name || name.length > 200 || (filter && !name.toLowerCase().includes(filter))) continue;
    candidates.push(element);
    if (candidates.length >= maxCandidates) break;
  }
  return candidates;
}

export function describeTextClickTarget() {
  const skipTags = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'SVG', 'HEAD', 'META', 'LINK', 'TITLE']);
  const formTags = new Set(['INPUT', 'TEXTAREA', 'SELECT']);
  const parentOf = el => {
    if (!el) return null;
    if (el.assignedSlot) return el.assignedSlot;
    if (el.parentElement) return el.parentElement;
    const root = el.getRootNode?.();
    return typeof ShadowRoot !== 'undefined' && root instanceof ShadowRoot ? root.host : null;
  };
  const closestComposed = (el, sel) => {
    for (let cur = el; cur; cur = parentOf(cur)) {
      if (cur.nodeType === 1 && cur.matches?.(sel)) return cur;
    }
    return null;
  };
  const hasNestedShadow = rootEl => {
    if (rootEl.shadowRoot) return true;
    const stack = Array.from(rootEl.children || []);
    let steps = 0;
    while (stack.length && steps < 200) {
      const cur = stack.pop();
      steps++;
      if (!cur || cur.nodeType !== 1 || skipTags.has(cur.tagName)) continue;
      if (cur.shadowRoot) return true;
      for (const ch of cur.children || []) stack.push(ch);
    }
    return false;
  };
  const aria = this.getAttribute?.('aria-label');
  let name = aria && aria.trim() ? aria.replace(/\s+/g, ' ').trim() : '';
  if (!name) {
    if (!hasNestedShadow(this)) {
      name = (this.innerText || '').replace(/\s+/g, ' ').trim();
    } else {
      const parts = [];
      const seen = new Set();
      let steps = 0;
      const visit = node => {
        if (!node || steps >= 400 || seen.has(node)) return;
        seen.add(node);
        steps++;
        if (node.nodeType === 3) {
          const txt = (node.nodeValue || '').replace(/\s+/g, ' ').trim();
          if (txt) parts.push(txt);
          return;
        }
        if (node.nodeType !== 1) return;
        if (skipTags.has(node.tagName) || formTags.has(node.tagName)) return;
        if (node.getAttribute('aria-hidden') === 'true' || node.hasAttribute('inert')) return;
        if (node !== this && node.tagName !== 'SLOT') {
          const s = getComputedStyle(node);
          if (s.display === 'none' || s.visibility === 'hidden' || s.visibility === 'collapse' || Number(s.opacity) === 0) return;
        }
        if (node.tagName === 'SLOT' && typeof node.assignedNodes === 'function') {
          const assigned = node.assignedNodes({ flatten: true });
          for (const ch of assigned.length ? assigned : node.childNodes) visit(ch);
          return;
        }
        if (node.shadowRoot) {
          for (const ch of node.shadowRoot.childNodes) visit(ch);
          return;
        }
        for (const ch of node.childNodes) visit(ch);
      };
      visit(this);
      name = parts.join(' ').replace(/\s+/g, ' ').trim();
    }
  }
  return {
    name: name.slice(0, 200),
    disabled: Boolean(this.disabled || this.hasAttribute?.('disabled') || closestComposed(this, '[aria-disabled="true"],[inert]')),
  };
}
