import fs from 'node:fs';
import path from 'node:path';
import { sopHash, scanGate } from './sop-autopilot.js';
import { analyzeItemRisk, formatBoutiqueBriefMarkdown } from './sop-engine.js';
import { createSafeSellSopProvider, build1688AgentPrompt } from './product-hub.js';

// Depends only on public capability interfaces; OSS never imports commercial modules.
export function createSopAutopilotAdapter({engine, execute, outDir}) {
  const cfg = () => engine.productHub.getRaw('safesellai');
  const current = asin => engine.sop.state.boutique.items.find(i=>i.asin===asin);
  return {
    paused: () => engine.paused || engine.receiptStore.hasUncertain(),
    pauseExternal(job) {
      if ((job.current_stage==='submit' || job.submission) && engine.sellerStarBatch?.job?.owner==='sop-autopilot') engine.sellerStarBatch.pauseAll();
    },
    revision(stage,item) {
      const it=current(item.asin);
      return stage==='export'?sopHash({model:it?.model_draft||null,ip:it?.ip_report||null,sourcing:it?.sourcing_handoff||null}):null;
    },
    identity(stage) {
      const id = stage.startsWith('safesell')?'safesellai':stage==='sellerlens'?'sellerlens':stage==='sourcing'?'sourcing_1688':null;
      // Hash configurations locally; no tokens or raw endpoints in checkpoints/UI.
      return sopHash(id ? engine.productHub.getRaw(id) : {kind:stage});
    },
    async quote(stage,item,job) {
      const live=current(item.asin);
      if(job.mode==='boutique' && (!live || ['title','image','diff_note'].some(k=>String(live[k]||'')!==String(item[k]||'')))) throw Error('AUTOPILOT_INPUT_CHANGED');
      if (stage.startsWith('safesell')) {
        if(!engine.productHub.isConfigured('safesellai')) throw Error('AUTOPILOT_SAFESELL_MCP_REQUIRED');
        return createSafeSellSopProvider(cfg()).quote(stage);
      }
      if(stage==='filter' || stage==='submit') {
        if(!engine.sellerStar) throw Error('SELLERSTAR_NOT_AVAILABLE');
        const status=await engine.sellerStar.status();
        if(status.status!=='connected' || status.tenant_id!==job.tenant_id) throw Error('SELLERSTAR_ACCOUNT_CHANGED');
        if(stage==='submit') {
          const check=await engine.sellerStar.inspectCandidates(item.items);
          if(check.account?.tenant_id!==job.tenant_id || check.records.length!==item.items.length || check.records.some(Boolean)) throw Error('SAFE_POOL_CHANGED_RECHECK_REQUIRED');
        }
      }
      return {cost:0,balance:Number.MAX_SAFE_INTEGER};
    },
    async execute(stage,item,job,key) {
      if(stage==='filter') {
        const flags=analyzeItemRisk(item,{...engine.sop.state.distribution,block_known_brands:true,block_restricted:true});
        if(flags.length || item.decision!=='eligible') return {eligible:false,flags};
        const check=await engine.sellerStar.status(item.asin);
        if(check.status!=='connected' || check.tenant_id!==job.tenant_id) throw Error('SELLERSTAR_ACCOUNT_CHANGED');
        return {eligible:check.already_collected===false,already_collected:check.already_collected,tenant_id:check.tenant_id};
      }
      if(stage==='sellerlens') return (await execute('sop-sellerlens-analyze',{asin:item.asin})).sellerlens;
      if(stage.startsWith('safesell')) return createSafeSellSopProvider(cfg()).scan(stage,item);
      if(stage==='cad') {
        const result=await execute('sop-cad-generate',{asin:item.asin,engine:'builtin'});
        if(result.ok!==true) throw Error('CAD_NOT_GENERATED'); return result.draft;
      }
      if(stage==='sourcing') {
        // A local task handoff has no unknown remote fee or silent ERP write.
        // Existing 1688 Skill/MCP can execute this explicitly from the workbench.
        const prompt=build1688AgentPrompt(current(item.asin)||item);
        fs.mkdirSync(outDir,{recursive:true}); const file=path.join(outDir,`1688-task-${key.slice(0,16)}.md`);fs.writeFileSync(file,prompt,'utf8');
        return {mode:'agent_task',prompt,path:file,summary:'1688 task prepared',ok:true};
      }
      if(stage==='export') {
        fs.mkdirSync(outDir,{recursive:true});const file=path.join(outDir,`sop-brief-${key.slice(0,16)}.md`);
        fs.writeFileSync(file,formatBoutiqueBriefMarkdown({items:[current(item.asin)||item]})+'\n\n## Autopilot decisions\n'+JSON.stringify(job.decisions,null,2),'utf8');return {ok:true,path:file};
      }
      if(stage==='submit') {
        // Reuse the existing durable batch worker with our stable receipt ID, not
        // its legacy UI helper which generates a fresh UUID on every click.
        return engine.sellerStarBatch.start({request_id:key,tenant_id:job.tenant_id,links:item.items.map(i=>i.url),collection_mode:job.collection_mode},'sop-autopilot');
      }
      throw Error('UNKNOWN_SOP_STAGE');
    },
    apply(stage,item,result,job) {
      if(stage==='decision' && result.action==='redesign' && !current(item.asin)) engine.sop.addBoutiqueItem(item);
      if(!current(item.asin)) return;
      if(stage.startsWith('safesell')) {
        const before=stage==='safesell_text'?{}:current(item.asin).ip_report || {}; const dims={...before.dims,...result.dims};
        const report={...result,dims,hits:[...(stage==='safesell_design'?before.hits||[]:[]),...(result.hits||[])],refs:[...(stage==='safesell_design'?before.refs||[]:[]),...(result.refs||[])]};
        const gate=scanGate(result,job.similarity_threshold??.78), status=gate==='risk'?'rejected':gate?'pending':'passed';
        report.compliance_status=Object.values(dims).some(d=>!d.scanned)?'pending':(before.compliance_status==='rejected'||status==='rejected')?'rejected':before.compliance_status==='pending'?'pending':status;
        report.verdict=report.compliance_status==='passed'?'可上':report.compliance_status==='rejected'?'命中风险':'部分未查成';
        engine.sop.updateBoutiqueItem(item.asin,{ip_report:report,compliance:{status:report.compliance_status,note:'Autopilot: '+job.id}});
      }
      if(stage==='sourcing') engine.sop.updateBoutiqueItem(item.asin,{sourcing_handoff:result});
      if(stage==='sellerlens') engine.sop.updateBoutiqueItem(item.asin,{sellerlens:result});
      if(stage==='cad') engine.sop.updateBoutiqueItem(item.asin,{model_draft:result});
      engine.emit();
    },
  };
}
