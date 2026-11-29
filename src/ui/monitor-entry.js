(() => {
  const $=id=>document.getElementById(id);let state=null,summary={unread:0};
  // The workspace shell moves the mode bar into the discovery-only pane.
  // Keep this entry in the permanent chrome, visible while browsing any pane.
  document.querySelector('header').insertBefore($('monitor-open'),$('quick-find'));
  function render(){const en=state?.locale==='en',n=summary.unread||0;$('monitor-open').textContent=(en?'Monitor':'巡检')+(n?' · '+n:'');$('monitor-open').classList.toggle('has-unread',n>0);$('monitor-open').title=en?'Low-frequency product monitor':'重点商品低频巡检';$('bt-monitor-add').title=en?'Add to monitor':'📡 加入巡检';}
  $('monitor-open').onclick=()=>browserUI.command('monitor-open');
  $('bt-monitor-add').onclick=async()=>{const asin=state?.sop?.boutique?.active_asin;if(!asin)return;try{await browserUI.command('monitor-add',{boutique_asin:asin});await browserUI.command('monitor-open');}catch(e){const box=$('bt-m3-message');if(box)box.textContent=String(e.message).slice(0,180);}};
  browserUI.subscribe(s=>{state=s;render();});browserUI.subscribeMonitor(s=>{summary=s;render();});browserUI.command('monitor-data').then(s=>{summary=s.monitor;render();});
})();
