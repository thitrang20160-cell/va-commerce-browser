(() => {
  const button = document.createElement('button');
  button.id = 'deck-open'; button.type = 'button'; button.className = 'rail-button';
  const glyph = document.createElement('span'), label = document.createElement('span'), badge = document.createElement('small');
  glyph.append(window.vaIcon('deck', 18)); glyph.setAttribute('aria-hidden', 'true');
  badge.hidden = true; button.append(glyph, label, badge);
  (document.querySelector('.rail-main') || document.querySelector('.top-utils')).append(button);
  button.addEventListener('click', () => browserUI.command('deck-open'));
  browserUI.subscribe(s => {
    label.textContent = s.locale === 'en' ? 'Deck' : '统筹台'; button.title = s.locale === 'en' ? 'Command Deck · review and coordinate' : '统筹台 · 分拣与审批';
    const count = (s.deck_badge?.p0 || 0) + (s.deck_badge?.pending_drafts || 0);
    badge.hidden = !count; badge.textContent = count > 99 ? '99+' : String(count);
  });
})();
