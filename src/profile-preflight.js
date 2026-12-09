import { readFileSync } from 'node:fs';
import { detectProxyCollisions, expiryStatus } from './network-provider.js';
import { parseProxyEndpoint } from './network-proxy.js';

const designTokens = readFileSync(new URL('./ui/design-tokens.css', import.meta.url), 'utf8');

const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
export function evaluateProfilePreflight({ profile, allProfiles = [], endpoints = [], runtimeStatus = {}, downloadDir = '', hasVaultCredential = false }) {
  const n = profile.network, env = profile.env, e = profile.egress_last_check;
  const fixed = n.mode === 'fixed_servers', endpoint = endpoints.find(p => p.id === n.endpoint_ref);
  const collisions = detectProxyCollisions(allProfiles, endpoints).by_profile[profile.id] || [];
  const checks = [];
  const add = (id, status, label, label_en, detail, detail_en = detail) => checks.push({ id, status, label, label_en, detail, detail_en });
  const partitionOk = profile.id === 'default' ? profile.partition === 'persist:internal-browser' : profile.partition === 'persist:profile_' + profile.id;
  add('partition_isolation', !partitionOk ? 'block' : profile.id === 'default' ? 'warn' : 'pass', '独立存储分区', 'Storage partition', profile.partition,
    profile.id === 'default' ? 'Default shared compatibility partition: ' + profile.partition : profile.partition);
  const authOk = !n.credential_ref && !endpoint?.has_credential || Boolean(n.credential_ref && hasVaultCredential);
  const proxyOk = !fixed || Boolean(parseProxyEndpoint(n.proxy_rules)) && !n.proxy_rules.includes('@');
  const expiry = expiryStatus(endpoint?.expires_at);
  add('proxy_config_auth', !proxyOk || !authOk || expiry.status === 'expired' ? 'block' : !fixed || expiry.status === 'expiring_soon' ? 'warn' : 'pass',
    '代理与加密鉴权', 'Proxy and encrypted authentication', `${n.mode} · ${fixed ? parseProxyEndpoint(n.proxy_rules)?.scheme || '?' : '—'} · ${authOk ? 'Vault OK' : 'Vault missing'} · ${expiry.status}`);
  const egress = e?.ok ? [e.ip,e.country,e.region,e.city,e.asn,e.org,`${e.latency_ms} ms`,e.probe_source].filter(Boolean).join(' · ') : e?.error || '尚未探测';
  add('egress_connectivity', e?.ok ? 'pass' : e ? 'block' : 'warn', '出口连通与归属', 'Egress connectivity', egress, e?.ok ? egress : e?.error || 'No probe result');
  add('collision_check', collisions.length ? collisions.some(c => c.kind === 'egress_ip') ? 'block' : 'warn' : 'pass', '环境冲突检查', 'Collision check',
    collisions.length ? collisions.map(c => `${c.kind}: ${c.other_profile_names.join(', ')}`).join(' · ') : '未发现共享代理或出口',
    collisions.length ? collisions.map(c => `${c.kind}: ${c.other_profile_names.join(', ')}`).join(' · ') : 'No shared endpoint or egress detected');
  const countryMismatch = e?.country_mismatch || Boolean(n.expected_country && e?.country && n.expected_country !== e.country);
  add('drift_and_region', n.drift_paused ? 'block' : e?.drifted || countryMismatch ? 'warn' : 'pass', 'IP 漂移与区域', 'IP drift and region',
    `${n.drift_paused ? '写入已暂停 / Writes paused' : 'OK'} · ${n.drift_reason || ''} · ${n.expected_country || '—'} · ${n.baseline_ip || '—'}`);
  add('fail_closed_guard', runtimeStatus.fail_closed_blocked ? 'block' : fixed && !n.fail_closed ? 'warn' : 'pass', '失效阻断保护', 'Fail-Closed guard',
    runtimeStatus.fail_closed_blocked ? '代理不可用，外联已阻断' : fixed && n.fail_closed ? '已启用' : fixed ? '未启用' : '当前模式无需固定代理守卫',
    runtimeStatus.fail_closed_blocked ? 'External traffic blocked' : fixed && n.fail_closed ? 'Enabled' : fixed ? 'Disabled' : 'No fixed proxy guard required');
  add('webrtc_policy', env.webrtc_policy === 'disable_non_proxied_udp' ? 'pass' : 'warn', 'WebRTC 出口保护', 'WebRTC policy', env.webrtc_policy);
  const timezone = env.timezone === 'auto' ? e?.timezone : env.timezone;
  const tzOk = Boolean(timezone && e?.timezone && timezone === e.timezone);
  const languageOk = Boolean(env.locale && env.accept_language && env.accept_language.split(',')[0].split(';')[0].toLowerCase() === env.locale.toLowerCase());
  const location = env.geolocation_mode === 'auto' ? e : env.geolocation_mode === 'manual' ? env : null;
  const geoOk = env.geolocation_mode === 'off' || Boolean(location && Number.isFinite(location.latitude) && Number.isFinite(location.longitude));
  const isolated = profile.id !== 'default' && /[/\\]profiles[/\\]/.test(downloadDir) && downloadDir.replace(/\\/g, '/').endsWith('/profiles/' + profile.id);
  add('locale_tz_downloads', tzOk && languageOk && geoOk && isolated ? 'pass' : 'warn', '时区、语言与下载目录', 'Locale, timezone and downloads',
    `${timezone || '—'} / ${e?.timezone || '—'} · ${env.locale || '—'} / ${env.accept_language || '—'} · Geo: ${env.geolocation_mode} ${geoOk ? 'OK' : '?'} · ${downloadDir || '—'} · ${isolated ? '独立 / Isolated' : '共享 / Shared'}`);
  const score = Math.round(checks.reduce((sum, c) => sum + ({ pass: 1, warn: 0.5, block: 0 }[c.status]), 0) / 8 * 100);
  return { profile_id: profile.id, profile_name: profile.name, checked_at: new Date().toISOString(), score,
    verdict: checks.some(c => c.status === 'block') ? 'block' : checks.some(c => c.status === 'warn') ? 'warn' : 'pass',
    egress: e ? { ip: e.ip, country: e.country, city: e.city } : null, collisions, checks };
}

