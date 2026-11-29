import fs from 'node:fs';
import path from 'node:path';
import {generateModelDraft,inferDraftSpec} from './cad-draft-engine.js';
export function onboardingSuppressed(argv=process.argv,env=process.env){return env.VA_SKIP_ONBOARDING==='1'||Boolean(env.NODE_TEST_CONTEXT)||['--no-onboarding','--open-mcp-modal','--test-minimize'].some(a=>argv.includes(a))||argv.some(a=>/oss-electron-smoke|site-permissions|desktop-smoke|integration\.js/.test(a));}
export class OnboardingStore {
  constructor(dataDir,version){this.dataDir=dataDir;this.file=path.join(dataDir,'onboarding.json');this.version=version;
    this.newProfile=!['onboarding.json','sop-state.json','sop.json','tabs.json','runtime.json','product-hub.json'].some(f=>fs.existsSync(path.join(dataDir,f)));
    try{this.state=JSON.parse(fs.readFileSync(this.file,'utf8'));}catch{this.state={completed:false,skipped:false,version,sample_loaded:false,updated_at:null};}}
  shouldOpen(argv,env){return this.newProfile&&!this.state.completed&&!this.state.skipped&&!onboardingSuppressed(argv,env);}
  update(patch){for(const k of ['completed','skipped','sample_loaded'])if(typeof patch[k]==='boolean')this.state[k]=patch[k];this.state.version=this.version;this.state.updated_at=new Date().toISOString();fs.mkdirSync(this.dataDir,{recursive:true});fs.writeFileSync(this.file+'.tmp',JSON.stringify(this.state,null,2),{mode:0o600});fs.renameSync(this.file+'.tmp',this.file);return {...this.state};}
  loadSample(sop){
    const asin='VASAMPLE01',items=sop.state.boutique.items,existing=items.find(i=>i.asin===asin);
    if(existing&&!existing.is_sample)throw Error('SAMPLE_ID_COLLISION');if(!existing&&items.length>=20)throw Error('SAMPLE_POOL_FULL');
    if(!existing){sop.addBoutiqueItem({asin,title:'DEMO · Modular organizer / 脱敏样板收纳盘',price:29.99,url:'about:blank'},{allowSample:true});const item=sop.state.boutique.items.find(i=>i.asin===asin);
      Object.assign(item,{is_sample:true,keyword:'DEMO only / 仅演示',sellerlens:{composite_score:78,tier:'A',ai_verdict:'WAIT',ai_headline:'Demo values only · 示例数值'},teardown:{pain_points:{themes:[{key:'thin'},{key:'clean'}]}},compliance:{status:'pending',note:'Sample only; no real compliance checks performed.'},diff_note:'DEMO: all six steps are available; no paid requests have run.',profit:{...item.profit,cost_cny:18},sourcing_supplier:'DEMO factory (fictional)',sourcing_url:'',stage:'screening'});sop.save();}
    const sample=items.find(i=>i.asin===asin);if(!sample.model_draft)sample.model_draft=generateModelDraft(inferDraftSpec(sample),path.join(this.dataDir,'sample-drafts'));
    sop.selectBoutiqueItem(asin);sop.setMode('boutique');this.update({sample_loaded:true});return sop.snapshot();
  }
  removeSamples(sop){const active=sop.state.boutique.active_asin;sop.state.boutique.items=sop.state.boutique.items.filter(i=>i.is_sample!==true);if(!sop.state.boutique.items.some(i=>i.asin===active))sop.state.boutique.active_asin=sop.state.boutique.items[0]?.asin||null;sop.save();this.update({sample_loaded:false});return sop.snapshot();}
}
