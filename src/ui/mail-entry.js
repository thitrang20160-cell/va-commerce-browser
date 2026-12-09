(() => {
  const button = document.createElement('button');
  button.type = 'button'; button.id = 'mail-open'; button.className = 'rail-button';
  const glyph = document.createElement('span'); glyph.append(window.vaIcon('mail', 18)); glyph.setAttribute('aria-hidden', 'true');
  const label = document.createElement('span'); label.textContent = '邮箱'; button.append(glyph, label);
  (document.querySelector('.rail-main') || document.querySelector('.top-utils')).append(button);
  button.onclick = () => browserUI.command('mail-open');
  browserUI.subscribe(s => { label.textContent = s.locale === 'en' ? 'Mail' : '邮箱'; button.title = s.locale === 'en' ? 'Mail · human confirmation before sending' : '邮箱 · 发信需你确认'; });
})();
