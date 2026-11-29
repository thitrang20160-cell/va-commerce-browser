import { createHash } from 'node:crypto';
const rules={
  thin:['材质偏薄 / Too thin','壁厚不足 / Insufficient wall section','加厚并验证强度 / Thicken and test stiffness',{wall_mm:.7},1.2,'A thicker wall design targets improved everyday rigidity; validate with samples.'],
  leak:['漏水 / Leaks','围边或密封不足 / Low rim or seal gaps','加高围边并进行漏水测试 / Raise rim and leak-test',{height_mm:5},.8,'A raised rim is designed to help contain small spills; validate capacity.'],
  size:['翘曲或不贴合 / Curling or poor fit','应力与尺寸不匹配 / Residual stress or fit mismatch','增厚并核对实测尺寸 / Reinforce and verify fit',{wall_mm:.3},.6,'A reinforced section targets better shape retention; confirm fit before use.'],
  clean:['难清洗 / Hard to clean','尖角藏污 / Dirt-trapping corners','增加圆角并测试清洁 / Increase radii and test cleaning',{corner_radius_mm:3},.5,'Rounded corners are designed for easier access during cleaning.'],
  durable:['易损坏 / Breakage','局部截面不足 / Weak section','加强壁厚并耐久验证 / Reinforce and cycle-test',{wall_mm:.5},1,'Reinforced walls target repeated use; verify with durability tests.'],
  slip:['滑动 / Slipping','接触面摩擦不足 / Low surface friction','打样防滑纹理；工厂验证 / Prototype grip texture; factory validation',{},.7,'A proposed grip texture targets more stable placement; test on intended surfaces.'],
  smell:['气味 / Odor','原料或处理残留 / Material or processing residues','核验材料与后处理 / Verify material and post-processing',{},1,'Material and processing specifications require supplier verification.'],
  missing:['包装问题 / Packaging damage','保护不足 / Insufficient protection','补充包装保护及跌落测试 / Improve packaging and drop-test',{},.8,'Protective packaging is specified for transit testing.']
};
export function normalizeDifferentiationMatrix(rows) {
  if(!Array.isArray(rows)||rows.length>30)throw Error('INVALID_DIFF_MATRIX');
  const ids=new Set();return rows.map((r,index)=>{
    const id=String(r.id||`custom-${index+1}`).slice(0,60);if(!/^[\w-]+$/.test(id)||ids.has(id))throw Error('INVALID_DIFF_ID');ids.add(id);
    const delta={};for(const[k,v]of Object.entries(r.cad_param_delta||{})){
      if(!['wall_mm','height_mm','corner_radius_mm','length_mm','width_mm','draft_deg'].includes(k)||typeof v!=='number'||!Number.isFinite(v)||Math.abs(v)>500)throw Error('INVALID_CAD_DELTA');delta[k]=v;
    }
    const cost=r.est_cost_delta_cny??0;if(typeof cost!=='number'||!Number.isFinite(cost)||cost<0||cost>10000)throw Error('INVALID_DIFF_COST');
    const text=k=>String(r[k]||'').slice(0,1000);
    return {id,pain:text('pain'),root_cause:text('root_cause'),upgrade_action:text('upgrade_action'),cad_param_delta:delta,est_cost_delta_cny:cost,listing_bullet_en:text('listing_bullet_en')};
  });
}
export function buildDifferentiationMatrix(item={}) {
  if(Array.isArray(item.diff_matrix))return normalizeDifferentiationMatrix(item.diff_matrix);
  return [...new Set((item.teardown?.pain_points?.themes||[]).map(t=>t.key))].filter(k=>rules[k]).map(k=>{
    const[pain,root_cause,upgrade_action,cad_param_delta,est_cost_delta_cny,listing_bullet_en]=rules[k];
    return {id:k,pain,root_cause,upgrade_action,cad_param_delta:{...cad_param_delta},est_cost_delta_cny,listing_bullet_en};
  });
}
export const differentiationHash=rows=>createHash('sha256').update(JSON.stringify(normalizeDifferentiationMatrix(rows))).digest('hex');
export function differentiationMarkdown(rows=[]) {
  const safe=s=>String(s).replace(/[|\r\n]/g,' ');
  return ['## Delta Spec / 差异化改款矩阵','> Suggested changes and cost deltas require sample verification. Listing bullets are draft claims, not tested certifications.',
    '| Pain | Root cause | Upgrade | CAD delta (mm/deg) | Est. Δ CNY | Draft English bullet |','|---|---|---|---|---:|---|',
    ...normalizeDifferentiationMatrix(rows).map(r=>'| '+[r.pain,r.root_cause,r.upgrade_action,JSON.stringify(r.cad_param_delta),r.est_cost_delta_cny,r.listing_bullet_en].map(safe).join(' | ')+' |')].join('\n');
}
