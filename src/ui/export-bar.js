(() => {
  const records=new Map(),safe=/\.(?:html|pdf|csv|json|md|txt|png|svg|step|stl|dxf)$/i;
  const en=()=>document.documentElement.lang==='en',tr=(zh,english)=>en()?english:zh;
  const node=(tag,cls,text)=>{const n=document.createElement(tag);n.className=cls;if(text)n.textContent=text;return n;};
  function label(record){const {bar,name,buttons,feedback}=record;name.title=record.path;name.textContent=record.path.split(/[\\/]/).at(-1)||tr('导出文件','Exported file');
    for(const [key,b]of Object.entries(buttons)){b.textContent=key==='open'?tr('直接打开','Open'):key==='reveal'?tr('打开文件夹','Show in folder'):record.copied?tr('已复制 ✓','Copied ✓'):tr('复制路径','Copy path');b.title=key==='open'&&!safe.test(record.path)?tr('此文件类型不能直接打开','This file type cannot be opened directly'):b.textContent;}
    bar.setAttribute('aria-label',tr('导出文件操作','Exported file actions'));if(record.error)feedback.textContent=tr('操作未完成，请核对文件是否仍在原处。','Action failed. Check that the file is still in its original location.');}
  function create(file,{command=(n,a)=>browserUI.command(n,a),downloadId=null,disabled=false}={}){
    const p=typeof file==='string'?file:file?.path;if(typeof p!=='string'||!p)return node('div','export-bar-empty');
    const bar=node('div','export-bar'),name=node('span','export-name'),actions=node('div','export-buttons'),feedback=node('span','export-feedback');feedback.setAttribute('role','status');feedback.setAttribute('aria-live','polite');
    const r={bar,name,buttons:{},feedback,path:p,copied:false,error:false};records.set(bar,r);
    for(const key of ['open','reveal','copy-path']){const b=node('button','export-action');b.type='button';b.dataset.exportAction=key;b.disabled=disabled||(key==='open'&&!safe.test(p));b.onclick=async()=>{if(r.busy)return;r.busy=true;r.error=false;feedback.textContent='';b.disabled=true;try{await command((downloadId?'download-':'export-')+key,downloadId?{id:downloadId}:{path:p});if(key==='copy-path'){r.copied=true;label(r);clearTimeout(r.timer);r.timer=setTimeout(()=>{r.copied=false;label(r);},1800);}}catch{r.error=true;label(r);}finally{r.busy=false;b.disabled=disabled||(key==='open'&&!safe.test(p));}};r.buttons[key]=b;actions.append(b);}
    bar.append(name,actions,feedback);label(r);return bar;
  }
  function show(container,file,options){if(typeof container==='string')container=document.getElementById(container);if(!container)return;for(const old of container.querySelectorAll('.export-bar')){clearTimeout(records.get(old)?.timer);records.delete(old);}container.replaceChildren(create(file,options));}
  const update=()=>{for(const [bar,r]of records){if(!bar.isConnected){clearTimeout(r.timer);records.delete(bar);}else label(r);}};
  new MutationObserver(update).observe(document.documentElement,{attributes:true,attributeFilter:['lang']});
  new MutationObserver(()=>{for(const [bar,r]of records)if(!bar.isConnected){clearTimeout(r.timer);records.delete(bar);}}).observe(document.documentElement,{childList:true,subtree:true});
  window.ExportBar={create,show,safeOpenExtension:p=>typeof p==='string'&&safe.test(p)};
})();
