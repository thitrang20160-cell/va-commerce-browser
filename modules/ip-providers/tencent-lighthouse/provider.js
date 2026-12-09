import { createHash, createHmac } from 'node:crypto';
import { buildBootstrapScript, validateCidr } from '../cloud-bootstrap.js';
import { fault, identifier, publicIpv4, selectRegion, orderInput, priceQuote, awaitCommand, endpointFor } from '../cloud-common.js';

const sha = value => createHash('sha256').update(value).digest('hex');
const hmac = (key, value) => createHmac('sha256', key).update(value).digest();
export function signTc3Request({ secretId, secretKey, service, host, action, version, region, payload, timestamp = Math.floor(Date.now()/1000) }) {
  const body = typeof payload === 'string' ? payload : JSON.stringify(payload), date = new Date(timestamp * 1000).toISOString().slice(0,10);
  const signedHeaders = 'content-type;host;x-tc-action';
  const canonicalRequest = `POST\n/\n\ncontent-type:application/json; charset=utf-8\nhost:${host}\nx-tc-action:${action.toLowerCase()}\n\n${signedHeaders}\n${sha(body)}`;
  const scope = `${date}/${service}/tc3_request`, stringToSign = `TC3-HMAC-SHA256\n${timestamp}\n${scope}\n${sha(canonicalRequest)}`;
  const signingKey = hmac(hmac(hmac('TC3' + secretKey,date),service),'tc3_request');
  const signature = createHmac('sha256',signingKey).update(stringToSign).digest('hex');
  return { body, canonicalRequest, stringToSign, signature, headers: { 'Content-Type':'application/json; charset=utf-8', Host:host,
    'X-TC-Action':action, 'X-TC-Version':version, 'X-TC-Region':region, 'X-TC-Timestamp':String(timestamp),
    Authorization:`TC3-HMAC-SHA256 Credential=${secretId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}` } };
}
export const COUNTRY_REGIONS = {
  US:[{id:'na-siliconvalley',zh:'硅谷',en:'Silicon Valley'},{id:'na-ashburn',zh:'弗吉尼亚',en:'Virginia'}],
  DE:[{id:'eu-frankfurt',zh:'法兰克福',en:'Frankfurt'}], JP:[{id:'ap-tokyo',zh:'东京',en:'Tokyo'}],
  SG:[{id:'ap-singapore',zh:'新加坡',en:'Singapore'}], HK:[{id:'ap-hongkong',zh:'中国香港',en:'Hong Kong'}],
};
export function createProvider({ config, credentials, fetch, checkPayload }) {
  const origin = new URL(config.base_url || 'https://lighthouse.tencentcloudapi.com');
  if (!/^lighthouse(?:\.intl)?\.tencentcloudapi\.com$/.test(origin.hostname) || origin.protocol !== 'https:' || origin.port || origin.pathname !== '/' || origin.search || origin.username || origin.password) throw fault('PROVIDER_URL_INVALID');
  if (!credentials.apiKey || !credentials.apiSecret) throw fault('PROVIDER_CREDENTIAL_REQUIRED');
  const request = async (action, payload, region, service = 'lighthouse') => {
    const host = service === 'tat' ? (origin.hostname.includes('.intl.') ? 'tat.intl.tencentcloudapi.com' : 'tat.tencentcloudapi.com') : origin.hostname;
    const signed = signTc3Request({secretId:credentials.apiKey,secretKey:credentials.apiSecret,service,host,action,version:service === 'tat' ? '2020-10-28' : '2020-03-24',region,payload});
    const raw = await fetch('https://' + host, {method:'POST',headers:signed.headers,body:signed.body});
    if (!raw?.Response || raw.Response.Error) throw fault(/AuthFailure|Unauthorized/.test(raw?.Response?.Error?.Code || '') ? 'PROVIDER_CREDENTIAL_INVALID' : 'PROVIDER_RESPONSE_INVALID');
    checkPayload?.(raw); return raw.Response;
  };
  const listInstances = async (options = {}) => {
    const {region,country} = selectRegion(COUNTRY_REGIONS,options), rows = [];
    for (let offset = 0; offset < 500; offset += 100) {
      const raw = await request('DescribeInstances',{...(options.instanceId ? {InstanceIds:[identifier(options.instanceId)]} : {Offset:offset,Limit:100})},region);
      if (!Array.isArray(raw.InstanceSet)) throw fault('PROVIDER_RESPONSE_INVALID');
      rows.push(...raw.InstanceSet.map(i => ({instance_id:identifier(i.InstanceId),name:String(i.InstanceName || i.InstanceId),public_ip:i.PublicAddresses?.find(publicIpv4) || '',status:String(i.InstanceState),region,country,bundle_id:i.BundleId || null,expires_at:i.ExpiredTime || null,os_name:i.OsName || null,cpu:i.CPU ?? null,memory_gb:i.Memory ?? null,bandwidth_mbps:i.InternetAccessible?.InternetMaxBandwidthOut ?? null})));
      if (options.instanceId || rows.length >= raw.TotalCount || raw.InstanceSet.length < 100) return rows;
    }
    throw fault('PROVIDER_ENDPOINT_LIMIT');
  };
  const purchase = params => {
    const {region} = selectRegion(COUNTRY_REGIONS,params), {period,quantity} = orderInput(params);
    return { region, payload:{BundleId:identifier(params.bundle_id),BlueprintId:identifier(params.blueprint_id),InstanceChargePrepaid:{Period:period,RenewFlag:'NOTIFY_AND_MANUAL_RENEW'},InstanceCount:quantity} };
  };
  return {
    async listCatalog(options = {}) {
      const {region,country} = selectRegion(COUNTRY_REGIONS,options);
      const bundles = await request('DescribeBundles',{Limit:100},region), blueprints = await request('DescribeBlueprints',{Limit:100},region);
      const blueprint = blueprints.BlueprintSet?.find(b => /ubuntu/i.test(b.OsName || b.BlueprintName || '') && /24\.04|22\.04/.test((b.OsName || '') + (b.BlueprintName || '')));
      if (!blueprint || !Array.isArray(bundles.BundleSet)) throw fault('PROVIDER_RESPONSE_INVALID');
      return {region,country,regions:COUNTRY_REGIONS[country],blueprint_id:blueprint.BlueprintId,blueprint_name:blueprint.BlueprintName || blueprint.OsName,
        plans:bundles.BundleSet.filter(b => b.BundleState === undefined || b.BundleState === 'ONLINE').map(b => ({id:identifier(b.BundleId),cpu:b.CPU ?? null,memory_gb:b.Memory ?? null,bandwidth_mbps:b.InternetMaxBandwidthOut ?? null,price:b.Price?.InstancePrice?.DiscountPrice ?? b.Price?.InstancePrice?.OriginalPrice ?? null,currency:b.Price?.InstancePrice?.Currency ?? null}))};
    },
    listInstances,
    async getAccountSummary(options) { const rows = await listInstances(options); return {balance:null,currency:null,active_count:rows.length,expiring_count:rows.filter(i => Date.parse(i.expires_at) < Date.now()+7*86400000).length}; },
    async listEndpoints() { return []; },
    async quoteOrder({action,params}) {
      const {period} = orderInput(params), {region} = selectRegion(COUNTRY_REGIONS,params);
      const payload = action === 'renew' ? {InstanceIds:[identifier(params.external_id)],InstanceChargePrepaid:{Period:period}} : purchase(params).payload;
      const raw = await request(action === 'renew' ? 'InquirePriceRenewInstances' : 'InquirePriceCreateInstances',payload,region), price = raw.Price?.InstancePrice;
      return priceQuote(price?.DiscountPrice ?? price?.OriginalPrice,price?.Currency,params,'Tencent Cloud Lighthouse · ' + region);
    },
    async acquireEndpoint({params}) { const {region,payload} = purchase(params), raw = await request('CreateInstances',{...payload,DryRun:false},region);
      if (!Array.isArray(raw.InstanceIdSet) || !raw.InstanceIdSet.length) throw fault('PROVIDER_RESPONSE_INVALID');
      return {endpoints:[],order_id:identifier(raw.OrderId || raw.RequestId),instance_ids:raw.InstanceIdSet.map(identifier),region}; },
    async renewEndpoint({params}) { const {region}=selectRegion(COUNTRY_REGIONS,params),{period}=orderInput(params),raw=await request('RenewInstances',{InstanceIds:[identifier(params.external_id)],InstanceChargePrepaid:{Period:period,RenewFlag:'NOTIFY_AND_MANUAL_RENEW'}},region);return {endpoints:[],order_id:identifier(raw.OrderId || raw.RequestId)}; },
    async provisionProxy({instanceId,region,country,proto,port,allowCidr,username,password,onInvocation}) {
      const script = buildBootstrapScript({proto,port,allowCidr,username,password}); allowCidr=validateCidr(allowCidr);
      const instance = (await listInstances({region,country,instanceId})).find(i => i.instance_id === instanceId);
      if (instance?.status !== 'RUNNING' || !publicIpv4(instance.public_ip)) throw fault('PROVIDER_INSTANCE_NOT_RUNNING');
      await request('CreateFirewallRules',{InstanceId:instanceId,FirewallRules:[{Protocol:'TCP',Port:String(port),CidrBlock:allowCidr,Action:'ACCEPT',FirewallRuleDescription:'VaMoon proxy'}]},instance.region);
      const raw = await request('RunCommand',{InstanceIds:[instanceId],Content:Buffer.from(script).toString('base64'),CommandType:'SHELL',Timeout:180},instance.region,'tat');
      const invocation_id = identifier(raw.InvocationId);
      onInvocation?.(invocation_id);
      await awaitCommand(async () => { const r=await request('DescribeInvocationTasks',{Filters:[{Name:'invocation-id',Values:[invocation_id]}]},instance.region,'tat');
        if(!Array.isArray(r.InvocationTaskSet))throw fault('PROVIDER_RESPONSE_INVALID');
        const task=r.InvocationTaskSet.find(t => t.InstanceId === instanceId); return {status:task?.TaskStatus || 'PENDING',exitCode:task?.TaskResult?.ExitCode}; });
      return {invocation_id,endpoint:endpointFor(instance,{proto,port,username,password})};
    },
  };
}
