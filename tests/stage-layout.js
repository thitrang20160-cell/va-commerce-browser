import test from 'node:test';
import fs from 'node:fs';
import { parseHTML } from 'linkedom';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { pathToFileURL } from 'node:url';
import { chromeLayout, stageLayout, STAGE_MODES } from '../src/chrome-layout.js';
import { WindowStage, createProfileBadgeIcon } from '../src/window-stage.js';
import { generateProfileId, formatProfileError } from '../src/ui/profile-form-utils.js';

test('Local typography keeps a readable floor, native smoothing and zero remote fonts', () => {
  const directory = new URL('../src/ui/', import.meta.url);
  const css = fs.readdirSync(directory).filter(name => name.endsWith('.css'));
  const withoutComments = text => text.replace(/\/\*[\s\S]*?\*\//g, '');
  for (const file of [...css, '../profile-preflight.js']) {
    const source = withoutComments(fs.readFileSync(new URL(file, directory), 'utf8'));
    for (const match of source.matchAll(/\bfont-size\s*:\s*(\d+(?:\.\d+)?)px\b/g)) assert(Number(match[1]) >= 12, file + ': ' + match[0]);
    // Include shorthand declarations so a component cannot silently bypass the floor.
    for (const match of source.matchAll(/(?<![\w-])font\s*:[^;{}]*?\b(\d+(?:\.\d+)?)px\b/g)) assert(Number(match[1]) >= 12, file + ': ' + match[0]);
    if (file.endsWith('.css')) {
      assert.doesNotMatch(source, /-webkit-font-smoothing\s*:\s*antialiased/i, file);
      assert.doesNotMatch(source, /@import\s+(?:url\(\s*)?['"]?https?:|fonts\.googleapis\.com/i, file);
    }
  }
  const tokens = fs.readFileSync(new URL('design-tokens.css', directory), 'utf8');
  assert.match(tokens, /--va-font\s*:[^;]*"Segoe UI Variable Text"/);
  assert.doesNotMatch(tokens, /Segoe UI Variable Display|Microsoft YaHei UI/);
  assert.match(tokens, /--va-text-xs\s*:\s*12px/);
  assert.match(tokens, /--va-text-base\s*:\s*14px/);
});

test('Stage modes preserve legacy geometry and keep valid slots separate from chrome and each other', () => {
  assert.deepEqual(chromeLayout(1400,900),{rail:68,top:96,panel:400,right:400,dock:0,page:{x:68,y:96,width:932,height:804}});
  for(const mode of STAGE_MODES)for(const sidebarOpen of [false,true])for(const splitRatio of [.25,.5,.75]){
    const bounds=stageLayout(1440,900,{mode,sidebarOpen,splitRatio,bannerHeight:34});
    assert.equal(bounds.slots.length,mode==='overview'?0:mode==='grid'?4:mode==='single'?1:2);
    assert.equal(bounds.stage.y,130);assert.deepEqual(bounds.page,bounds.slots[0]||bounds.stage);
    for(const slot of bounds.slots){assert(slot.x>=bounds.rail);assert(slot.y>=130);assert(slot.x+slot.width<=1440-bounds.right);assert(slot.y+slot.height<=900);}
    for(let i=0;i<bounds.slots.length;i++)for(let j=i+1;j<bounds.slots.length;j++){
      const a=bounds.slots[i],b=bounds.slots[j];assert(a.x+a.width<=b.x||b.x+b.width<=a.x||a.y+a.height<=b.y||b.y+b.height<=a.y);
    }
  }
});
test('Layout clamps banner, split ratio, gap and rejects no finite geometry',()=>{
  assert.deepEqual(stageLayout(1200,800,{mode:'split-h',splitRatio:0,gap:100,bannerHeight:200}),stageLayout(1200,800,{mode:'split-h',splitRatio:.25,gap:24,bannerHeight:120}));
  assert.equal(stageLayout(1200,800,{bannerHeight:-1}).banner,0);
  assert.equal(stageLayout(1200,800,{splitRatio:NaN}).slots[0].width,stageLayout(1200,800).slots[0].width);
});
function nativeWindow(){const w=new EventEmitter();w.views=[];w.destroyed=false;w.contentView={addChildView:v=>{w.views=w.views.filter(x=>x!==v);w.views.push(v);},removeChildView:v=>{w.views=w.views.filter(x=>x!==v);}};w.getContentSize=()=>[1080,740];w.isDestroyed=()=>w.destroyed;w.destroy=()=>{w.destroyed=true;w.emit('closed');};return w;}
const nativeView=()=>({setBounds(value){this.bounds=value;},setVisible(value){this.visible=value;}});
test('WindowStage binds unique valid IDs, manages actual view visibility, and reclaims only detached shells',()=>{
  const main=nativeWindow(),views=new Map(['a','b','c','d'].map(id=>[id,nativeView()]));let reclaimed;
  const stage=new WindowStage({mainWindow:main,availableIds:()=>[...views.keys()],getView:id=>views.get(id),windowFactory:nativeWindow,onReclaim:id=>reclaimed=id});
  stage.setLayout({mode:'grid',slotIds:['b','b','a']});assert.deepEqual(stage.slotIds,['b','a','c','d']);
  stage.applyMainLayout(main,stageLayout(1400,900,{mode:'grid'}),views);assert([...views.values()].every(v=>v.visible));
  stage.setLayout({mode:'overview'});stage.applyMainLayout(main,stageLayout(1400,900,{mode:'overview'}),views,new Set(['a']));assert([...views.values()].every(v=>!v.visible));
  stage.place('c','split_right');assert.deepEqual(stage.slotIds.slice(0,2),['b','c']);
  stage.detach('c');const shell=stage.detachedWindows.get('c').window;assert.equal(main.destroyed,false);assert.equal(views.get('c').bounds.width,1080);
  shell.emit('close',{preventDefault(){}});assert.equal(reclaimed,'c');assert.equal(shell.destroyed,true);assert.equal(main.destroyed,false);assert(!stage.detachedWindows.has('c'));
  assert.throws(()=>stage.setLayout({mode:'unknown'}),{code:'STAGE_LAYOUT_INVALID'});assert.throws(()=>stage.place('missing'),{code:'SURFACE_NOT_FOUND'});
});

test('Dock geometry preserves page space, clamps requested width and folds without changing preference', () => {
  for (const mode of STAGE_MODES) for (const width of [800, 979, 980, 1024, 1360, 1600]) for (const sidebarOpen of [false, true]) {
    const b = stageLayout(width, 900, { mode, sidebarOpen, leftDockOpen: true });
    assert.equal(b.stage.x, b.rail + b.dock);
    assert.equal(b.stage.width, width - b.rail - b.dock - b.right);
    if (width < 980) assert.equal(b.dock, 0);
    else assert(b.dock >= 180 && b.dock <= 280);
    for (const s of b.slots) { assert(s.x >= b.rail + b.dock); assert(s.x + s.width <= width - b.right); }
  }
  assert.equal(chromeLayout(980, 800, true, 600, 224).dock, 0);
  assert.equal(chromeLayout(1600, 800, false, 0, 900).dock, 280);
  assert.equal(chromeLayout(1600, 800, false, 0, 1).dock, 180);
  assert.equal(chromeLayout(1600, 800, false, 0, NaN).dock, 0);
  assert.equal(stageLayout(1360, 800).dock, 0);
});

test('Profile IDs handle localized names, digit prefixes, truncation and unique suffixes', () => {
  assert.equal(generateProfileId('光锥', ['default']), 'env-01');
  assert.equal(generateProfileId('光锥', ['env-01', 'env-02']), 'env-03');
  assert.equal(generateProfileId('US Store A', ['us-store-a']), 'us-store-a-2');
  assert.equal(generateProfileId('123 光锥'), 'env-123');
  assert.equal(generateProfileId('A'), 'a-01');
  for (const name of ['', '光锥', '美站 A', '123!', 'US Store A', 'a'.repeat(120)]) {
    const id = generateProfileId(name); assert.match(id, /^[a-z][a-z0-9_-]{1,39}$/); assert(id.length <= 32);
    assert.notEqual(generateProfileId(name, [id]), id);
  }
});

test('Profile errors unwrap IPC and validation data without reflecting JSON or user values', () => {
  const raw = `Error invoking remote method 'browser-ui': Error: [{"code":"invalid_format","path":["id"],"input":"PRIVATE"}]`;
  assert.match(formatProfileError(raw), /标识需以小写/); assert.match(formatProfileError(raw, true), /lowercase/);
  for (const code of ['PROFILE_EXISTS','PROFILE_NOT_FOUND','PROFILE_IN_USE','PROFILE_DEFAULT_PROTECTED','PROXY_COLLISION_DETECTED','PROXY_IN_COOLDOWN','PROXY_POOL_FORMAT_INVALID','PROXY_POOL_ENDPOINT_INVALID','PROVIDER_URL_INVALID','PROVIDER_CREDENTIAL_INVALID','PROVIDER_PAYMENT_APPROVAL_REQUIRED','PROVIDER_QUOTE_EXPIRED']) {
    for (const en of [false, true]) { const msg = formatProfileError(new Error('Error: ' + code), en); assert.doesNotMatch(msg, /PRIVATE|\[\{|Error invoking|_INVALID/); assert.notEqual(msg, code); }
  }
  assert.doesNotMatch(formatProfileError('[[PRIVATE malformed JSON'), /PRIVATE|\[/);
});

test('Badge bitmap has transparent rounded corners, exact identity color and safe fallback', () => {
  let bitmap, options;
  const image = createProfileBadgeIcon('#123456', 32, { createFromBuffer(buf, opts) { bitmap = buf; options = opts; return { isEmpty: () => false }; } });
  assert(image); assert.deepEqual(options, { width: 32, height: 32 }); assert.equal(bitmap.length, 32 * 32 * 4);
  assert.equal(bitmap[3], 0); assert.deepEqual([...bitmap.subarray((16 * 32 + 16) * 4, (16 * 32 + 16) * 4 + 4)], [0x56, 0x34, 0x12, 255]);
  assert.equal(createProfileBadgeIcon('bad', 32, {}), undefined);
  assert.equal(createProfileBadgeIcon('#000000', 32, { createFromBuffer() { throw Error('unsupported'); } }), undefined);
});

test('Detached identity shell is top-level, reserves header, scopes sender and keeps view across switches', async () => {
  const main = nativeWindow(), views = new Map(['a', 'b'].map(id => [id, nativeView()])); let options, reclaimed;
  const data = id => ({ profile: { id: 'env-01', name: '光锥', color: '#123456', country: 'US', mode: 'direct' }, tabs: [{id, title:'Page'}] });
  const stage = new WindowStage({ mainWindow: main, availableIds: () => [...views.keys()], getView: id => views.get(id), headerFile: 'header.html', preloadFile: 'preload.cjs', getHeaderState: data,
    onReclaim: id => reclaimed = id, windowFactory(opts) {
      options = opts; const w = nativeWindow(); w.webContents = new EventEmitter(); w.webContents.mainFrame = {}; w.webContents.setWindowOpenHandler = () => {}; w.webContents.send = () => {}; w.webContents.getURL = () => pathToFileURL('header.html').href;
      w.loadFile = async () => {}; w.setAppDetails = () => { throw Error('unsupported shell'); }; w.setTitle = value => w.title = value; return w;
    } });
  stage.detach('a'); const row = stage.detachedWindows.get('a'); await row.ready;
  assert(!Object.hasOwn(options, 'parent')); assert.equal(options.webPreferences.preload, 'preload.cjs'); assert.equal(views.get('a').bounds.y, 36); assert.equal(views.get('a').bounds.height, 704); assert.match(row.window.title, /\[光锥 · US\]/);
  assert(stage.detachedSender({sender:row.window.webContents, senderFrame:row.window.webContents.mainFrame}));
  assert.equal(stage.detachedSender({sender:row.window.webContents,senderFrame:{}}), null);
  stage.switchDetached('a', 'b'); assert.equal(reclaimed, 'a'); assert.equal(stage.detachedWindows.get('b').window, row.window); assert.equal(views.get('b').bounds.y, 36);
  row.window.emit('close', { preventDefault() {} }); assert.equal(reclaimed, 'b'); assert(main.views.includes(views.get('a')) && main.views.includes(views.get('b')));
});

// Inspect the actual top-level option keys; show:false alone is not an exemption.
function windowOptions(source) {
  const masked = source.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*|'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|`(?:\\.|[^`\\])*`/g, value => ' '.repeat(value.length));
  const rows = [];
  for (const match of masked.matchAll(/(?:new (?:electron\.)?BrowserWindow|this\.windowFactory)\s*\(\s*\{/g)) {
    const start = match.index + match[0].lastIndexOf('{'); let depth = 0, end = start;
    for (; end < masked.length; end++) { if (masked[end] === '{') depth++; if (masked[end] === '}' && --depth === 0) break; }
    // Recompute depth without modifying it for non-closing tokens.
    depth = 0; const keys = [];
    for (let i = start; i <= end; i++) {
      if (masked[i] === '{') depth++;
      if (masked[i] === '}') depth--;
      if (depth === 1 && (i === start || masked[i] === ',' || masked[i] === '{')) {
        const key = masked.slice(i + 1, end).match(/^\s*([a-zA-Z_][\w]*)\s*:/); if (key) keys.push(key[1]);
      }
    }
    rows.push({ source: source.slice(start, end + 1), keys });
  }
  return rows;
}
test('Every visible BrowserWindow explicitly uses a frameless shell and a real icon, including factory shells', () => {
  let visible = 0, offline = 0;
  const directory = new URL('../src/', import.meta.url);
  const bridgeUrl = new URL('../packs/commerce/desktop-bridge.js', import.meta.url);
  const hasCommerce = fs.existsSync(bridgeUrl);
  const targets = fs.readdirSync(directory).filter(name => name.endsWith('.js')).map(name => ({ name, url: new URL(name, directory) }));
  if (hasCommerce) targets.push({ name: 'desktop-bridge.js', url: bridgeUrl });
  for (const { name: file, url } of targets) {
    const source = fs.readFileSync(url, 'utf8');
    for (const match of source.matchAll(/new (?:electron\.)?BrowserWindow\s*\(\s*/g)) {
      assert(source[match.index + match[0].length] === '{' || (file === 'window-stage.js' && source.slice(match.index + match[0].length).startsWith('options)')), file + ': uninspected window options');
    }
    for (const options of windowOptions(source)) {
      const hiddenRenderer = (file === 'main.js' || file === 'desktop-bridge.js') && /show\s*:\s*false/.test(options.source) &&
        (/session\s*:\s*reportSession/.test(options.source) || /partition\s*:\s*'cad-offline-render'/.test(options.source));
      if (hiddenRenderer) { offline++; continue; }
      visible++; assert(options.keys.includes('frame') && /\bframe\s*:\s*false/.test(options.source), file + ': missing frame:false');
      assert(options.keys.includes('icon') && /\bicon\s*:\s*(?:badgeIcon\s*\|\|\s*)?windowIcon/.test(options.source), file + ': missing icon');
    }
  }
  assert.equal(visible, hasCommerce ? 11 : 7); assert.equal(offline, hasCommerce ? 2 : 0);
});
test('All new titlebars preserve close IDs, local CSP assets, and one control group', () => {
  const hasCommerce = fs.existsSync(new URL('../packs/commerce/desktop-bridge.js', import.meta.url));
  const pages = ['command-deck','profile-modal','mailbox','onboarding-modal','detached-header', ...(hasCommerce ? ['preview-modal','asin-monitor','boutique-board'] : [])];
  for (const page of pages) {
    const { document } = parseHTML(fs.readFileSync(new URL('../src/ui/' + page + '.html', import.meta.url), 'utf8'));
    assert(document.documentElement.classList.contains('frameless-window'), page);
    assert.equal(document.querySelectorAll('[data-window-controls]').length, 1, page);
    assert.equal(document.querySelectorAll('.va-titlebar-drag').length, 1, page);
    assert(document.querySelector('script[src="window-frame.js"]')); assert(document.querySelector('script[src="ui-icons.js"]'));
    assert(document.querySelector('link[href="design-tokens.css"]'));
    assert(document.querySelector('meta[http-equiv="Content-Security-Policy"]').content.includes("script-src 'self'"));
    if (!['onboarding-modal','detached-header'].includes(page)) assert.equal(document.querySelectorAll(page === 'mailbox' ? '#mail-close' : '#close').length, 1);
  }
});
