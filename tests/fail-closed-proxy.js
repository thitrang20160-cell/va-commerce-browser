import assert from 'node:assert/strict';
import test from 'node:test';
import http from 'node:http';
import net from 'node:net';
import {once} from 'node:events';
import {createProxyAuthBridge} from '../src/proxy-auth-bridge.js';
import {LocalElectronRuntime,isLocalRuntimeUrl} from '../src/env-runtime.js';
import {parseProxyEndpoint,normalizeNetworkProxyConfig,checkSessionEgress,toElectronProxyConfig} from '../src/network-proxy.js';
const profile=id=>({id,partition:'persist:profile_'+id,network:{mode:'fixed_servers',proxy_rules:'http://127.0.0.1:3128',bypass_rules:'<local>',fail_closed:true,credential_ref:'vault://proxy/'+id},env:{webrtc_policy:'disable_non_proxied_udp',timezone:'auto',locale:'en-US',accept_language:'en-US,en;q=0.9',viewport_preset:'default'},egress_last_check:{timezone:'America/New_York'}});
function session(){const hooks={},calls=[];return {hooks,calls,webRequest:{onBeforeRequest:fn=>hooks.request=fn,onBeforeSendHeaders:fn=>hooks.headers=fn,onErrorOccurred:fn=>hooks.error=fn},getUserAgent:()=> 'Mozilla/5.0 Electron/45.0 Safari/537.36',setUserAgent:ua=>calls.push(['ua',ua]),setWebRTCIPHandlingPolicy:v=>calls.push(['webrtc',v]),setProxy:async cfg=>calls.push(['proxy',cfg]),closeAllConnections:async()=>{}};}
const response=ip=>({ok:true,json:async()=>({ip,country_code:'US',timezone:'America/New_York',asn:'AS123'})});
test('Proxy endpoints support schemes and reject credentials, unsupported protocols and controls',()=>{
  for(const scheme of ['http','https','socks5','socks5h']){const raw={mode:'fixed_servers',proxy_rules:`${scheme}://127.0.0.1:3128`,fail_closed:true};assert.equal(normalizeNetworkProxyConfig(raw).mode,'fixed_servers');assert.equal(parseProxyEndpoint(raw.proxy_rules).port,3128);}
  for(const value of ['http://user:password@host:3128','ftp://host:21','http://host:80/path','http://host:80\n'])assert.equal(parseProxyEndpoint(value),null);
  assert.equal(parseProxyEndpoint('http=127.0.0.1:3128;https=127.0.0.1:3128').host,'127.0.0.1');
  assert.equal(toElectronProxyConfig({mode:'fixed_servers',proxy_rules:'http://127.0.0.1:3128',fail_closed:true,bypass_rules:'*'}).proxyBypassRules,'<local>');
});
test('Egress uses the session fetch, validates probes and redacts remote errors',async()=>{
  const s={fetch:async()=>response('203.0.113.10')};assert.equal((await checkSessionEgress(s)).ip,'203.0.113.10');
  assert.equal((await checkSessionEgress(s,{probeUrl:'http://external.example'})).error,'EGRESS_PROBE_URL_INVALID');
  const result=await checkSessionEgress(s,{fetchImpl:async()=>{throw Error('username:private-password@host?token=private');}});assert.equal(result.error,'EGRESS_PROBE_FAILED');assert(!JSON.stringify(result).includes('private'));
  assert.equal((await checkSessionEgress(s,{fetchImpl:()=>new Promise(()=>{}),timeoutMs:50})).error,'EGRESS_TIMEOUT');
});
test('Runtime initializes each partition once and blocks all external protocols until a successful probe',async()=>{
  const a=session(),b=session();let initialized=0,healthy=false;
  const runtime=new LocalElectronRuntime({sessionFactory:p=>p.endsWith('alpha')?a:b,onSessionInit:()=>initialized++,probeOptions:{fetchImpl:async()=>{if(!healthy)throw Error();return response('203.0.113.1');}}});
  const p=profile('alpha');await Promise.all([runtime.ensureSession(p),runtime.ensureSession(p)]);assert.equal(initialized,1);assert(runtime.isFailClosedBlocked('alpha'));
  for(const url of ['https://example.com/?token=secret','http://example.com','ws://example.com','wss://example.com'])a.hooks.request({url},result=>assert(result.cancel));
  assert(!runtime.status('alpha').last_blocked_url.includes('?'));
  for(const url of ['about:blank','data:text/plain,ok','file:///tmp/demo','http://127.0.0.1:1/demo','http://[::1]/demo'])a.hooks.request({url},result=>assert(!result.cancel));
  assert(!isLocalRuntimeUrl('https://localhost.evil.com'));
  a.hooks.headers({requestHeaders:{'accept-language':'wrong'}},result=>assert.equal(result.requestHeaders['Accept-Language'],'en-US,en;q=0.9'));
  healthy=true;assert((await runtime.checkEgress(p)).ok);assert(!runtime.isFailClosedBlocked('alpha'));
  await runtime.ensureSession(profile('beta'));assert.equal(initialized,2);a.hooks.error({error:'net::ERR_PROXY_CONNECTION_FAILED'});assert(runtime.isFailClosedBlocked('alpha'));assert(!runtime.isFailClosedBlocked('beta'));
});
test('Proxy authentication is scoped to exact session/host and refuses cross-profile credentials and retry loops',async()=>{
  const a=session(),b=session(),reads=[];const runtime=new LocalElectronRuntime({sessionFactory:p=>p.endsWith('alpha')?a:b,secretVault:{get:async key=>{reads.push(key);return {username:key,password:'private'};}},probeOptions:{fetchImpl:async()=>response('203.0.113.1')}});
  const alpha=profile('alpha'),beta=profile('beta');await runtime.ensureSession(alpha);await runtime.ensureSession(beta);
  async function login(s,host='127.0.0.1'){let prevented=false,args;await runtime.handleProxyLogin({preventDefault(){prevented=true;}},{session:s},{},{isProxy:true,host,port:3128},(...values)=>args=values);assert(prevented);return args;}
  assert.deepEqual(await login(a),['proxy/alpha','private']);assert.deepEqual(await login(b),['proxy/beta','private']);assert.deepEqual(reads,['proxy/alpha','proxy/beta']);
  assert.deepEqual(await login(a,'unrelated.example'),[]);await login(a);assert.deepEqual(await login(a),[]);
  beta.network.credential_ref='vault://proxy/alpha';await runtime.applyProxy(beta);assert.deepEqual(await login(b),[]);
});
test('Runtime applies clean CDP timezone/locale and keeps fail-closed on setProxy failures',async()=>{
  const s=session();s.setProxy=async()=>{throw Error('private details');};const runtime=new LocalElectronRuntime({sessionFactory:()=>s});const p=profile('alpha');await runtime.ensureSession(p);assert(runtime.isFailClosedBlocked('alpha'));
  const commands=[];await runtime.applyTabCdpOverrides({debugger:{isAttached:()=>true,sendCommand:async(...args)=>commands.push(args)}},p);
  assert(commands.some(([name,args])=>name==='Emulation.setTimezoneOverride'&&args.timezoneId==='America/New_York'));assert(commands.some(([name,args])=>name==='Emulation.setLocaleOverride'&&args.locale==='en-US'));
});

