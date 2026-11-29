import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import os from 'node:os';
import {randomUUID} from 'node:crypto';
import {prepareReleaseConfig,isReleaseAsset} from '../build/prepare-release.mjs';
const target=process.argv[2];if(!['win','mac','linux'].includes(target))throw Error('Invalid build target');
const config=prepareReleaseConfig(JSON.parse(fs.readFileSync('build/electron-builder.oss.json','utf8')),target,process.env);
const temporary=path.join(os.tmpdir(),'va-release-'+randomUUID()+'.json');
const args=['--config',temporary,'--'+target,'--publish','never'];
const env={...process.env};
if(!env.CSC_LINK)env.CSC_IDENTITY_AUTO_DISCOVERY='false';
fs.writeFileSync(temporary,JSON.stringify(config),{mode:0o600,flag:'wx'});
let result;try{result=spawnSync(process.execPath,['node_modules/electron-builder/cli.js',...args],{stdio:'inherit',env});}finally{fs.rmSync(temporary,{force:true});}if(result.status!==0)process.exit(result.status||1);
const entries=[];for(const name of fs.readdirSync('dist').sort()){const file=path.join('dist',name);if(fs.statSync(file).isFile()&&isReleaseAsset(name)){const hash=createHash('sha256');for await(const chunk of fs.createReadStream(file))hash.update(chunk);entries.push(hash.digest('hex')+'  '+name);}}
if(!entries.length)throw Error('No release artifacts');fs.writeFileSync(`dist/SHA256SUMS-${target}.txt`,entries.join('\n')+'\n');
