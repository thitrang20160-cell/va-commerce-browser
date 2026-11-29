import fs from 'node:fs';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import semver from 'semver';
import {parseDocument} from 'yaml';

const fault=(code,extra={})=>Object.assign(new Error(code),{code,...extra});
const channelName=c=>{if(!['stable','beta'].includes(c))throw fault('UPDATE_CHANNEL_INVALID');return c;};
function validVersion(v){if(typeof v!=='string'||!semver.valid(v,{loose:false})||v.startsWith('v')||v.trim()!==v)throw fault('UPDATE_VERSION_INVALID');return v;}
export function compareSemver(a,b){return semver.compare(validVersion(a),validVersion(b));}
export function updaterSuppressed(argv=process.argv,env=process.env){return env.VA_SKIP_UPDATER==='1'||Boolean(env.NODE_TEST_CONTEXT)||argv.some(a=>['--no-updater','--test-minimize','--open-mcp-modal'].includes(a)||/(?:tests[\\/]|smoke|permissions)/i.test(a));}
export function validateUpdateUrl(value,{allowLoopback=false,base}={}){
 const u=new URL(value,base);if(u.username||u.password||u.hash||u.search)throw fault('UPDATE_URL_INVALID');
 if(u.protocol!=='https:'&&!(allowLoopback&&u.protocol==='http:'&&['127.0.0.1','localhost','[::1]'].includes(u.hostname)))throw fault('UPDATE_HTTPS_REQUIRED');return u.href;
}
export function parseUpdateFeed(input,{base,allowLoopback=false,platform=process.platform}={}){
 let doc=input;
 if(typeof input==='string'){if(Buffer.byteLength(input)>1024*1024)throw fault('UPDATE_FEED_TOO_LARGE');const parsed=parseDocument(input,{uniqueKeys:true,maxAliasCount:0});if(parsed.errors.length||parsed.warnings.length)throw fault('UPDATE_FEED_INVALID');doc=parsed.toJS({maxAliasCount:0});}
 if(!doc||typeof doc!=='object'||Array.isArray(doc))throw fault('UPDATE_FEED_INVALID');const version=validVersion(doc.version);
 const files=Array.isArray(doc.files)?doc.files:[{url:doc.path,sha512:doc.sha512}];const ext=platform==='win32'?'.exe':platform==='darwin'?'.zip':'.AppImage';
 const file=files.find(f=>typeof f?.url==='string'&&new URL(f.url,base||'https://invalid.test/').pathname.toLowerCase().endsWith(ext.toLowerCase()));
 if(!file||typeof file.sha512!=='string'||!/^[A-Za-z0-9+/]{86}==$/.test(file.sha512)||Buffer.from(file.sha512,'base64').length!==64)throw fault('UPDATE_CHECKSUM_REQUIRED');
 const size=file.size==null?null:Number(file.size);if(size!==null&&(!Number.isSafeInteger(size)||size<=0||size>5*1024**3))throw fault('UPDATE_SIZE_INVALID');
 return {version,url:validateUpdateUrl(file.url,{base,allowLoopback}),sha512:file.sha512,size};
}
export function collectActiveBlockers(engine,depManager){
 const out=[];
 try{const b=engine?.sellerStarBatch?.status();if(b&&(b.settling||!['completed','cancelled','failed','stopped'].includes(b.phase)))out.push('batch_collection');}catch{out.push('batch_state_unknown');}
 try{const run=engine?.autopilot?.status();if(run&&(run.settling||!['completed','cancelled','failed','idle'].includes(run.state)))out.push('sop_autopilot');}catch{out.push('sop_state_unknown');}
 try{if(engine?.receiptStore?.hasUncertain())out.push('uncertain_receipts');}catch{out.push('receipt_state_unknown');}
 if(depManager?.activeJobs?.size>0)out.push('dependency_install');
 if(engine?.asinMonitor?.running)out.push('product_monitor');return out;
}
export async function hashUpdate(file){const hash=createHash('sha512');for await(const chunk of fs.createReadStream(file))hash.update(chunk);return hash.digest('base64');}

