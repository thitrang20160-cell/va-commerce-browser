import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { SurfaceRegistry, SURFACE_CSP, parseSurfaceInput, sanitizeSurfaceSvg } from '../src/surface-registry.js';

function fixture(){
  const sessions=[];
  const registry=new SurfaceRegistry({sessionFactory:partition=>{const session={partition,setProxy:async config=>{session.proxy=config;},setPermissionRequestHandler:handler=>{session.requestPermission=handler;},setPermissionCheckHandler:handler=>{session.checkPermission=handler;},protocol:{handle:async(_scheme,handler)=>{session.handler=handler;}},webRequest:{onBeforeRequest:handler=>{session.guard=handler;}}};sessions.push(session);return session;},
    viewFactory:options=>{const wc=new EventEmitter();wc.mainFrame={};wc.isDestroyed=()=>false;wc.setWebRTCIPHandlingPolicy=value=>{wc.rtcPolicy=value;};wc.setWindowOpenHandler=handler=>{wc.openHandler=handler;};wc.loadURL=async value=>{wc.url=value;};wc.close=()=>wc.emit('destroyed');wc.send=(name,payload)=>{wc.sent={name,payload};};return {options,webContents:wc};}});
  return {registry,sessions};
}
test('All generic renderer output escapes data; SVG uses a strict allowlist and image URLs require safe sources',()=>{
  const {registry}=fixture();assert.equal(registry.listRenderers().length,8);
  for(const [name,data]of [['text','<script>unsafe()</script>'],['markdown','# <img src=x onerror=unsafe()>'],['table',{columns:['a'],rows:[['<script>unsafe()</script>']]}],['diff','+ <script>unsafe()</script>'],['workflow',{title:'<script>unsafe()</script>',stages:[{label:'<img onerror=x>'}]}]]){
    assert(!registry.getRenderer(name).render(data).includes('<script>'));assert(!registry.getRenderer(name).render(data).includes('<img onerror='));
  }
  const svg=sanitizeSurfaceSvg('<svg viewBox="0 0 50 50" onload="unsafe()"><script>unsafe()</script><foreignObject><div>bad</div></foreignObject><use href="https://external.invalid/x"/><rect width="20" height="20" fill="url(https://external.invalid/p)"/></svg>');
  assert(!/script|foreignObject|onload|https:/.test(svg));assert(svg.includes('<rect'));
  assert.throws(()=>sanitizeSurfaceSvg('<!DOCTYPE svg [<!ENTITY x "bad">]><svg/>'));
  assert.throws(()=>registry.getRenderer('image').render('https://external.invalid/image.png'),{code:'SURFACE_IMAGE_INVALID'});
  assert.throws(()=>registry.registerRenderer('text',{render:()=>''}),{code:'SURFACE_RENDERER_INVALID'});
});
test('App creation enforces byte size, temporary partition, sandbox flags, response CSP and network denial',async()=>{
  const {registry,sessions}=fixture();const descriptor=await registry.open({type:'app',html:'<button>Confirm</button>'},'unit');const row=registry.require(descriptor.id),prefs=row.view.options.webPreferences;
  assert(prefs.partition.startsWith('temp:surface_'));assert.equal(prefs.sandbox,true);assert.equal(prefs.nodeIntegration,false);assert.equal(prefs.contextIsolation,true);assert.equal(prefs.webSecurity,true);
  assert.equal(row.view.webContents.rtcPolicy,'disable_non_proxied_udp');assert.equal(sessions[0].proxy.mode,'fixed_servers');assert.equal(sessions[0].proxy.proxyBypassRules,'<-loopback>');
  assert.equal(sessions[0].checkPermission(),false);sessions[0].requestPermission(null,'media',value=>assert.equal(value,false));
  const response=await sessions[0].handler({url:row.url});assert.equal(response.headers.get('content-security-policy'),SURFACE_CSP);
  for(const url of ['https://external.invalid','file:///tmp/private','ws://127.0.0.1:123'])sessions[0].guard({url},value=>assert(value.cancel));
  sessions[0].guard({url:'data:image/png;base64,AA=='},value=>assert(!value.cancel));
  assert.equal(row.view.webContents.openHandler().action,'deny');
  await assert.rejects(()=>registry.open({type:'app',html:'密'.repeat(100000)}),{code:'SURFACE_HTML_INVALID'});
  await assert.rejects(()=>registry.open({type:'remote',html:''}),{code:'SURFACE_TYPE_UNSUPPORTED'});
  assert.equal(JSON.stringify(registry.list()).includes('Confirm'),false);
});
test('Input IPC is bound to the exact surface and frame, supports cursors, timeout and close without replaying actions',async()=>{
  const {registry}=fixture(),row=await registry.open({type:'app',html:'<p>Ready</p>'},'unit'),wc=registry.require(row.id).view.webContents;
  const event={sender:wc,senderFrame:wc.mainFrame};
  assert.throws(()=>registry.submit({sender:{},senderFrame:{}},'{}'),{code:'SURFACE_SENDER_DENIED'});
  assert.throws(()=>registry.submit({sender:wc,senderFrame:{}},'{}'),{code:'SURFACE_SENDER_DENIED'});
  assert.throws(()=>parseSurfaceInput('x'.repeat(65537)),{code:'SURFACE_INPUT_INVALID'});
  const waiting=registry.waitInput(row.id,{afterSeq:0});registry.submit(event,JSON.stringify({choice:'selected'}));
  const result=await waiting;assert(result.matched);assert.equal(result.event.payload.choice,'selected');assert.equal(result.next_seq,1);
  assert.equal((await registry.waitInput(row.id,{afterSeq:1,timeoutMs:1})).matched,false);
  for(let n=0;n<60;n++)registry.submit(event,JSON.stringify({n}));assert.equal(registry.require(row.id).events.length,50);
  const closed=registry.waitInput(row.id,{afterSeq:61});registry.remove(row.id);assert.equal((await closed).matched,false);
});
test('Viewer updates preserve safe renderer behavior and app updates use a controlled message',async()=>{
  const {registry}=fixture();const view=await registry.open({type:'viewer',renderer:'markdown',data:'# Safe'});
  await registry.update(view.id,{data:'# Updated'});assert(registry.require(view.id).document.includes('Updated'));
  const app=await registry.open({type:'app',html:'<p>Ready</p>'});await registry.update(app.id,{data:{ready:true}});
  assert.deepEqual(registry.require(app.id).view.webContents.sent,{name:'surface-update',payload:{ready:true}});
});

test('Only a host-registered renderer can opt into scripts; default viewers retain script-src none', async () => {
  const { registry } = fixture();
  const normal = await registry.open({ type: 'viewer', renderer: 'text', data: 'safe', allowScripts: true });
  assert(registry.require(normal.id).csp.includes("script-src 'none'"));
  registry.registerRenderer('trusted-script-view', { allowScripts: true, render: () => '<script>window.ready=true</script>' });
  const scripted = await registry.open({ type: 'viewer', renderer: 'trusted-script-view' });
  assert.equal(registry.require(scripted.id).csp, SURFACE_CSP);
  assert(registry.require(scripted.id).csp.includes("connect-src 'none'"));
});
