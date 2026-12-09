import { isIP } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
export const fault = code => Object.assign(new Error(code), { code });
export const identifier = value => {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_.-]{1,100}$/.test(value)) throw fault('PROVIDER_RESPONSE_INVALID');
  return value;
};
export const publicIpv4 = value => {
  if (isIP(value || '') !== 4) return false;
  const [a,b] = value.split('.').map(Number);
  return a > 0 && a < 224 && ![10,127].includes(a) && !(a === 169 && b === 254) && !(a === 172 && b >= 16 && b <= 31) && !(a === 192 && b === 168) && !(a === 100 && b >= 64 && b <= 127);
};
export function selectRegion(table, { region, country } = {}) {
  const match = Object.entries(table).find(([, rows]) => rows.some(r => r.id === region));
  if (region && !match || country && !table[country] || match && country && match[0] !== country) throw fault('PROVIDER_REGION_INVALID');
  return { region: region || table[country || 'US'][0].id, country: match?.[0] || country || 'US' };
}
export function orderInput(params) {
  const period = params.period ?? (params.duration_days ? params.duration_days / 30 : 1), quantity = params.quantity ?? 1;
  if (![1,3,6,12].includes(period) || !Number.isInteger(quantity) || quantity < 1 || quantity > 10) throw fault('PROVIDER_QUOTE_INVALID');
  return { period, quantity };
}
export function priceQuote(amount, currency, params, summary) {
  if (!['number','string'].includes(typeof amount) || typeof amount === 'string' && !/^\d+(?:\.\d+)?$/.test(amount) || !Number.isFinite(Number(amount)) || Number(amount) < 0 || !/^[A-Z]{3}$/.test(currency || '')) throw fault('PROVIDER_RESPONSE_INVALID');
  const { period, quantity } = orderInput(params);
  return { amount: Number(amount), currency, quantity, duration_days: period * 30, summary };
}
// Poll only status/exit code. Never return command output or provider error text.
export async function awaitCommand(read) {
  const deadline=Date.now()+220000;
  for (let i = 0; i < 100 && Date.now()<deadline; i++) {
    const { status, exitCode } = await read();
    if (status === 'SUCCESS' || status === 'Success') {
      if (exitCode !== 0) throw fault('PROVIDER_PROVISION_FAILED');
      return;
    }
    if (!['PENDING','DELIVERING','DELIVER_DELAYED','RUNNING','Pending','Running','Scheduled'].includes(status)) throw fault('PROVIDER_PROVISION_FAILED');
    await delay(2000);
  }
  throw fault('PROVIDER_PROVISION_FAILED');
}
export function endpointFor(instance, { proto, port, username, password }) {
  return { external_id: instance.instance_id, proxy_rules: proto + '://' + instance.public_ip + ':' + port,
    label: instance.name || instance.instance_id, country: instance.country, ip_type: 'datacenter', expires_at: instance.expires_at,
    last_ip: instance.public_ip, fail_closed: true, notes: `region=${instance.region};proto=${proto};port=${port}`, username, password };
}