export class UpdaterService {
 constructor({dataDir,version,engine=null,depManager=null,adapter=null,feedBase=null,allowLoopback=false,platform=process.platform,fetchImpl=fetch,emit=()=>{}}){
  this.dataDir=dataDir;this.version=validVersion(version);this.engine=engine;this.depManager=depManager;this.adapter=adapter;this.feedBase=feedBase;this.allowLoopback=allowLoopback;this.platform=platform;this.fetch=fetchImpl;this.emit=emit;this.epoch=0;this.installing=false;this.busy=false;this.available=null;this.downloaded=null;this.error=null;this.state='idle';this.settingsFile=path.join(dataDir,'updater.json');
  try{this.channel=channelName(JSON.parse(fs.readFileSync(this.settingsFile,'utf8')).channel);}catch{this.channel='stable';}
  this.configureAdapter();
 }
 configureAdapter(){if(!this.adapter)return;this.adapter.autoInstallOnAppQuit=false;this.adapter.autoDownload=true;this.adapter.allowDowngrade=false;}
 snapshot(){return {version:this.version,channel:this.channel,state:this.state,available_version:this.available?.version||null,downloaded_version:this.downloaded?.version||null,ready:Boolean(this.downloaded),error:this.error,blockers:this.getActiveBlockers(),supported:Boolean(this.adapter||this.feedBase)};}
 publish(){const s=this.snapshot();try{this.emit(s);}catch{}return s;}
 getActiveBlockers(){return collectActiveBlockers(this.engine,this.depManager);}
 setChannel(channel){channelName(channel);if(this.installing)throw fault('UPDATE_INSTALLING');if(channel===this.channel)return this.snapshot();
  this.epoch++;this.abort?.abort();this.adapter?.cancel?.();this.channel=channel;this.available=null;this.downloaded=null;this.error=null;this.state='idle';
  fs.mkdirSync(this.dataDir,{recursive:true});const tmp=this.settingsFile+'.'+randomUUID()+'.tmp';fs.writeFileSync(tmp,JSON.stringify({channel}),{mode:0o600,flag:'wx'});fs.renameSync(tmp,this.settingsFile);return this.publish();
 }
 eligible(info){return compareSemver(info.version,this.version)>0&&(this.channel==='beta'||!semver.prerelease(info.version));}
 async check({automatic=false}={}){
  if(automatic&&updaterSuppressed())return this.snapshot();if(this.installing)throw fault('UPDATE_INSTALLING');
  if(this.busy)return this.pending;this.busy=true;const epoch=this.epoch;this.state='checking';this.error=null;this.publish();this.abort=new AbortController();
  this.pending=(async()=>{try{
   let info,native;
   if(this.adapter?.check){native=await this.adapter.check(this.channel);if(!native?.info){if(epoch===this.epoch){this.state=this.downloaded?'ready':'idle';this.publish();}return this.snapshot();}info=parseUpdateFeed(native.info,{base:native.base||'https://github.com/',platform:this.platform,allowLoopback:this.allowLoopback});}
   else {if(!this.feedBase)throw fault('UPDATE_UNAVAILABLE');const url=validateUpdateUrl((this.channel==='stable'?'latest.yml':'beta.yml'),{base:this.feedBase,allowLoopback:this.allowLoopback});const res=await this.fetch(url,{signal:this.abort.signal,redirect:'error'});if(!res.ok)throw fault('UPDATE_HTTP_FAILED');const len=Number(res.headers.get('content-length')||0);if(len>1024*1024)throw fault('UPDATE_FEED_TOO_LARGE');let text='';for await(const chunk of res.body){text+=Buffer.from(chunk).toString('utf8');if(Buffer.byteLength(text)>1024*1024)throw fault('UPDATE_FEED_TOO_LARGE');}info=parseUpdateFeed(text,{base:url,platform:this.platform,allowLoopback:this.allowLoopback});}
   if(epoch!==this.epoch)return this.snapshot();
   if(!this.eligible(info)){native?.cancel?.();this.available=null;this.downloaded=null;this.state='idle';return this.publish();}
   this.available=info;this.state='available';this.publish();
   if(native?.download){this.state='downloading';this.publish();const paths=await native.download;if(epoch!==this.epoch)return this.snapshot();const file=paths?.find(p=>path.extname(p).toLowerCase()===path.extname(new URL(info.url).pathname).toLowerCase())||paths?.[0];await this.acceptDownload(file,info,epoch);}
   else await this.download();return this.snapshot();
  }catch(e){if(epoch!==this.epoch)return this.snapshot();this.state=this.downloaded?'ready':'error';this.error=e.code?.startsWith('UPDATE_')?e.code:'UPDATE_CHECK_FAILED';return this.publish();}finally{this.busy=false;}})();return this.pending;
 }
 async acceptDownload(file,info,epoch){if(!file||!fs.existsSync(file)||await hashUpdate(file)!==info.sha512)throw fault('UPDATE_CHECKSUM_MISMATCH');if(epoch!==this.epoch)return this.snapshot();if(info.size&&fs.statSync(file).size!==info.size)throw fault('UPDATE_SIZE_MISMATCH');this.downloaded={...info,path:file,epoch};this.error=null;this.state='ready';return this.publish();}
 async download(){
  if(!this.available)throw fault('UPDATE_NOT_AVAILABLE');if(this.downloadTask)return this.downloadTask;
  const epoch=this.epoch,info={...this.available};this.state='downloading';this.publish();this.abort ||=new AbortController();
  this.downloadTask=(async()=>{const dir=path.join(this.dataDir,'updates');fs.mkdirSync(dir,{recursive:true});if(fs.realpathSync(dir)!==path.join(fs.realpathSync(this.dataDir),'updates'))throw fault('UPDATE_PATH_ESCAPE');const file=path.join(dir,randomUUID()+path.extname(new URL(info.url).pathname)),part=file+'.part';
   try{const res=await this.fetch(validateUpdateUrl(info.url,{allowLoopback:this.allowLoopback}),{signal:this.abort.signal,redirect:'error'});if(!res.ok||!res.body)throw fault('UPDATE_HTTP_FAILED');let count=0;const fd=await fs.promises.open(part,'wx',0o600);try{for await(const chunk of res.body){count+=chunk.length;if(count>(info.size||5*1024**3))throw fault('UPDATE_SIZE_MISMATCH');await fd.write(Buffer.from(chunk));}}finally{await fd.close();}await this.acceptDownload(part,info,epoch);if(epoch!==this.epoch){fs.rmSync(part,{force:true});return this.snapshot();}fs.renameSync(part,file);this.downloaded.path=file;return this.publish();}
   catch(e){fs.rmSync(part,{force:true});if(epoch===this.epoch){this.error=e.code||'UPDATE_DOWNLOAD_FAILED';this.state='error';this.publish();}throw e;}
   finally{this.downloadTask=null;}
  })();return this.downloadTask;
 }
 async installUpdate(){
  if(this.installing)return {ok:false,code:'UPDATE_INSTALLING'};const refuse=()=>{const blockers=this.getActiveBlockers();return blockers.length?{ok:false,code:'UPDATE_BLOCKED_BUSY',blockers}:null;};
  let blocked=refuse();if(blocked)return blocked;const d=this.downloaded;if(!d||d.epoch!==this.epoch||!this.eligible(d))return {ok:false,code:'UPDATE_NOT_READY'};
  if(!this.adapter?.quitAndInstall)return {ok:false,code:'UPDATE_INSTALL_UNAVAILABLE'};
  if(await hashUpdate(d.path).catch(()=>null)!==d.sha512)return {ok:false,code:'UPDATE_CHECKSUM_MISMATCH'};
  blocked=refuse();if(blocked)return blocked;if(this.installing)return {ok:false,code:'UPDATE_INSTALLING'};if(d!==this.downloaded||d.epoch!==this.epoch)return {ok:false,code:'UPDATE_NOT_READY'};
  if(this.adapter.matchesDownload&&!this.adapter.matchesDownload(d.path,d.version))return {ok:false,code:'UPDATE_NATIVE_STATE_CHANGED'};
  this.installing=true;this.state='installing';this.publish();try{this.adapter.quitAndInstall(false,true);return {ok:true};}catch{this.installing=false;this.state='ready';this.error='UPDATE_INSTALL_FAILED';this.publish();return {ok:false,code:this.error};}
 }
 start(){if(updaterSuppressed()||!this.adapter)return;this.timer=setTimeout(()=>void this.check({automatic:true}),5000);this.timer.unref?.();this.interval=setInterval(()=>void this.check({automatic:true}),4*60*60*1000);this.interval.unref?.();}
 close(){clearTimeout(this.timer);clearInterval(this.interval);this.abort?.abort();this.adapter?.cancel?.();}
}

