(() => {
  const $=id=>document.getElementById(id),stages=['screening','ip_cleared','draft_ready','sampling','approved','rejected'];
  let state={sop:{boutique:{items:[]}}},busy=false;const selected=new Set();
  const en=()=>state.locale==='en',tr=(zh,english)=>en()?english:zh;
  const labels=()=>en()?['Screening','IP reviewed','Draft ready','Sampling','Approved','Rejected']:['初筛池','侵权过审','草模已出','工厂打样中','正式立项','淘汰'];
  const node=(tag,text,cls)=>{const n=document.createElement(tag);n.textContent=text;if(cls)n.className=cls;return n;};
  const errors={IP_EVIDENCE_REQUIRED:['须先完成侵权检查，未查成不能进入该阶段。','Complete IP checks before moving to this stage.'],CURRENT_DRAFT_REQUIRED:['须先生成当前模型草稿。','Generate the current model draft first.']};
  async function act(name,args){if(busy)return;busy=true;$('message').textContent='';render();try{const res=await browserUI.command(name,args);if(res?.sop)state={...state,sop:res.sop};if(res?.path)$('message').textContent=tr('已导出：','Exported: ')+res.path;return res;}catch(e){const key=Object.keys(errors).find(k=>String(e.message).includes(k));$('message').textContent=key?errors[key][en()?1:0]:tr('操作未完成：','Action failed: ')+String(e.message).slice(0,180);}finally{busy=false;render();}}
  function render(){
    document.documentElement.dataset.theme=state.theme==='light'?'light':'dark';document.documentElement.lang=en()?'en':'zh-CN';document.title=tr('精品立项看板','Boutique project board');
    $('title').textContent=document.title;$('close').textContent=tr('关闭','Close');$('search-label').textContent=tr('搜索标题 / ASIN / 供应商','Search title / ASIN / supplier');$('stage-label').textContent=tr('阶段','Stage');$('archived-label').textContent=tr('显示归档','Show archived');$('archive-selected').textContent=tr('归档所选','Archive selected')+` (${selected.size})`;$('archive-selected').disabled=busy||!selected.size;
    $('note').textContent=tr('阶段用于本地评审，不代表上架。未查成保持待核；正式开模需工厂终审。','Stages track local review, not publication. Incomplete scans stay unverified; factory DFM review is required.');
    const current=$('stage-filter').value||'all';$('stage-filter').replaceChildren(...['all',...stages].map((s,i)=>{const o=node('option',i?labels()[i-1]:tr('全部阶段','All stages'));o.value=s;return o;}));$('stage-filter').value=current;
    const q=$('search').value.trim().toLowerCase(),filter=$('stage-filter').value;
    const items=(state.sop?.boutique?.items||[]).filter(i=>(!i.archived||$('archived').checked)&&(filter==='all'||i.stage===filter)&&[i.title,i.asin,i.sourcing_supplier].join(' ').toLowerCase().includes(q));
    $('board').replaceChildren(...stages.slice(0,5).map((s,index)=>{
      const col=node('section','','column'),members=items.filter(i=>i.stage===s||(s==='approved'&&i.stage==='rejected'));
      col.append(node('h2',(s==='approved'?tr('正式立项 / 淘汰','Approved / Rejected'):labels()[index])+` · ${members.length}`));
      for(const item of members){
        const card=node('article','','card');card.dataset.asin=item.asin;const pick=node('label','','pick'),cb=document.createElement('input');cb.type='checkbox';cb.checked=selected.has(item.asin);cb.disabled=busy;cb.onchange=()=>{cb.checked?selected.add(item.asin):selected.delete(item.asin);render();};pick.append(cb,node('span',item.asin));card.append(pick,node('h3',item.title));
        const status={clear:tr('已扫描，未见命中','Scanned; no reported hits'),risk:tr('命中风险','Risk found'),review:tr('需人工复核','Needs review'),unscanned:tr('未查成','Not scanned')};
        card.append(node('p','SafeSellAI · '+status[item.review_ip_state||'unscanned'],item.review_ip_state==='risk'?'risk':'neutral'));
        if(item.model_stale)card.append(node('p',tr('参数已改，模型待重新生成','Parameters changed; regenerate model'),'neutral'));
        const p=item.profit_calc;card.append(node('p',p?.cost_cny>0?`${tr('净利','Net')} $${p.net_profit_usd} · ${p.net_margin_pct}%`:tr('待填采购成本','Sourcing cost missing'),'neutral'));
        const sel=document.createElement('select');sel.setAttribute('aria-label',tr('项目阶段','Project stage'));sel.disabled=busy;sel.append(...stages.map((v,j)=>{const o=node('option',labels()[j]);o.value=v;return o;}));sel.value=item.stage;sel.onchange=()=>act('boutique-board-update',{asin:item.asin,stage:sel.value});card.append(sel);
        const actions=node('div','','actions');for(const [label,command,args]of [[tr('工作台','Workbench'),'boutique-board-select',{}],['HTML','sop-boutique-export-html',{}],['PDF','sop-boutique-export-pdf',{}],[item.archived?tr('恢复','Restore'):tr('归档','Archive'),'boutique-board-update',{archived:!item.archived}]]){const b=node('button',label);b.type='button';b.disabled=busy;b.dataset.command=command;b.onclick=()=>act(command,{asin:item.asin,...args});actions.append(b);}card.append(actions);col.append(card);
      }return col;
    }));
  }
  $('search').oninput=render;$('stage-filter').onchange=render;$('archived').onchange=render;$('close').onclick=()=>act('boutique-board-close');
  $('archive-selected').onclick=async()=>{for(const asin of [...selected])await act('boutique-board-update',{asin,archived:true});selected.clear();render();};
  browserUI.subscribe(next=>{state=next;render();});browserUI.command('boutique-board-data').then(next=>{state=next;render();});
})();
