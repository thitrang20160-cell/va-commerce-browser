(() => {
 const $=id=>document.getElementById(id);let en=false,state=null,message='';
 const card=document.createElement('section');card.id='update-settings';card.className='card settings-card';
 const title=document.createElement('h2'),version=document.createElement('p'),row=document.createElement('div');row.className='update-actions';
 const channel=document.createElement('select');channel.id='update-channel';channel.setAttribute('aria-label','Update channel');for(const name of ['stable','beta']){const o=document.createElement('option');o.value=name;channel.append(o);}
 const check=document.createElement('button');check.id='update-check';check.type='button';check.className='btn-outline-sm';
 const feedback=document.createElement('p');feedback.id='update-feedback';feedback.className='muted';feedback.setAttribute('role','status');row.append(channel,check);card.append(title,version,row,feedback);$('settings-pane')?.append(card);
 const badge=document.createElement('button');badge.id='update-ready';badge.type='button';badge.hidden=true;badge.className='update-ready';document.querySelector('.studio-footer')?.append(badge);
 const notice=document.createElement('p');notice.id='update-notice';notice.hidden=true;notice.setAttribute('role','alert');badge.before(notice);
 const labels={product_monitor:['商品巡检','Product monitor'],batch_collection:['批量采集','Batch collection'],sop_autopilot:['SOP 自动驾驶','SOP autopilot'],uncertain_receipts:['未决回执','Uncertain receipts'],dependency_install:['依赖安装','Runtime installation']};
 function render(){title.textContent=en?'Application updates':'应用更新';version.textContent='v'+(state?.version||'1.2.0');channel.options[0].textContent=en?'Stable':'稳定版 Stable';channel.options[1].textContent=en?'Beta':'测试版 Beta';if(state)channel.value=state.channel;check.textContent=en?'Check for updates':'检查更新';
  const phases={idle:['等待检查','Ready to check'],checking:['正在检查更新…','Checking for updates…'],available:['发现新版本','New update available'],downloading:['正在后台下载…','Downloading in the background…'],ready:['更新已下载，等待你重启安装','Downloaded; restart when ready'],installing:['正在重启安装…','Restarting to install…'],error:['检查失败，请稍后重试','Check failed; try again later']};
  feedback.textContent=message||(state?.error?(en?'Update check failed. Try again later.':'更新检查失败，请稍后重试。'):!state?.supported?(en?'No update service is configured for this edition.':'此版本尚未配置更新服务。'):(phases[state?.state]||phases.idle)[en?1:0]);notice.hidden=!message;notice.textContent=message;check.disabled=['checking','downloading','installing'].includes(state?.state);
  badge.hidden=!state?.ready;badge.textContent=en?`Update v${state?.downloaded_version} ready · Restart to install`:`发现新版本 v${state?.downloaded_version} · 点击重启升级`;badge.title=badge.textContent;channel.disabled=state?.state==='installing';}
 async function action(name,args){try{message='';state=await browserUI.command(name,args);render();}catch(e){message=e.message;render();}}
 channel.onchange=()=>action('updater-set-channel',{channel:channel.value});check.onclick=()=>action('updater-check');
 badge.onclick=async()=>{try{const result=await browserUI.command('updater-install');if(!result.ok){message=result.code==='UPDATE_BLOCKED_BUSY'?(en?'Finish these tasks before restarting: ':'以下任务未结束，暂不能重启：')+(result.blockers||[]).map(b=>(labels[b]||['任务状态暂不可确认','Task state unavailable'])[en?1:0]).join('、'):(en?'Unable to install this update; check again.':'暂时无法安装此更新，请重新检查。');render();}else{message=en?'Restarting to install…':'正在重启安装…';render();}}catch(e){message=e.message;render();}};
 browserUI.subscribe(s=>{en=s.locale==='en';render();});browserUI.subscribeUpdater(s=>{state=s;render();});action('updater-status');
})();
