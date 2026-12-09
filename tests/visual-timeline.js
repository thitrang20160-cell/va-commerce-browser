import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {ReceiptStore,shouldSkipThumbnail} from '../src/receipt-store.js';
test('Thumbnail privacy guard covers disabled profiles, secret tools, masked inputs, sensitive URLs and verification variants',()=>{
  assert.equal(shouldSkipThumbnail({enabled:false}),'disabled');
  for(const tool of ['browser_secret_copy','browser_secret_read'])assert.equal(shouldSkipThumbnail({tool}),'secret_tool');
  for(const targetMeta of [{isPassword:true},{isSensitiveInput:true}])assert.equal(shouldSkipThumbnail({targetMeta}),'sensitive_input');
  for(const url of ['https://example.com/login','https://auth.example.com','https://example.com/billing','https://example.com/checkout','https://example.com/oauth/callback'])assert.equal(shouldSkipThumbnail({url}),'sensitive_url');
  assert.equal(shouldSkipThumbnail({verificationState:{kind:'device_code'}}),'verification_page');assert.equal(shouldSkipThumbnail({verificationState:{state:'human_verification_required',requires_human:true}}),'verification_page');
  assert.equal(shouldSkipThumbnail({url:'https://example.com/content?query=payment'}),null);
});
test('Visual cache remains bounded, drops images on sensitive rows, filters profiles and never persists image or arbitrary payload data',t=>{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'va-timeline-unit-'));t.after(()=>{assert.equal(path.dirname(directory),os.tmpdir());fs.rmSync(directory,{recursive:true,force:true});});
  const store=new ReceiptStore(directory),image='data:image/jpeg;base64,'+'A'.repeat(8000);
  for(let n=0;n<65;n++){
    store.set('unit:'+n,{tool:'browser_click',profile_id:n%2?'alpha':'default',risk_tier:'commit',status:'completed',at:new Date().toISOString()});
    store.attachVisualEvidence('unit:'+n,{before_thumb:image,after_thumb:image,target_rect:{x:1,y:2,width:10,height:10},payload:'private-value'});
  }
  assert.equal(store.timeline.length,50);assert(store.listTimeline({profileId:'alpha'}).every(row=>row.profile_id==='alpha'));assert.equal(store.listTimeline({limit:4}).length,4);
  const copy=store.listTimeline();copy[0].tool='changed';assert.notEqual(store.timeline[0].tool,'changed');
  store.attachVisualEvidence('unit:64',{before_thumb:image,after_thumb:image,skipped_reason:'sensitive_input'});assert.equal(store.timeline.at(-1).before_thumb,null);
  assert(JSON.stringify(store.timeline).length<1500000);assert(!JSON.stringify(store.timeline).includes('private-value'));
  store.save();assert(!fs.readFileSync(store.journalPath,'utf8').includes('data:image'));assert.equal(new ReceiptStore(directory).timeline.length,0);
  store.clearTimeline();assert.equal(store.timeline.length,0);
});
