import fs from 'node:fs';
import path from 'node:path';
import {resolveManagedExport,EXPORT_COMMANDS} from './export-actions.js';
import {MARKETPLACES,discoveryIdentity,validDiscoveryId} from './discovery-schema.js';
import {allowedDiscoveryImage} from './plugins/discovery-common.js';
import {safeSvgData} from './report-exporter.js';

export const PREVIEW_COMMANDS=new Set(['preview-data','preview-close','cad-read-stl','cad-render-views','monitor-export',...EXPORT_COMMANDS]);
const fault=code=>Object.assign(new Error(code),{code});
const text=(value,max=260)=>String(value??'').replace(/[\x00-\x1f\x7f]/g,' ').slice(0,max);
export function validatePreviewImageUrl(value,marketplace='amazon_us') {
  try {if(typeof value!=='string'||/[\x00-\x20]/.test(value))return null;const u=new URL(value),meta=MARKETPLACES.find(m=>m.id===marketplace);if(!meta||u.protocol!=='https:'||u.username||u.password||u.port)return null;return allowedDiscoveryImage(value,meta);}catch{return null;}
}
export function resolveDraftPreview(item,roots) {
  if(!item?.model_draft||item.model_stale)throw fault('PREVIEW_CURRENT_DRAFT_REQUIRED');
  const draft=item.model_draft,stl=resolveManagedExport(draft.files?.stl,{roots}),svg=resolveManagedExport(draft.files?.svg,{roots});
  if(path.extname(stl).toLowerCase()!=='.stl'||path.extname(svg).toLowerCase()!=='.svg'||path.dirname(stl)!==path.dirname(svg)||path.relative(path.resolve(draft.files?.dir||''),path.dirname(stl))!=='')throw fault('PREVIEW_DRAFT_DENIED');
  if(fs.statSync(svg).size>2000000)throw fault('PREVIEW_BLUEPRINT_DENIED');
  const blueprint=safeSvgData(fs.readFileSync(svg,'utf8'));if(!blueprint)throw fault('PREVIEW_BLUEPRINT_DENIED');
  return {asin:item.asin,title:text(item.title||item.asin),blueprint,folder:path.dirname(stl),asset_key:[item.asin,draft.created_at,stl,draft.kernel,fs.statSync(stl).mtimeMs,fs.statSync(svg).mtimeMs].join('|')};
}
export function resolvePreviewRequest(request,{items=[],monitors=[],roots=[]}={}) {
  if(!request||!['cad_3d','cad_blueprint','image','monitor_trend'].includes(request.type))throw fault('PREVIEW_TYPE_DENIED');
  const type=request.type;
  if(type.startsWith('cad_')) {
    if(!validDiscoveryId(request.asin))throw fault('PREVIEW_ITEM_DENIED');
    const item=items.find(i=>i.asin===request.asin);return {type,...resolveDraftPreview(item,roots)};
  }
  if(type==='image') {
    const raw=request.item||items.find(i=>i.asin===request.asin);if(!raw)throw fault('PREVIEW_ITEM_DENIED');
    const identity=discoveryIdentity(raw),image=validatePreviewImageUrl(raw.image,identity.marketplace);if(!image)throw fault('PREVIEW_IMAGE_DENIED');
    const amount=raw.price??raw.data?.listed_price??raw.signals?.listed_price;
    return {type,...identity,title:text(raw.title||identity.asin),image,price:typeof amount==='number'&&Number.isFinite(amount)&&amount>=0?amount:null,asset_key:image};
  }
  const item=monitors.find(i=>i.key===request.key);if(!item)throw fault('PREVIEW_MONITOR_DENIED');
  const metric=request.metric||'price';if(!['price','bsr_rank','offer_count'].includes(metric))throw fault('PREVIEW_METRIC_DENIED');
  return {type,key:item.key,title:text(item.title),asin:item.asin,marketplace:item.marketplace,currency:item.currency,metric,history:item.history.slice(-180),asset_key:item.key};
}
