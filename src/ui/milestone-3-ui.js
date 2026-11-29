function bindMilestone3Studio($) {
  let state=null,current=null,shown='',busy=false;
  const en=()=>state?.locale==='en',tr=(zh,english)=>en()?english:zh;
  const message=text=>{$('bt-m3-message').textContent=text;};
  const command=async(name,args)=>{if(busy)return;busy=true;try{return await browserUI.command(name,args);}catch(e){message(tr('操作未完成：','Action failed: ')+String(e.message).slice(0,180));}finally{busy=false;}};
  $('bt-board-open').onclick=()=>command('boutique-board-open');
  $('bt-read-quote').onclick=async()=>{
    if(!current)return;const res=await command('sop-boutique-read-1688-tab',{asin:current.asin});if(!res)return;
    const labels={verification_required:tr('需要验证，请在前台手动完成滑块或验证码后再读取。','Verification required. Complete the challenge manually in the foreground, then read again.'),sign_in_required:tr('请先在前台登录，再读取报价。','Sign in in the foreground, then read the quote.'),not_1688:tr('请打开 1688 商品详情或已授权的塞星寻源页。','Open an 1688 product detail or an authorized sourcing page.'),page_changed:tr('页面已变化，请重新读取。','Page changed. Read again.')};
    message(res.status==='ok'?tr('报价已回填；缺失字段仍待核。','Quote saved. Missing fields remain unverified.'):labels[res.status]||tr('当前页面无可读报价。','No readable quote on this page.'));
  };
  $('bt-fba-mode').onchange=()=>current&&command('sop-boutique-update',{asin:current.asin,patch:{profit:{fba_fee_mode:$('bt-fba-mode').value}}});
  const el=(tag,text)=>{const n=document.createElement(tag);if(text)n.textContent=text;return n;};
  function formRow(row={}){
    const box=el('fieldset');box.className='diff-row';box.dataset.id=row.id||'custom-'+crypto.randomUUID();
    for(const[k,zh,english]of [['pain','痛点','Pain'],['root_cause','根因假设','Root-cause hypothesis'],['upgrade_action','改款方案','Proposed upgrade'],['listing_bullet_en','英文卖点草稿','Draft English bullet']]){const label=el('label',tr(zh,english)),input=el('textarea');input.rows=2;input.maxLength=1000;input.dataset.field=k;input.value=row[k]||'';label.append(input);box.append(label);}
    const deltas=el('div');deltas.className='diff-deltas';for(const[k,label]of [['wall_mm',tr('壁厚 Δmm','Wall Δmm')],['height_mm',tr('高度 Δmm','Height Δmm')],['corner_radius_mm',tr('圆角 Δmm','Radius Δmm')],['est_cost_delta_cny',tr('成本估计 Δ¥','Est. cost ΔCNY')]]){const wrap=el('label',label),input=el('input');input.type='number';input.step='.1';input.dataset.field=k;input.value=k==='est_cost_delta_cny'?row[k]??0:row.cad_param_delta?.[k]??0;wrap.append(input);deltas.append(wrap);}box.append(deltas);
    // Preserve advanced deltas if edited through a previous version/IPC.
    box.dataset.other=JSON.stringify(Object.fromEntries(Object.entries(row.cad_param_delta||{}).filter(([k])=>!['wall_mm','height_mm','corner_radius_mm'].includes(k))));
    const remove=el('button',tr('删除此条','Remove row'));remove.type='button';remove.onclick=()=>box.remove();box.append(remove);return box;
  }
  const readRows=()=>[...$('bt-diff-rows').children].map(box=>{
    const value=k=>box.querySelector(`[data-field="${k}"]`).value;
    return {id:box.dataset.id,pain:value('pain'),root_cause:value('root_cause'),upgrade_action:value('upgrade_action'),listing_bullet_en:value('listing_bullet_en'),est_cost_delta_cny:Number(value('est_cost_delta_cny')),cad_param_delta:{...JSON.parse(box.dataset.other),...Object.fromEntries(['wall_mm','height_mm','corner_radius_mm'].map(k=>[k,Number(value(k))]))}};
  });
  async function save(){if(!current)return;return command('sop-boutique-update',{asin:current.asin,patch:{diff_matrix:readRows()}});}
  $('bt-diff-add').onclick=()=>{if($('bt-diff-rows').children.length<30)$('bt-diff-rows').append(formRow());};
  $('bt-diff-save').onclick=async()=>{if(await save())message(tr('改款矩阵已保存。','Differentiation matrix saved.'));};
  $('bt-diff-build').onclick=async()=>{if(!current)return;const res=await command('sop-diff-build',{asin:current.asin});if(res){shown='';update({...state,sop:res.sop});$('bt-diff-editor').open=true;}};
  $('bt-diff-apply').onclick=async()=>{const asin=current?.asin,spec={template:$('cad-template').value,material:$('cad-material').value,...Object.fromEntries([['length_mm','cad-length'],['width_mm','cad-width'],['height_mm','cad-height'],['wall_mm','cad-wall'],['corner_radius_mm','cad-radius'],['draft_deg','cad-draft']].map(([k,id])=>[k,Number($(id).value)]))};if(!asin||!await save())return;const res=await command('sop-diff-apply',{asin,spec});if(res&&current?.asin===asin){for(const[k,id]of [['length_mm','cad-length'],['width_mm','cad-width'],['height_mm','cad-height'],['wall_mm','cad-wall'],['corner_radius_mm','cad-radius'],['draft_deg','cad-draft']])if($(id))$(id).value=res.spec[k];message(tr('已填入模型参数；请重新生成草稿并复查新图。','Model parameters filled. Regenerate the draft and recheck the new design.'));}};
  function update(next){state=next;current=next?.sop?.boutique?.items?.find(i=>i.asin===next.sop.boutique.active_asin);
    for(const[id,zh,english]of [['bt-board-open','📋 立项看板','📋 Project board'],['bt-read-quote','读取当前 1688 报价','Read current 1688 quote'],['bt-diff-build','生成改款矩阵','Build delta matrix'],['bt-diff-add','添加条目','Add row'],['bt-diff-save','保存矩阵','Save matrix'],['bt-diff-apply','应用改款参数到模型草稿','Apply deltas to model inputs'],['bt-diff-summary','差异化改款矩阵 · 可编辑','Differentiation matrix · editable']])$(id).textContent=tr(zh,english);
    $('bt-fba-label').textContent=tr('FBA 费用来源','FBA fee source');$('bt-fba-mode').options[0].textContent=tr('参考估算（可覆写）','Planning estimate (overridable)');$('bt-fba-mode').options[1].textContent=tr('手动实测费率','Manual measured fee');
    if(!current)return;$('bt-fba-mode').value=current.profit?.fba_fee_mode==='estimate'?'estimate':'manual';
    const q=current.sourcing_quote;$('bt-quote-summary').textContent=q?`MOQ ${q.moq??'—'} · ¥${q.cost_cny??'—'} · ${q.weight_kg??'—'} kg · ${q.package_dims_cm?.join(' × ')||'—'} cm · ${q.supplier_name||'—'} · ${q.price_tiers.map(t=>`${t.min_qty}+ ¥${t.price_cny}`).join(' / ')}`:'';
    const f=current.fba_estimate;$('bt-fba-estimate').textContent=f?.fee_usd!=null?`${tr('估算值，可手动覆写','Planning estimate; manually override')} · ${f.tier} · $${f.fee_usd} (${f.formula}) · ${tr('未含旺季/燃油等附加费。包装需实测。','Excludes peak/fuel and other fees. Measure packed dimensions.')}`:tr('估算待补重量或尺寸档位；请核对当前费用。','Estimate needs weight or size tier. Verify the current fee.');
    const stale=current.model_stale?tr('参数已改；旧模型与复查结果需重新生成/核验。','Parameters changed; regenerate the model and recheck the design.'):'';
    $('bt-model-stale').textContent=stale;
    const key=current.asin+JSON.stringify(current.diff_matrix)+state.locale;
    if(shown!==key&&!$('bt-diff-rows').contains(document.activeElement)){shown=key;$('bt-diff-rows').replaceChildren(...(current.diff_matrix||[]).map(formRow));}
  }return update;
}
