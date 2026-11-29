import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';

export const EXPORT_COMMANDS = new Set(['export-open','export-reveal','export-copy-path']);
export const SAFE_OPEN_EXTENSIONS = new Set(['.html','.pdf','.csv','.json','.md','.txt','.png','.svg','.step','.stl','.dxf']);
export const safeOpenExtension = value => typeof value==='string' && SAFE_OPEN_EXTENSIONS.has(path.extname(value).toLowerCase());
const fault = code => Object.assign(new Error(code),{code});
const inside = (root,file) => {const rel=path.relative(root,file);return Boolean(rel)&&rel!=='..'&&!rel.startsWith('..'+path.sep)&&!path.isAbsolute(rel);};
function absoluteFile(value) {
  if(typeof value!=='string'||!value||value.length>8192||value.trim()!==value||/[\x00-\x1f\x7f]/.test(value)||!path.isAbsolute(value)||value.split(/[\\/]/).includes('..'))throw fault('EXPORT_PATH_DENIED');
  if(process.platform==='win32'&&(!/^[A-Za-z]:[\\/]/.test(value)||value.slice(2).includes(':')))throw fault('EXPORT_PATH_DENIED');
  return path.resolve(value);
}
export function resolveManagedExport(targetPath,{roots=[],allowOpen=false}={}) {
  const file=absoluteFile(targetPath);
  try {
    let accepted=null;
    for(const candidate of roots) {
      if(typeof candidate!=='string'||!path.isAbsolute(candidate))continue;
      const root=path.resolve(candidate);if(!inside(root,file)||!fs.existsSync(root))continue;
      // Check every component below the explicitly trusted root, including the root.
      let current=file,linked=false;
      for(;;){if(fs.lstatSync(current).isSymbolicLink()){linked=true;break;}if(path.relative(root,current)==='')break;const parent=path.dirname(current);if(parent===current)throw fault('EXPORT_PATH_DENIED');current=parent;}
      if(linked)continue;
      const real=fs.realpathSync(file),base=fs.realpathSync(root);
      if(!inside(base,real)||!fs.statSync(real).isFile())continue;
      accepted=real;break;
    }
    if(!accepted)throw fault('EXPORT_PATH_DENIED');
    if(allowOpen&&!safeOpenExtension(accepted))throw fault('EXPORT_OPEN_UNSAFE_EXT');
    return accepted;
  }catch(error){throw fault(error.code==='EXPORT_OPEN_UNSAFE_EXT'?error.code:'EXPORT_PATH_DENIED');}
}
export function recordLocalExport(engine,filePath,kind='document') {
  const real=resolveManagedExport(filePath,{roots:engine.managedExportRoots||[]});
  const prior=engine.downloads.find(row=>row.source==='export'&&row.path===real);
  const row={id:prior?.id||randomUUID(),tab_id:null,filename:path.basename(real),path:real,state:'completed',source:'export',kind:String(kind).replace(/[^\w-]/g,'').slice(0,40),created_at:new Date().toISOString(),can_open:safeOpenExtension(real)};
  const others=engine.downloads.filter(r=>r!==prior),active=others.filter(r=>r.state==='progressing'),history=others.filter(r=>r.state!=='progressing');
  // Keep active downloads intact, cap completed/cancelled history instead.
  engine.downloads=[...active,...[...history,row].slice(-100)];engine.emit?.();return row;
}
export async function runExportAction(command,targetPath,{roots,effects}) {
  if(!EXPORT_COMMANDS.has(command))throw fault('EXPORT_ACTION_DENIED');
  const file=resolveManagedExport(targetPath,{roots,allowOpen:command==='export-open'});
  if(command==='export-open'){const error=await effects.openPath(file);if(error)throw fault('EXPORT_OPEN_FAILED');return {opened:true,path:file};}
  if(command==='export-reveal'){await effects.showItemInFolder(file);return {shown:true,path:file};}
  await effects.writeText(file);return {copied:true,path:file};
}
