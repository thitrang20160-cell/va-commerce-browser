import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';

export function systemAppDataDir() {
  const home = os.homedir();
  if (process.platform === 'win32') {
    return process.env.APPDATA || path.join(home, 'AppData', 'Roaming');
  }
  if (process.platform === 'darwin') {
    return path.join(home, 'Library', 'Application Support');
  }
  return process.env.XDG_CONFIG_HOME || path.join(home, '.config');
}

export function defaultProfileName(mode = 'internal') {
  return mode === 'oss' ? 'VA Commerce Browser OSS' : 'VaMoon Browser';
}

export function appIdForMode(mode='internal'){return mode==='oss'?'com.vamoon.commerce-browser':'com.vamoon.commerce-browser.pro';}
export function defaultServicePort(mode='internal'){return mode==='oss'?18774:18773;}
export function editionMode(edition){return edition==='pro'?'internal':edition==='oss'?'oss':null;}
// CLI children use system Node, which cannot traverse an Electron ASAR archive.
export function physicalRuntimeRoot(root){return root.replace(/\.asar(?=$|[\\/])/i,'.asar.unpacked');}

export function packagedExecutable(root){
 if(process.env.APPIMAGE&&path.isAbsolute(process.env.APPIMAGE)&&fs.existsSync(process.env.APPIMAGE))return process.env.APPIMAGE;
 if(!root.endsWith('app.asar.unpacked'))return null;
 try{const pkg=JSON.parse(fs.readFileSync(path.join(root,'package.json'),'utf8'));const resources=path.dirname(root);
  const file=process.platform==='darwin'?path.resolve(resources,'../MacOS',pkg.productName):path.resolve(resources,'..',(process.platform==='win32'?pkg.productName+'.exe':pkg.name));
  return fs.existsSync(file)?file:null;
 }catch{return null;}
}

// AppImage mounts are ephemeral. Keep its bundled CLI resources at a stable versioned path.
export function materializeCliRuntime(root,dataDir,version){
 if(!/^\d+\.\d+\.\d+(?:[-+][\w.-]+)?$/.test(version))throw Error('CLI_VERSION_INVALID');
 const cache=path.join(dataDir,'cli-runtime');fs.mkdirSync(cache,{recursive:true});if(fs.realpathSync(cache)!==path.join(fs.realpathSync(dataDir),'cli-runtime'))throw Error('CLI_PATH_ESCAPE');
 const dest=path.join(cache,version);if(fs.existsSync(dest)){if(fs.lstatSync(dest).isSymbolicLink())throw Error('CLI_PATH_ESCAPE');return dest;}
 const stage=fs.mkdtempSync(path.join(cache,'stage-'));
 try{for(const name of ['src','scripts','node_modules','package.json'])if(fs.existsSync(path.join(root,name)))fs.cpSync(path.join(root,name),path.join(stage,name),{recursive:true});fs.renameSync(stage,dest);return dest;}
 finally{if(fs.existsSync(stage))fs.rmSync(stage,{recursive:true,force:true});}
}

export function resolveDataDir({ explicitDir = null, mode = 'internal' } = {}) {
  return explicitDir || path.join(systemAppDataDir(), defaultProfileName(mode));
}

export function resolveDownloadDir({ explicitDir = null, electronDownloads = null, mode = 'internal' } = {}) {
  if (explicitDir) return explicitDir;
  const base = electronDownloads || path.join(os.homedir(), 'Downloads');
  return path.join(base, defaultProfileName(mode));
}

// Strip non-ASCII productName tokens (e.g. "VaMoon AI浏览器 -跨境电商/1.2.1") and "Electron/<ver>" from Electron's default UA
// so strict CDNs/WAFs (RFC 9110 ASCII header rules) do not reject JS/CSS module requests with HTML error pages.
export function sanitizeBrowserUserAgent(raw = '') {
  const str = String(raw || '');
  const prefix = str.match(/^(Mozilla\/5\.0 \([^)]+\) AppleWebKit\/[\d.]+ \(KHTML, like Gecko\))/)?.[1];
  const chrome = str.match(/\b(Chrome\/[\d.]+)/)?.[1];
  const safari = str.match(/\b(Safari\/[\d.]+)/)?.[1] || 'Safari/537.36';
  if (prefix && chrome && /^[\x20-\x7E]+$/.test(`${prefix} ${chrome} ${safari}`)) {
    return `${prefix} ${chrome} ${safari}`;
  }
  const cleaned = str
    .replace(/\s+\S*[^\x20-\x7E]\S*(?:\/\S+)?/g, '')
    .replace(/\s+(?:Electron|vamoon-agent-browser)\/\S+/gi, '')
    .replace(/[^\x20-\x7E]+/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
  return cleaned || 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36';
}
