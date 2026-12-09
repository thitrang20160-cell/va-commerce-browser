(() => {
  let request;
  function update(value) {
    if (!value) return; request = value;
    const english = value.locale === 'en'; document.documentElement.lang = english ? 'en' : 'zh-CN';
    document.documentElement.dataset.theme = value.theme || 'dark';
    document.getElementById('title').textContent = english ? 'Approve agent action' : '审批 AI 操作';
    document.getElementById('risk').textContent = value.risk_tier;
    document.getElementById('profile').textContent = value.profile.name + ' · ' + value.client;
    document.getElementById('tool').textContent = value.tool;
    document.getElementById('origin').textContent = value.origin;
    document.getElementById('scope').textContent = english ? 'Approval is limited to this profile, agent, tool and origin.' : '授权仅限当前身份、Agent、工具与来源。';
    document.querySelector('main').style.borderColor = value.profile.color;
    const labels = english ? ['Deny','Allow once','Allow 10 min','Take over'] : ['拒绝','仅批准一次','临时授权 10 分钟','接管自己做'];
    document.querySelectorAll('[data-choice]').forEach((button,index) => { button.disabled=false;button.textContent=labels[index]; });
  }
  function decide(choice) {
    if (!request) return;
    document.querySelectorAll('button').forEach(button=>button.disabled=true);
    window.browserUI.command('overlay-decide',{request_id:request.request_id,choice}).catch(()=>{});
  }
  document.querySelectorAll('[data-choice]').forEach(button=>button.onclick=()=>decide(button.dataset.choice));
  document.addEventListener('keydown',event=>{if(event.key==='Escape')decide('deny');});
  window.browserUI.subscribe(update);window.browserUI.command('overlay-data').then(update).catch(()=>{});
})();
