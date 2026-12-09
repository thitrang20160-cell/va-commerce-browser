(() => {
  'use strict';
  const send = action => window.browserUI.command('self-window-' + action).catch(() => {});
  function init() {
    document.documentElement.classList.add('frameless-window');
    for (const group of document.querySelectorAll('[data-window-controls]')) {
      group.classList.add('va-win-controls');
      for (const [action, icon, label] of [['minimize', 'win-min', '最小化 / Minimize'], ['toggle-maximize', 'win-max', '最大化或还原 / Maximize or restore'], ['close', 'win-close', '关闭 / Close']]) {
        let button = group.querySelector('[data-window-action="' + action + '"]');
        if (!button) { button = document.createElement('button'); group.insertBefore(button, group.querySelector('[data-window-action="close"]')); }
        button.type = 'button'; button.dataset.windowAction = action;
        button.setAttribute('aria-label', label); button.title = label;
        const glyph = window.vaIcon(icon, 13); glyph.setAttribute('stroke-width', '1.5'); button.replaceChildren(glyph);
        button.addEventListener('click', event => { event.preventDefault(); event.stopImmediatePropagation(); send(action); }, true);
      }
    }
    for (const bar of document.querySelectorAll('.va-titlebar-drag')) bar.addEventListener('dblclick', event => {
      if (!event.target.closest('button,input,select,textarea,a,summary,label,[role="tab"],[role="button"],[contenteditable]')) send('toggle-maximize');
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true }); else init();
})();