// Native updater validates code signatures and supports differential downloads. Never install on quit.
export function createElectronUpdaterAdapter(autoUpdater){
 autoUpdater.autoInstallOnAppQuit=false;autoUpdater.autoDownload=true;autoUpdater.allowDowngrade=false;autoUpdater.disableWebInstaller=true;autoUpdater.logger=null;
 let token,serial=Promise.resolve();return {autoInstallOnAppQuit:false,autoDownload:true,allowDowngrade:false,cancel:()=>token?.cancel(),
  check(channel){const run=async()=>{autoUpdater.channel=channel==='stable'?'latest':'beta';autoUpdater.allowPrerelease=channel==='beta';autoUpdater.allowDowngrade=false;const result=await autoUpdater.checkForUpdates();token=result?.cancellationToken;const download=result?.downloadPromise;download?.catch(()=>{});return result?.isUpdateAvailable?{info:result.updateInfo,download,cancel:()=>token?.cancel()}:null;};const next=serial.then(run,run);serial=next.then(async r=>{await r?.download?.catch(()=>{});},()=>{});return next;},
  matchesDownload:(file,version)=>{const current=autoUpdater.installerPath||autoUpdater.downloadedUpdateHelper?.file;return Boolean(current&&path.resolve(current)===path.resolve(file)&&autoUpdater.updateInfoAndProvider?.info?.version===version);},
  quitAndInstall:(...args)=>autoUpdater.quitAndInstall(...args),
 };
}