// A static fragment wrapped by the viewer's HTTP CSP document. No scripts or external assets.
export function renderProfilePreflightHtml(report, locale = 'zh-CN') {
  const en = locale === 'en', verdict = ['pass','warn','block'].includes(report.verdict) ? report.verdict : 'block';
  const labels = en ? { pass:'Passed',warn:'Review needed',block:'Blocked' } : { pass:'通过',warn:'需检查',block:'已阻断' };
  const score = Math.max(0, Math.min(100, Number(report.score) || 0));
  return `<style>${designTokens}.preflight{--panel:var(--va-surface);--muted:var(--va-text-2);--accent:var(--va-accent);color:var(--va-text);font-family:var(--va-font);font-size:14px;line-height:1.48;max-width:1100px;margin:36px auto}html[data-theme],body{background:var(--va-canvas);color:var(--va-text)}.preflight h1{font-size:30px;margin:8px 0}.preflight p{color:var(--muted)}.pf-hero{display:flex;gap:30px;align-items:center;padding:28px;background:var(--panel);border:1px solid var(--va-border);border-radius:14px;box-shadow:var(--va-shadow-sm)}.pf-score{display:grid;place-content:center;text-align:center;width:112px;height:112px;flex-shrink:0;border-radius:50%;border:9px solid var(--accent);font-size:36px}.pf-score small{font-size:13px}.pf-badge{display:inline-block;border-radius:20px;padding:5px 12px;background:var(--va-accent-soft)}.pf-badge.pass{color:var(--va-green);background:var(--va-green-soft)}.pf-badge.warn{color:var(--va-amber);background:var(--va-amber-soft)}.pf-badge.block{color:var(--va-red);background:var(--va-red-soft)}.pf-ip{font-size:32px;font-weight:650;margin:14px 0;overflow-wrap:anywhere}.pf-checks{margin:24px 0;table-layout:fixed;background:var(--va-surface);border-radius:14px;box-shadow:var(--va-shadow-xs)}.pf-checks th:first-child{width:24%}.pf-checks th:nth-child(2){width:18%}.pf-checks td:nth-child(2){white-space:normal}.pf-checks td,.pf-checks th{padding:10px 8px;border-color:var(--va-border)}.pf-checks .pf-badge{padding:4px 6px;white-space:normal;max-width:100%;box-sizing:border-box;line-height:1.3;text-align:center}.pf-checks td{vertical-align:top}.pf-checks td:last-child{color:var(--muted);font-size:13px}.pf-advice{border-left:3px solid var(--accent);padding:6px 20px;background:var(--panel);border-radius:11px;box-shadow:var(--va-shadow-xs)}@media(max-width:700px){.preflight{margin:10px}.pf-hero{padding:16px;gap:14px}.pf-score{width:72px;height:72px;font-size:25px}.preflight h1{font-size:22px}.pf-ip{font-size:24px}}</style>
  <main class="preflight" lang="${en ? 'en' : 'zh-CN'}"><section class="pf-hero"><div class="pf-score">${score}<small>/ 100</small></div><div><span class="pf-badge ${verdict}">${labels[verdict]}</span><h1>${en ? 'Environment preflight report' : '环境启动体检报告'}</h1><p>${escape(report.profile_name)} · ${escape(report.checked_at)}</p></div></section>
  <div class="pf-ip">${escape(report.egress?.ip || '—')} <small>${escape([report.egress?.country,report.egress?.city].filter(Boolean).join(' · '))}</small></div>
  <table class="pf-checks"><thead><tr><th>${en ? 'Check' : '检查项目'}</th><th>${en ? 'Status' : '状态'}</th><th>${en ? 'Details' : '详情'}</th></tr></thead><tbody>${(report.checks || []).slice(0,8).map(c => `<tr><th>${escape(en ? c.label_en : c.label)}</th><td><span class="pf-badge ${['pass','warn','block'].includes(c.status) ? c.status : 'block'}">${escape(labels[c.status] || labels.block)}</span></td><td>${escape(en ? c.detail_en : c.detail)}</td></tr>`).join('')}</tbody></table>
  <aside class="pf-advice"><h3>${en ? 'Next steps' : '修复建议'}</h3><p>${en ? 'Resolve shared endpoints or explicitly confirm sharing. Verify a changed IP and target region before acknowledging drift. Enable Fail-Closed and align timezone, language and downloads, then run a fresh check.' : '更换冲突代理或明确确认共享；核实新 IP 与目标区域后再确认恢复。开启失效阻断，核对时区、语言与下载目录后重新体检。'}</p></aside></main>`;
}
