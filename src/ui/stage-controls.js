(() => {
  const host=document.createElement('div');host.id='stage-controls';host.setAttribute('role','toolbar');
  const surfaces=document.createElement('select'),modes=document.createElement('select');
  const buttons={};
  for(const [key,icon] of [['detach','popout'],['reclaim','reclaim'],['takeover','hand'],['timeline','clock'],['record','record'],['close','close']]){
    const button=document.createElement('button');button.type='button';button.append(window.vaIcon(icon,14));button.dataset.action=key;buttons[key]=button;
  }
  buttons.timeline.id='timeline-toggle';host.append(surfaces,modes,...Object.values(buttons));document.body.append(host);
  const banner=document.createElement('div');banner.id='verification-banner';banner.hidden=true;document.body.append(banner);
  let state;
  const command=async(name,args={})=>{try{return await window.browserUI.command(name,args);}catch(error){const box=document.getElementById('error');box.textContent=error.message;box.hidden=false;}};
  const selected=()=>surfaces.value||state?.stage?.slot_ids[0]||state?.active;
  modes.onchange=()=>command('stage-layout',{mode:modes.value});
  surfaces.onchange=()=>command('surface-focus',{surface_id:surfaces.value});
  buttons.detach.onclick=()=>command('surface-detach',{surface_id:selected()});
  buttons.reclaim.onclick=()=>command('surface-reclaim',{surface_id:state?.stage?.detached_ids[0]});
  buttons.takeover.onclick=()=>{const row=state?.tabs.find(row=>row.id===selected())||state?.surfaces.find(row=>row.id===selected());command(row?.human_takeover?'hand-back':'take-over',{surface_id:selected()});};
  buttons.timeline.onclick=()=>window.openVisualTimeline?.();
  buttons.record.onclick=()=>command('timeline-enabled',{enabled:state?.timeline_enabled===false});
  buttons.close.onclick=()=>command('surface-close',{surface_id:selected()});
  function layout(value){if(!value?.stage)return;host.style.left=value.stage.x+'px';host.style.top=value.top+'px';host.style.width=value.stage.width+'px';banner.style.left=value.stage.x+'px';banner.style.top=(value.top+34)+'px';banner.style.width=value.stage.width+'px';}
  function update(next){
    state=next;if(!state.stage)return;layout(state.chrome_layout);
    const en=state.locale==='en',labels=en?['Single','Side by side','Stacked','Grid','Overview']:['单屏','左右分屏','上下分屏','四宫格','缩略图墙'];
    modes.replaceChildren(...['single','split-h','split-v','grid','overview'].map((mode,index)=>{const option=document.createElement('option');option.value=mode;option.textContent=labels[index];return option;}));modes.value=state.stage.mode;
    modes.setAttribute('aria-label',en?'Stage layout':'舞台布局');
    const previous=surfaces.value,active=state.stage.slot_ids[0];
    surfaces.replaceChildren(...state.surfaces.map(row=>{const option=document.createElement('option');option.value=row.id;option.textContent=(state.tabs.find(t=>t.id===row.id)?.title||row.title||row.type).slice(0,70);return option;}));
    surfaces.value=state.surfaces.some(row=>row.id===previous&&state.stage.slot_ids.includes(previous))?previous:active;
    surfaces.setAttribute('aria-label',en?'Current surface':'当前表面');
    const row=state.tabs.find(row=>row.id===selected())||state.surfaces.find(row=>row.id===selected());
    const tips=en?{detach:'Detach current surface',reclaim:'Reclaim a detached surface',takeover:row?.human_takeover?'Hand back to agent':'Take over',timeline:'Visual timeline',record:state.timeline_enabled?'Pause visual recording':'Enable visual recording',close:'Close current surface'}:{detach:'弹出当前表面',reclaim:'收回独立窗口',takeover:row?.human_takeover?'交回 Agent':'接管自己做',timeline:'视觉时间轴',record:state.timeline_enabled?'暂停视觉录制':'开启视觉录制',close:'关闭当前表面'};
    for(const [key,button]of Object.entries(buttons)){button.title=tips[key];button.setAttribute('aria-label',tips[key]);}
    buttons.takeover.replaceChildren(window.vaIcon(row?.human_takeover?'refresh':'hand',14));buttons.takeover.setAttribute('aria-pressed',String(Boolean(row?.human_takeover)));
    buttons.record.setAttribute('aria-pressed',String(state.timeline_enabled!==false));buttons.reclaim.hidden=!state.stage.detached_ids.length;
    banner.replaceChildren();banner.hidden=!state.pending_verifications?.length&&!state.pending_approval;
    if(state.pending_approval){const text=document.createElement('span'),button=document.createElement('button');text.textContent=en?'Waiting for approval':'等待人工审批';button.textContent=en?'Review':'查看';button.onclick=()=>command('approval-focus');banner.append(text,button);}
    else if(!banner.hidden){const value=state.pending_verifications[0],text=document.createElement('span'),button=document.createElement('button');text.textContent=en?'Human verification needed':'需要人工验证';button.textContent=en?'Done · hand back':'完成后交回 Agent';button.onclick=()=>command('hand-back',{tab_id:value.tab_id});banner.append(text,button);}
  }
  window.browserUI.subscribe(update);window.browserUI.subscribeLayout?.(layout);
})();
