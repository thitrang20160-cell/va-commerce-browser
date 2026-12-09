(() => {
  const wall=document.createElement('div');wall.id='overview-wall';wall.hidden=true;document.body.append(wall);
  let state,key='',generation=0,rows=[];
  const command=(name,args)=>window.browserUI.command(name,args);
  function layout(value){if(!value?.stage)return;Object.assign(wall.style,{left:value.stage.x+'px',top:value.stage.y+'px',width:value.stage.width+'px',height:value.stage.height+'px'});}
  function render(){
      const en=state.locale==='en';wall.replaceChildren(...rows.map(row=>{
        const card=document.createElement('section');card.className='overview-card';card.dataset.surfaceId=row.id;
        if(row.thumbnail){const image=document.createElement('img');image.src=row.thumbnail;image.alt='';card.append(image);}else{const privacy=document.createElement('div');privacy.className='privacy';privacy.append(window.vaIcon('lock',18),document.createTextNode(en?'Private / no preview':'隐私保护 / 无预览'));card.append(privacy);}
        const title=document.createElement('strong');title.textContent=row.private_view?(en?'Private page':'隐私页面'):row.title||row.type;title.style.setProperty('--preview-color',row.color);
        const status=document.createElement('small'),light=document.createElement('span');light.className='overview-status';light.style.background=row.human_takeover?'#dcaa50':row.owner?'#4f8ef7':'#4d9976';light.setAttribute('aria-hidden','true');status.append(light,document.createTextNode(row.human_takeover?(en?'Human control':'人工接管'):row.owner||row.type));card.append(title,status);
        for(const [name,text]of [['surface-focus',en?'Focus':'聚焦'],['take-over',en?'Take over':'接管'],['surface-detach',en?'Detach':'弹出']]){const button=document.createElement('button');button.type='button';button.textContent=text;button.onclick=()=>command(name,{surface_id:row.id}).catch(()=>{});card.append(button);}return card;
      }));
  }
  async function update(next){
    state=next;const visible=state.stage?.mode==='overview';wall.hidden=!visible;layout(state.chrome_layout);
    if(!visible){key='';generation++;return;}
    const signature=JSON.stringify([state.tabs.map(row=>[row.id,row.title,row.url,row.epoch,row.owner,row.human_takeover]),state.surfaces.map(row=>[row.id,row.updated_at,row.human_takeover]),state.timeline_enabled]);
    if(signature===key){render();return;}key=signature;const token=++generation;
    rows=[];wall.replaceChildren();wall.dataset.loaded='0';
    try{
      const data=await command('overview-data');if(token!==generation)return;
      rows=data.surfaces;render();wall.dataset.loaded='1';
    }catch{if(token===generation)wall.textContent=state.locale==='en'?'Preview unavailable':'暂时无法预览';}
  }
  window.browserUI.subscribe(update);window.browserUI.subscribeLayout?.(layout);
})();
