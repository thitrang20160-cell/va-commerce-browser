import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {randomUUID} from 'node:crypto';
const ids=new Set(['cadquery','whisper_model','ffmpeg','sourcing_1688_cli','freecad']);
const validVersion=v=>/^\d+\.\d+(?:\.\d+)?(?:[-\w.]*)$/.test(String(v))?String(v):'unknown';
// Strict construction, never serialize the raw store, logs, endpoint, path or environment.
export function buildDiagnostics({version,mode,dependencies={},hub={},errors={},receipts={}}={}) {
  return {schema:1,created_at:new Date().toISOString(),system:{platform:process.platform,arch:process.arch,os_release:os.release(),node:validVersion(process.versions.node),electron:validVersion(process.versions.electron),app_version:validVersion(version)},mode:mode==='internal'?'internal':'oss',
    dependencies:[...(dependencies.items||[]),...(dependencies.optional_items||[])].filter(d=>ids.has(d.id)).map(d=>({id:d.id,installed:d.installed===true,custom_bound:d.custom_bound===true,installing:d.installing===true})),
    hub:(hub.services||[]).map((s,i)=>({slot:i+1,custom:s.custom===true,enabled:s.enabled===true,health:['healthy','degraded','offline'].includes(s.health)?s.health:'untested',tool_count:Array.isArray(s.tools)?s.tools.length:0,latency_ms:Number.isFinite(s.latency_ms)?Math.max(0,s.latency_ms):null})),
    recent_errors:{total:Number.isSafeInteger(errors.total)&&errors.total>=0?errors.total:0},receipts:{total:Number.isSafeInteger(receipts.total)&&receipts.total>=0?receipts.total:0,unknown:Number.isSafeInteger(receipts.unknown)&&receipts.unknown>=0?receipts.unknown:0},
  };
}
export function exportDiagnostics(dataDir,opts) {
  fs.mkdirSync(dataDir,{recursive:true});const root=fs.realpathSync(dataDir),out=path.join(root,'exports');
  fs.mkdirSync(out,{recursive:true});if(fs.realpathSync(out)!==out)throw Error('DIAGNOSTICS_PATH_ESCAPE');
  const file=path.join(out,'va-diagnostics-'+Date.now()+'-'+randomUUID().slice(0,8)+'.json'),tmp=file+'.tmp';
  fs.writeFileSync(tmp,JSON.stringify(buildDiagnostics(opts),null,2),{flag:'wx',mode:0o600});fs.renameSync(tmp,file);return {path:file};
}
