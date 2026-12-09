(() => {
  const pane=document.createElement('section');pane.id='timeline-pane';pane.hidden=true;
  const heading=document.createElement('h2'),actions=document.createElement('div'),clear=document.createElement('button'),list=document.createElement('div');
  actions.className='timeline-actions';clear.type='button';actions.append(clear);pane.append(heading,actions,list);document.querySelector('.studio-body').append(pane);
  let state,key='',pending=false;
  clear.onclick=()=>window.browserUI.command('timeline-clear');
  async function update(next){
    state=next;if(pane.hidden)return;
    const en=state.locale==='en';heading.textContent=en?'Visual timeline · last 50 steps':'视觉时间轴 · 最近 50 步';clear.textContent=en?'Clear':'清空';
    const signature=JSON.stringify([state.timeline_version,state.locale]);if(signature===key||pending)return;pending=true;
    try{
      const data=await window.browserUI.command('timeline-data');key=signature;list.replaceChildren(...data.timeline.slice().reverse().map(row=>{
        const card=document.createElement('section');card.className='timeline-entry';const title=document.createElement('strong'),detail=document.createElement('small');
        const profile=data.profiles.find(p=>p.id===row.profile_id);title.textContent=row.tool;title.style.borderLeft='4px solid '+(profile?.color||'#4f8ef7');title.style.paddingLeft='7px';
        detail.textContent=[profile?.name||row.profile_id,row.risk_tier,row.duration_ms+' ms'].join(' · ');card.append(title,detail);
        if(row.skipped_reason){const reason=document.createElement('p');reason.className='timeline-skip';reason.textContent=(en?'Preview skipped: ':'已跳过截图：')+row.skipped_reason;card.append(reason);}
        else {const images=document.createElement('div');images.className='timeline-images';for(const [field,label]of [['before_thumb',en?'Before':'操作前'],['after_thumb',en?'After':'操作后']])if(row[field]){const img=document.createElement('img');img.src=row[field];img.alt=label;images.append(img);}card.append(images);}return card;
      }));if(!data.timeline.length)list.textContent=en?'No recorded steps yet.':'暂无操作记录。';
    }catch{key=signature;list.textContent=en?'Timeline unavailable':'暂时无法读取时间轴';}finally{pending=false;if(JSON.stringify([state.timeline_version,state.locale])!==key)void update(state);}
  }
  window.openVisualTimeline=()=>{window.switchStudio?.('timeline');if(state)void update(state);};
  window.browserUI.subscribe(update);
})();
