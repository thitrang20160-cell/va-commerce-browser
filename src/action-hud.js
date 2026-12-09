const contexts = new WeakMap();
export function isActionHudNode(contents, backendId) { return contexts.get(contents)?.nodes.has(backendId) || false; }
export async function showActionHud(contents, { rect, client = '', action = '', color = '#4f8ef7', durationMs = 1600, epoch = 0 } = {}) {
  try {
    if (!contents || contents.isDestroyed() || !contents.debugger?.isAttached() || !rect ||
        !['x','y','width','height'].every(key => Number.isFinite(rect[key]))) return false;
    let cached = contexts.get(contents);
    if (!cached || cached.epoch !== epoch) {
      const { frameTree } = await contents.debugger.sendCommand('Page.getFrameTree');
      const { executionContextId } = await contents.debugger.sendCommand('Page.createIsolatedWorld', {
        frameId: frameTree.frame.id, worldName: 'vamoon-action-hud', grantUniveralAccess: false,
      });
      cached = { epoch, executionContextId, nodes: new Set() }; contexts.set(contents, cached);
    }
    const payload = { rect, client: String(client).slice(0,64), action: String(action).slice(0,64),
      color: /^#[a-fA-F0-9]{6}$/.test(color) ? color : '#4f8ef7', duration: Math.max(100, Math.min(10000, Number(durationMs) || 1600)) };
    const { result } = await contents.debugger.sendCommand('Runtime.evaluate', {
      contextId: cached.executionContextId, returnByValue: false,
      expression: `((p)=>{
        document.querySelectorAll('[data-vamoon-hud]').forEach(n=>n.remove());
        const host=document.createElement('div');host.dataset.vamoonHud='1';host.setAttribute('aria-hidden','true');host.setAttribute('role','presentation');
        host.style.cssText='position:fixed;inset:0;pointer-events:none;z-index:2147483647;contain:layout style';
        const shadow=host.attachShadow({mode:'closed'}),style=document.createElement('style');
        style.textContent='*{box-sizing:border-box;pointer-events:none} .box{position:absolute;border:2px solid;border-radius:9px;box-shadow:0 0 0 5px #4f8ef71c;animation:pulse 1.3s ease-out infinite}.bubble{position:absolute;padding:5px 9px;border-radius:6px;color:white;background:#253c59;font:12px system-ui;white-space:nowrap}@keyframes pulse{50%{box-shadow:0 0 0 9px #4f8ef708}}';
        const box=document.createElement('div');box.className='box';box.style.left=p.rect.x+'px';box.style.top=p.rect.y+'px';box.style.width=Math.max(2,p.rect.width)+'px';box.style.height=Math.max(2,p.rect.height)+'px';box.style.borderColor=p.color;
        const bubble=document.createElement('div');bubble.className='bubble';bubble.textContent=p.client+' · '+p.action;bubble.style.left=Math.max(0,p.rect.x)+'px';bubble.style.top=Math.max(0,p.rect.y-30)+'px';
        shadow.append(style,box,bubble);document.documentElement.append(host);setTimeout(()=>host.remove(),p.duration);return host;
      })(${JSON.stringify(payload)})`,
    });
    if (result?.objectId) {
      try { const { node } = await contents.debugger.sendCommand('DOM.describeNode', { objectId: result.objectId });
        cached.nodes.add(node.backendNodeId); if (cached.nodes.size > 32) cached.nodes.delete(cached.nodes.values().next().value);
      } finally { await contents.debugger.sendCommand('Runtime.releaseObject', { objectId: result.objectId }).catch(() => {}); }
    }
    return true;
  } catch { contexts.delete(contents); return false; }
}
