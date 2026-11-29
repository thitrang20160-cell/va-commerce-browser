(() => {
  function firstUnfinished(item) {
    if (!item) return 0;
    if (!item.sellerlens) return 1;
    if (!item.compliance || item.compliance.status !== 'passed' || Object.values(item.ip_report?.dims || {}).some(d => d.scanned === false)) return 2;
    if (!item.model_draft) return 3;
    if (!(Number(item.profit?.cost_cny) > 0)) return 4;
    return 5;
  }
  function stepSummary(step, item = {}, locale = 'zh-CN') {
    const en = locale === 'en', pending = en ? 'Pending' : '待完成';
    if (step === 0) return item.asin || pending;
    if (step === 1) { const s = item.sellerlens; return s ? [s.tier, s.composite_score != null ? `${s.composite_score}${en ? ' pts' : '分'}` : null, s.ai_verdict].filter(Boolean).join(' · ') || (en ? 'Report ready' : '报告已生成') : pending; }
    if (step === 2) {
      const r = item.ip_report;
      if (!r) return item.compliance?.status === 'passed' ? (en ? 'Manually reviewed' : '已人工标记') : pending;
      if (!Object.keys(r.dims || {}).length || Object.values(r.dims).some(d => d.scanned !== true)) return en ? 'Not scanned / incomplete' : '未查成 / 未完成';
      const label = en ? ({ '可上': 'No hits', '命中风险': 'Risk found', '改写后可上': 'Review needed' }[r.verdict] || 'Review needed') : r.verdict;
      return `${label} · ${en ? 'TM' : '商标'} ${r.dims?.trademark_text?.hit_count ?? '—'} / ${en ? 'Design' : '外观'} ${r.dims?.design_patent?.hit_count ?? '—'}`;
    }
    if (step === 3) {
      const d = item.model_draft; if (!d) return pending;
      const r = d.design_recheck;
      const tier = ({ 'Large Standard': 'Std', 'Oversize Warning': 'Oversize' }[d.dfm?.fba_tier] || d.dfm?.fba_tier || '—');
      const status = String(d.dfm?.status_label || '—').replace(' (Draft)', '');
      return `${d.dfm?.weight_g ?? '—'}g · ${tier} · DFM ${status}` + (r?.scanned === true && r.status === 'clear' && r.stl_sha256 === d.render?.stl_sha256 && r.image_sha256 === d.render?.image_sha256 ? (en ? ' · IP ✓' : ' · 复查✓') : '');
    }
    if (step === 4) { const p = item.profit_calc; return p?.cost_cny > 0 ? `${en ? 'Net' : '净利'} $${Number(p.net_profit_usd).toFixed(2)} · ${Number(p.net_margin_pct).toFixed(1)}%` : (en ? 'Enter sourcing cost' : '待填采购成本'); }
    return item.diff_note ? (en ? 'Plan ready · export brief' : '方案已填 · 可导出立项包') : (en ? 'Add differentiation plan' : '待填差异化方案');
  }
  class FocusState {
    constructor() { this.asin = undefined; this.active = 0; this.expanded = false; this.manual = false; }
    update(item) { if (this.asin !== item?.asin) { this.asin = item?.asin; this.manual = false; } if (!this.manual) this.active = firstUnfinished(item); }
    select(step) { if (!Number.isInteger(step) || step < 0 || step > 5) throw new Error('INVALID_STEP'); this.active = step; this.manual = true; this.expanded = false; }
    toggle() { this.expanded = !this.expanded; }
  }
  globalThis.VaBoutiqueFocus = { firstUnfinished, stepSummary, FocusState };
})();
