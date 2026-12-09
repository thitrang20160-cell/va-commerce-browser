(() => {
 const $=id=>document.getElementById(id);let step=0,en=false,data={},environment=null,busy=false;
 const words={zh:['欢迎使用你的选品工作台','60 秒，选好工作方式即可开始。','精品开发','铺货快上','环境自检','体验样板','跳过，稍后再说','上一步','继续','完成，开始使用'],en:['Your commerce workspace','Get started in 60 seconds. Choose how you work.','Boutique development','Fast distribution','Environment check','Try a sample','Skip for now','Back','Continue','Finish & start']};
 const command=(n,a)=>browserUI.command(n,a);
 function render(){const t=words[en?'en':'zh'];document.documentElement.lang=en?'en':'zh-CN';$('eyebrow').textContent='GET STARTED · 60s';$('title').textContent=t[0];$('intro').textContent=t[1];$('skip').textContent=t[6];$('back').textContent=t[7];$('back').disabled=step===0;$('next').textContent=t[step===2?9:8];$('next').disabled=busy;
  $('steps').replaceChildren(...[t[2]+' / '+t[3],t[4],t[5]].map((s,i)=>{const b=document.createElement('button');b.textContent=`${i+1} · ${s}`;b.className=i===step?'active':'';b.onclick=()=>go(i);return b;}));
  ['mode-step','environment-step','sample-step'].forEach((id,i)=>$(id).hidden=i!==step);
  $('boutique').textContent='💎 '+t[2];$('distribution').textContent='⚡ '+t[3];for(const m of ['boutique','distribution'])$(m).classList.toggle('selected',data.mode===m);
  $('open-mcp').textContent=en?'AI clients & MCP':'AI 客户端 / MCP';$('open-deps').textContent=en?'Local runtimes':'本地运行环境';$('consent-note').textContent=en?'Read-only checks. Nothing is installed until you explicitly approve.':'本步骤只读检查；安装依赖仍需你单独明确同意。';
  const rows=environment?[...(environment.portal_status?[{name:en?'ERP session':'塞星会话',value:environment.portal_status==='connected'?(en?'Connected':'已连接'):(en?'Sign-in needed':'需登录')}]:[]),{name:en?'Configured AI clients':'已配置 AI 客户端',value:String(environment.configured_clients)},...environment.dependencies.map(d=>({name:en?d.name_en:d.name,value:d.installed?(en?'Ready':'就绪'):(en?'Optional · not installed':'可选 · 未安装')}))]:[{name:en?'Checking local environment…':'正在检查本地环境…',value:''}];
  $('environment').replaceChildren(...rows.map(r=>{const d=document.createElement('div');d.className='check-row';const s=document.createElement('span'),v=document.createElement('small');s.textContent=r.name;v.textContent=r.value;d.append(s,v);return d;}));
  $('sample-title').textContent=en?'Explore all six steps':'体验完整六步工作台';$('sample-desc').textContent=en?'Fictional, de-identified example. Compliance remains unverified; paid actions are disabled. Your real projects stay intact.':'脱敏虚构示例；合规仍为未查成，禁用付费操作。不会覆盖已有真实立项。';
  $('sample-steps').replaceChildren(...(en?['Product','Market intelligence','IP review','CAD draft','Sourcing & profit','Project brief']:['商品','市场分析','侵权核查','模型草稿','寻源与利润','立项包']).map(s=>{const li=document.createElement('li');li.textContent=s;return li;}));
  $('load-sample').textContent=en?'Load one sample':'加载 1 个样板品';$('remove-sample').textContent=en?'Remove sample':'移除样板品';$('remove-sample').disabled=!data.state?.sample_loaded;
 }
 const action=async fn=>{try{busy=true;render();await fn();$('status').textContent='';}catch(e){$('status').textContent=e.message;}finally{busy=false;render();}};
 async function go(n){step=n;render();if(n===1&&!environment)await action(async()=>{environment=await command('onboarding-environment');});}
 for(const m of ['boutique','distribution'])$(m).onclick=()=>action(async()=>{await command('onboarding-mode',{mode:m});data.mode=m;});
 $('skip').onclick=()=>action(()=>command('onboarding-finish',{skipped:true}));$('back').onclick=()=>go(Math.max(0,step-1));$('next').onclick=()=>step===2?action(()=>command('onboarding-finish')):go(step+1);
 $('open-mcp').onclick=()=>action(()=>command('onboarding-open-mcp'));$('open-deps').onclick=()=>action(()=>command('onboarding-open-mcp',{tab:'deps'}));
 $('load-sample').onclick=()=>action(async()=>{await command('onboarding-sample');data.state.sample_loaded=true;});$('remove-sample').onclick=()=>action(async()=>{await command('onboarding-remove-sample');data.state.sample_loaded=false;});
 browserUI.subscribe(s=>{en=s.locale==='en';document.documentElement.dataset.theme=s.theme;render();});
 action(async()=>{data=await command('onboarding-data');en=data.locale==='en';document.documentElement.dataset.theme=data.theme;});
document.addEventListener('keydown', event => { if (event.key === 'Escape' && !event.defaultPrevented) { event.preventDefault(); void window.browserUI.command('self-window-close'); } });
})();
