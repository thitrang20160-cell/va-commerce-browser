import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
const fail=code=>Object.assign(new Error(code),{code});
// A partial is bound to its source and validator. Never concatenate different mirrors.
export async function downloadFile(spec,dest,{signal,onProgress=()=>{}}={}) {
  const part=dest+'.part',meta=part+'.json';fs.mkdirSync(path.dirname(dest),{recursive:true});
  for(const file of [dest,part,meta])if(fs.existsSync(file)&&fs.lstatSync(file).isSymbolicLink())throw fail('RUNTIME_PATH_ESCAPE');
  const expected=spec.sha256?.toLowerCase();if(expected&&!/^[a-f0-9]{64}$/.test(expected))throw fail('CHECKSUM_INVALID');
  let error;
  for(const url of spec.urls||[]) {
    signal?.throwIfAborted();
    let offset=fs.existsSync(part)?fs.statSync(part).size:0,previous={};
    try{previous=JSON.parse(fs.readFileSync(meta,'utf8'));}catch{}
    if(previous.url&&previous.url!==url)offset=0;
    const headers=offset?{Range:`bytes=${offset}-`}:{};
    if(offset&&previous.etag)headers['If-Range']=previous.etag;
    try {
      const res=await fetch(url,{headers,signal,redirect:'follow'});
      if(!res.ok||!res.body)throw fail('DOWNLOAD_HTTP_'+res.status);
      let total=Number(res.headers.get('content-length')||0),append=false;
      if(res.status===206){const match=/^bytes (\d+)-(\d+)\/(\d+)$/.exec(res.headers.get('content-range')||'');
        if(!offset||!match||Number(match[1])!==offset||Number(match[2])<offset||Number(match[3])!==Number(match[2])+1||(total&&total!==Number(match[2])-offset+1)) {await res.body.cancel();throw fail('CONTENT_RANGE_INVALID');}
        if(previous.etag&&res.headers.get('etag')!==previous.etag){await res.body.cancel();throw fail('DOWNLOAD_SOURCE_CHANGED');}
        total=Number(match[3]);append=true;
      } else if(res.status===200)offset=0;
      else {await res.body.cancel();throw fail('DOWNLOAD_STATUS_INVALID');}
      fs.writeFileSync(meta,JSON.stringify({url,etag:res.headers.get('etag')||''}),{mode:0o600});
      const file=await fs.promises.open(part,append?'a':'w',0o600);let received=offset;
      try{for await(const chunk of res.body){signal?.throwIfAborted();await file.write(Buffer.from(chunk));received+=chunk.length;onProgress(received,total);}}
      finally{await file.close();}
      if(total&&received!==total)throw fail('DOWNLOAD_INCOMPLETE');
      if(received<(spec.min_bytes||1024))throw fail('DOWNLOAD_INCOMPLETE');
      if(expected){const hash=createHash('sha256');for await(const chunk of fs.createReadStream(part))hash.update(chunk);
        if(hash.digest('hex')!==expected){fs.rmSync(part,{force:true});fs.rmSync(meta,{force:true});throw fail('CHECKSUM_MISMATCH');}}
      fs.renameSync(part,dest);fs.rmSync(meta,{force:true});return {bytes:received,resumed:append,sha256_verified:Boolean(expected)};
    }catch(e){error=e;if(signal?.aborted)throw e;if(['CHECKSUM_MISMATCH','CONTENT_RANGE_INVALID','DOWNLOAD_SOURCE_CHANGED'].includes(e.code))throw e;}
  }
  throw error||fail('DOWNLOAD_NO_SOURCE');
}
