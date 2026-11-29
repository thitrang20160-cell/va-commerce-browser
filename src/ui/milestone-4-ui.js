(() => {
  const button=document.createElement('button');button.id='onboarding-reopen';button.className='btn-outline-sm';button.type='button';button.textContent='60s 引导';button.onclick=()=>browserUI.command('onboarding-open');
  document.querySelector('#settings-pane')?.prepend(button);
  const sample=document.createElement('div');sample.id='sample-notice';sample.hidden=true;document.querySelector('#sop-stepper')?.before(sample);
  browserUI.subscribe(state=>{const en=state.locale==='en';button.textContent=en?'60s guide':'60秒引导';const item=state.sop?.boutique?.items?.find(i=>i.asin===state.sop.boutique.active_asin);sample.hidden=!item?.is_sample;sample.replaceChildren();if(item?.is_sample){sample.append(document.createTextNode(en?'DEMO · Fictional data. Paid actions disabled. ':'脱敏演示 · 非真实数据，禁用付费操作。'));const rm=document.createElement('button');rm.textContent=en?'Remove sample':'移除样板';rm.onclick=()=>browserUI.command('onboarding-remove-sample');sample.append(rm);}});
})();