test('Authenticated SOCKS transport performs upstream RFC 1929 and carries HTTP and CONNECT without leaking auth to targets',async t=>{
  const sockets=new Set(),credentials=[],destinations=[];
  const track=socket=>{sockets.add(socket);socket.on('error',()=>{});socket.once('close',()=>sockets.delete(socket));return socket;};
  const target=http.createServer((req,res)=>{assert.equal(req.headers['proxy-authorization'],undefined);res.end('through-authenticated-proxy');});
  target.on('connection',track);target.listen(0,'127.0.0.1');await once(target,'listening');
  const upstream=net.createServer(socket=>{
    track(socket);let buffer=Buffer.alloc(0),step=0;
    const receive=chunk=>{
      buffer=Buffer.concat([buffer,chunk]);
      while(true){
        if(step===0){if(buffer.length<3)return;assert.deepEqual([...buffer.subarray(0,3)],[5,1,2]);buffer=buffer.subarray(3);socket.write(Buffer.from([5,2]));step=1;}
        else if(step===1){if(buffer.length<2)return;const userLen=buffer[1];if(buffer.length<3+userLen)return;const passLen=buffer[2+userLen];if(buffer.length<3+userLen+passLen)return;
          credentials.push([buffer.subarray(2,2+userLen).toString(),buffer.subarray(3+userLen,3+userLen+passLen).toString()]);buffer=buffer.subarray(3+userLen+passLen);socket.write(Buffer.from([1,0]));step=2;}
        else {if(buffer.length<5)return;const length=buffer[4];if(buffer.length<7+length)return;const hostname=buffer.subarray(5,5+length).toString(),port=buffer.readUInt16BE(5+length);destinations.push(hostname);
          buffer=buffer.subarray(7+length);socket.removeListener('data',receive);const remote=track(net.connect({host:'127.0.0.1',port}));remote.once('connect',()=>{socket.write(Buffer.from([5,0,0,1,127,0,0,1,0,0]));if(buffer.length)remote.write(buffer);socket.pipe(remote);remote.pipe(socket);});socket.once('close',()=>remote.destroy());return;}
      }
    };socket.on('data',receive);
  });
  upstream.listen(0,'127.0.0.1');await once(upstream,'listening');
  const bridge=await createProxyAuthBridge({endpoint:{host:'127.0.0.1',port:upstream.address().port},readCredential:async()=>({username:'scoped-user',password:'scoped-password'})});
  t.after(async()=>{bridge.close();for(const socket of sockets)socket.destroy();await Promise.all([new Promise(r=>upstream.close(r)),new Promise(r=>target.close(r))]);});
  const auth='Basic '+Buffer.from(bridge.username+':'+bridge.password).toString('base64');
  const fetchProxy=authentication=>new Promise((resolve,reject)=>{
    const req=http.request({host:'127.0.0.1',port:bridge.port,path:`http://fixture.invalid:${target.address().port}/demo`,headers:authentication?{'Proxy-Authorization':authentication}:{}},res=>{let text='';res.on('data',v=>text+=v);res.on('end',()=>resolve({status:res.statusCode,text}));});req.on('error',reject);req.end();
  });
  assert.equal((await fetchProxy()).status,407);assert.equal(credentials.length,0);
  assert.equal((await fetchProxy(auth)).text,'through-authenticated-proxy');
  const tunnel=track(net.connect({host:'127.0.0.1',port:bridge.port}));await once(tunnel,'connect');
  const text=await new Promise((resolve,reject)=>{let content='',sent=false;tunnel.on('error',reject);tunnel.on('data',chunk=>{content+=chunk;if(!sent&&content.includes('\r\n\r\n')){assert(content.startsWith('HTTP/1.1 200'));sent=true;tunnel.write('GET /demo HTTP/1.1\r\nHost: fixture.invalid\r\nConnection: close\r\n\r\n');}if(content.includes('through-authenticated-proxy'))resolve(content);});tunnel.write(`CONNECT fixture.invalid:${target.address().port} HTTP/1.1\r\nProxy-Authorization: ${auth}\r\n\r\n`);});
  assert(text.includes('through-authenticated-proxy'));assert.equal(credentials.length,2);
  assert(credentials.every(row=>row[0]==='scoped-user'&&row[1]==='scoped-password'));assert.deepEqual(destinations,['fixture.invalid','fixture.invalid']);
});
