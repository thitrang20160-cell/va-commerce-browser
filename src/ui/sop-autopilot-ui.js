/* Shared by the right workbench and the native gallery window. No overlay over WebContentsView. */
function bindSopAutopilot(host, command, getInput, onSafePool = () => {}) {
  if(!host) return ()=>{};
  const zh = {
    title:'自动驾驶', start:'一键跑完本品 SOP', pool:'一键过筛安全池', config:'步骤与安全闸门', sellerlens:'SellerLens', safesell:'SafeSellAI', cad:'模型草稿', sourcing:'1688 找货任务', export:'导出立项包',
    score:'最低综合分', threshold:'专利相似度阈值', budget:'本次 S 算力上限', consent:'我同意执行所选步骤并在此预算内调用服务；上架前另行确认。', run:'确认并启动', pause:'暂停', resume:'继续', cancel:'终止', reject:'淘汰本品', redesign:'改款继续', force:'强制放行', submit:'确认推送安全池', decision:'我已查看命中证据，并确认本次操作。',
    idle:'待启动', running:'执行中', paused_user:'已暂停', paused_gate:'等待处理', completed:'所选步骤已完成', cancelled:'已终止', failed:'执行失败',
    risk:'命中 TRO 或高风险外观相似，请查看证据后处理。', unscanned:'未查成，不能作为通过。可淘汰本品，或使用单步检查补充证据。', review:'结果需要人工复核。', score_missing:'SellerLens 未返回有效评分，无法自动放行。', budget_gate:'已达预算或下一步将超预算。提高上限并确认后继续。', balance:'余额不足，请在服务账户中核对。', provider:'服务未就绪，请检查产品 Hub 授权、余额或塞星账户后继续。', global_pause:'浏览器已暂停，或存在未核对的操作回执。', account_changed:'服务账号或配置已变化，请终止后以当前配置重新确认。', unknown:'请求结果未知，已停止自动重发。请先核对服务回执；终止任务也不会清除这笔回执。', final_confirmation:'安全池待确认。只会推送所示商品到塞星采集箱，后续刊登仍需人工操作。',
    filter:'大牌/敏感词/塞星查重', safesell_text:'商标与 TRO', safesell_design:'外观专利与图片 TRO', current:'当前阶段', spent:'已耗/保守计费', reserved:'待核预留', estimate:'下一步预估', ready:'待确认', rejected:'淘汰', override:'人工放行', redesign_state:'待改款复查', pending:'待处理', settling:'正在保存已发出请求的结果…', noitem:'请先选择一个精品商品或打开选品画廊。', error:'操作未完成，请核对状态。', note:'自动驾驶生成本地模型及 1688 找货任务，不安装运行环境。费用以服务回执为准；未报告时按报价保守计入。', source:'1688 任务已保存，执行找货请使用工作台现有入口。'
  };
  const en = {
    title:'Autopilot',start:'Run product SOP',pool:'Screen into safe pool',config:'Steps & safety gates',sellerlens:'SellerLens',safesell:'SafeSellAI',cad:'Model draft',sourcing:'1688 sourcing task',export:'Export brief',
    score:'Minimum score',threshold:'Patent similarity threshold',budget:'S-coin limit',consent:'I authorize the selected steps within this budget. Publishing requires separate confirmation.',run:'Confirm & start',pause:'Pause',resume:'Resume',cancel:'Stop',reject:'Reject item',redesign:'Redesign',force:'Override risk',submit:'Confirm safe-pool transfer',decision:'I reviewed the evidence and confirm this action.',
    idle:'Ready',running:'Running',paused_user:'Paused',paused_gate:'Action required',completed:'Selected steps completed',cancelled:'Stopped',failed:'Failed',risk:'TRO or high design similarity found. Review the evidence before deciding.',unscanned:'Not scanned. This is not a pass. Reject the item or gather evidence with manual checks.',review:'Human review is required.',score_missing:'SellerLens did not return a valid score.',budget_gate:'Budget reached or next call exceeds it. Increase the limit and confirm to continue.',balance:'Insufficient balance. Check your provider account.',provider:'Service not ready. Check Product Hub authorization, balance or ERP account.',global_pause:'Browser is paused or an operation receipt needs reconciliation.',account_changed:'Account/configuration changed. Stop and confirm a new run.',unknown:'Outcome unknown. No automatic resend. Reconcile the provider receipt first; stopping does not clear it.',final_confirmation:'Safe pool awaiting confirmation. Transfer only to the ERP collection box; publishing remains manual.',
    filter:'Brand / restricted terms / ERP duplicates',safesell_text:'Trademark & TRO',safesell_design:'Design patent & image TRO',current:'Current step',spent:'Spent / conservative charge',reserved:'Unresolved reserve',estimate:'Next estimate',ready:'Ready for review',rejected:'Rejected',override:'Human override',redesign_state:'Redesign needs recheck',pending:'Pending',settling:'Saving the in-flight result…',noitem:'Select a product or open the discovery gallery first.',error:'Operation not completed. Check the run status.',note:'Creates a local model and a sourcing task; no runtime installation. Costs follow receipts, or conservatively use the quote when unreported.',source:'1688 task saved. Use the existing workbench entry to execute sourcing.'
  };
  let state={},job=null,locale='zh-CN',busy=false,poolKey='',configOpen=false;
  const t=k=>(locale==='en'?en:zh)[k]||k;
  const el=(tag,attrs={},text='')=>{const n=document.createElement(tag);for(const[k,v]of Object.entries(attrs))n.setAttribute(k,v);n.textContent=text;return n;};
  const head=el('div',{class:'auto-head'}),title=el('strong'),start=el('button',{type:'button','data-auto':'start'});head.append(title,start);
  const config=el('div',{class:'auto-config',hidden:''});
  const options=el('fieldset'),legend=el('legend'); options.append(legend);
  const steps={}; for(const name of ['sellerlens','safesell','cad','sourcing','export']) {const label=el('label'),input=el('input',{type:'checkbox',value:name});input.checked=true; const text=el('span'); label.append(input,text);options.append(label);steps[name]={input,text};}
  const fields=el('div',{class:'auto-fields'}),inputs={};
  for(const [name,value,min,max,step]of [['score',65,0,100,1],['threshold',.78,0,1,.01],['budget',100,0,100000,1]]) {const label=el('label'),text=el('span'),input=el('input',{type:'number',min,max,step,value,'data-auto':name});label.append(text,input);fields.append(label);inputs[name]={input,text};}
  const consentLabel=el('label',{class:'auto-consent'}),consent=el('input',{type:'checkbox','data-auto':'consent'}),consentText=el('span');consentLabel.append(consent,consentText);
  const run=el('button',{type:'button','data-auto':'run'}),note=el('p',{class:'auto-note'});config.append(options,fields,consentLabel,note,run);
  const progress=el('div',{class:'auto-progress',hidden:''}),status=el('strong',{'data-auto':'status'}),counts=el('p'),stage=el('p'),meter=el('progress',{max:1,value:0}),cost=el('p'),gate=el('div',{class:'auto-gate','data-auto':'gate'}),evidence=el('pre',{class:'auto-evidence'}),decLabel=el('label',{class:'auto-consent'}),dec=el('input',{type:'checkbox','data-auto':'decision'}),decText=el('span');decLabel.append(dec,decText);
  const actions=el('div',{class:'auto-actions'}),buttons={};for(const a of ['pause','resume','cancel','reject','redesign','force','submit']) {buttons[a]=el('button',{type:'button','data-auto':a});actions.append(buttons[a]);}
  const message=el('p',{'role':'status','aria-live':'polite',class:'auto-message'});progress.append(status,stage,meter,counts,cost,gate,evidence,decLabel,actions);host.append(head,config,progress,message);
  const handle=async fn=>{if(busy)return;busy=true;message.textContent='';paint();try{const result=await fn();if(result && (!job || result.id!==job.id || (result.revision||0)>=(job.revision||0)))job=result;}catch(e){message.textContent=t('error')+' '+String(e?.message||e).replace(/^Error invoking remote method[^:]*: /,'').slice(0,220);}finally{busy=false;paint();}};
  start.onclick=()=>{configOpen=!configOpen;paint();};
  run.onclick=()=>handle(async()=>{const input=getInput();if(!input || (input.mode==='boutique'&&!input.asin))throw Error(t('noitem'));const result=await command('sop-autopilot-start',{...input,request_id:crypto.randomUUID(),approved:consent.checked,min_score:Number(inputs.score.input.value),similarity_threshold:Number(inputs.threshold.input.value),max_scoin_budget:Number(inputs.budget.input.value),stages:Object.entries(steps).filter(([,v])=>v.input.checked).map(([k])=>k)});configOpen=false;consent.checked=false;return result;});
  for(const [action,btn]of Object.entries(buttons))btn.onclick=()=>handle(()=>command('sop-autopilot-control',{action,job_id:job?.id,gate_hash:job?.gate_hash,approved:dec.checked,...(action==='resume'&&job?.gate?.code==='budget'?{max_scoin_budget:Number(inputs.budget.input.value)}:{}),...(action==='submit'?{confirmation_hash:job?.gate?.confirmation_hash}:{})}));
  consent.onchange=paint;dec.onchange=paint;
  function paint(){
    const mode=getInput()?.mode||'boutique',active=job&&!['completed','failed','cancelled'].includes(job.state),g=job?.gate?.code;
    if(g!=='final_confirmation' && poolKey){poolKey='';onSafePool([]);}
    title.textContent=t('title');start.textContent=t(mode==='distribution'?'pool':'start');start.hidden=Boolean(active);start.disabled=busy;
    config.hidden=!configOpen;legend.textContent=t('config');options.hidden=mode==='distribution';for(const [k,v]of Object.entries(steps))v.text.textContent=t(k);
    for(const[k,v]of Object.entries(inputs))v.text.textContent=t(k);consentText.textContent=t('consent');note.textContent=t('note');run.textContent=t('run');run.disabled=busy||!consent.checked;
    progress.hidden=!job;if(!job)return;
    status.textContent=(job.submission?(locale==='en'?'Handed to collection worker — check its receipts':'已交接采集任务，请查看批次回执'):t(job.state))+(job.settling?' · '+t('settling'):'');stage.textContent=t('current')+': '+t(job.current_stage||'idle');
    meter.max=Math.max(1,job.rows.length*job.stages.length);meter.value=job.rows.reduce((n,r)=>n+Object.keys(r.stages).length,0);meter.setAttribute('aria-label',t('current'));
    counts.textContent=job.rows.map(r=>r.item.asin+' · '+t(r.outcome==='redesign'?'redesign_state':r.outcome)).join(' / ');
    cost.textContent=`${t('spent')}: ${job.spent} / ${job.max_scoin_budget} S · ${t('reserved')}: ${job.reserved} S · ${t('estimate')}: ${job.estimated_next} S`;
    gate.textContent=g?t(g==='budget'?'budget_gate':g):'';gate.hidden=!g;
    if(g==='final_confirmation')gate.textContent+=' '+(locale==='en'?'Scope: ':'采集范围：')+(job.collection_mode==='main_only'?(locale==='en'?'main item only':'仅主商品'):(locale==='en'?'all variants':'含全部变体'));
    const report=job.gate?.report; evidence.hidden=!report; evidence.textContent=report?JSON.stringify({score:report.composite_score,verdict:report.ai_verdict,hits:report.hits,patents:report.refs},null,2):'';
    const needs=['risk','review','budget','final_confirmation','unscanned','score_missing'].includes(g);decLabel.hidden=!needs;decText.textContent=t('decision');
    // Budget renewal reuses the same labelled field without a floating dialog.
    if(g==='budget'){inputs.score.input.disabled=true;inputs.threshold.input.disabled=true;progress.insertBefore(fields,decLabel);}else {inputs.score.input.disabled=false;inputs.threshold.input.disabled=false;if(fields.parentNode!==config)config.insertBefore(fields,consentLabel);}
    const visible={pause:job.state==='running',cancel:active,resume:job.state==='paused_user'||['provider','balance','global_pause','budget'].includes(g),reject:['risk','review','unscanned','score_missing'].includes(g),redesign:['risk','review'].includes(g),force:['risk','review'].includes(g),submit:g==='final_confirmation'};
    for(const[a,b]of Object.entries(buttons)){b.textContent=t(a);b.hidden=!visible[a];b.disabled=busy||(job.settling&&!['pause','cancel'].includes(a))||(['reject','redesign','force','submit'].includes(a)&&!dec.checked)||(a==='resume'&&g==='budget'&&!dec.checked);}
    if(g==='final_confirmation'){const key=job.id+job.gate.confirmation_hash;if(poolKey!==key){poolKey=key;onSafePool(job.safe_pool);}}
  }
  return next=>{state=next||{};locale=state.locale||'zh-CN';const old=job?.gate?.code;const current=state.autopilot;job=current&&(current.mode===getInput()?.mode||!['completed','cancelled','failed'].includes(current.state))?current:null;if(old!==job?.gate?.code)dec.checked=false;paint();};
}
