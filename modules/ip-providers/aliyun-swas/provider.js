import { createHash, createHmac, randomUUID } from 'node:crypto';
import { buildBootstrapScript, validateCidr } from '../cloud-bootstrap.js';
import { fault, identifier, publicIpv4, selectRegion, orderInput, priceQuote, awaitCommand, endpointFor } from '../cloud-common.js';

const sha = value => createHash('sha256').update(value).digest('hex');
export const percentEncode = value => encodeURIComponent(String(value)).replace(/[!'()*]/g,c => '%' + c.charCodeAt(0).toString(16).toUpperCase());
export function signAcs3Request({ accessKeyId, accessKeySecret, host, action, version = '2020-06-01', query = {}, body = '', isoDate = new Date().toISOString().replace(/\.\d{3}Z$/,'Z'), nonce = randomUUID() }) {
  if (Object.keys(query).some(k => /accesskey|signature|secret|password|token|credential/i.test(k))) throw fault('PROVIDER_QUERY_CREDENTIAL_FORBIDDEN');
  const canonicalQuery = Object.keys(query).sort().map(k => percentEncode(k) + '=' + percentEncode(query[k])).join('&');
  const signedHeaders = 'host;x-acs-action;x-acs-content-sha256;x-acs-date;x-acs-signature-nonce;x-acs-version';
  const headers = {host,'x-acs-action':action,'x-acs-content-sha256':sha(body),'x-acs-date':isoDate,'x-acs-signature-nonce':nonce,'x-acs-version':version};
  const canonicalHeaders = signedHeaders.split(';').map(k => k + ':' + headers[k].trim() + '\n').join('');
  const canonicalRequest = `POST\n/\n${canonicalQuery}\n${canonicalHeaders}\n${signedHeaders}\n${sha(body)}`;
  const stringToSign = 'ACS3-HMAC-SHA256\n' + sha(canonicalRequest), signature = createHmac('sha256',accessKeySecret).update(stringToSign).digest('hex');
  return {body,canonicalQuery,canonicalRequest,stringToSign,signature,headers:{...headers,'Content-Type':'application/x-www-form-urlencoded',Authorization:`ACS3-HMAC-SHA256 Credential=${accessKeyId},SignedHeaders=${signedHeaders},Signature=${signature}`}};
}
export const COUNTRY_REGIONS = {
  US:[{id:'us-west-1',zh:'硅谷',en:'Silicon Valley'},{id:'us-east-1',zh:'弗吉尼亚',en:'Virginia'}],DE:[{id:'eu-central-1',zh:'法兰克福',en:'Frankfurt'}],
  GB:[{id:'eu-west-1',zh:'伦敦',en:'London'}],JP:[{id:'ap-northeast-1',zh:'东京',en:'Tokyo'}],SG:[{id:'ap-southeast-1',zh:'新加坡',en:'Singapore'}],HK:[{id:'cn-hongkong',zh:'中国香港',en:'Hong Kong'}],
};
export function createProvider({credentials,fetch,checkPayload}) {
  if (!credentials.apiKey || !credentials.apiSecret) throw fault('PROVIDER_CREDENTIAL_REQUIRED');
  const request = async (action, params, region) => {
    selectRegion(COUNTRY_REGIONS,{region});
    if (!/^[a-z]{2}-[a-z0-9-]{2,20}$/.test(region)) throw fault('PROVIDER_REGION_INVALID');
    const host = 'swas.' + region + '.aliyuncs.com', fields = {RegionId:region,...params};
    const body = Object.keys(fields).sort().map(k=>percentEncode(k)+'='+percentEncode(fields[k])).join('&');
    const signed = signAcs3Request({accessKeyId:credentials.apiKey,accessKeySecret:credentials.apiSecret,host,action,body});
    const raw = await fetch('https://' + host + '/',{method:'POST',headers:signed.headers,body:signed.body});
    if (!raw || raw.Code && raw.Code !== 'Success') throw fault(/InvalidAccessKey|SignatureDoesNotMatch|Forbidden|Unauthorized/.test(raw?.Code || '') ? 'PROVIDER_CREDENTIAL_INVALID' : 'PROVIDER_RESPONSE_INVALID');
    checkPayload?.(raw); return raw;
  };
  const listInstances = async (options = {}) => {
    const {region,country}=selectRegion(COUNTRY_REGIONS,options), rows=[];
    for(let page=1;page<=5;page++) {
      const raw=await request('ListInstances',{PageNumber:page,PageSize:100,...(options.instanceId?{InstanceIds:JSON.stringify([identifier(options.instanceId)])}:{})},region);
      if(!Array.isArray(raw.Instances))throw fault('PROVIDER_RESPONSE_INVALID');
      rows.push(...raw.Instances.map(i=>({instance_id:identifier(i.InstanceId),name:String(i.InstanceName || i.InstanceId),public_ip:i.PublicIpAddress || '',status:String(i.Status),region,country,bundle_id:i.PlanId || null,expires_at:i.ExpiredTime || null,os_name:i.ImageName || i.OsType || null,cpu:i.Cpu ?? null,memory_gb:i.Memory ?? null,bandwidth_mbps:i.Bandwidth ?? null})));
      if(options.instanceId || rows.length>=raw.TotalCount || raw.Instances.length<100)return rows;
    }
    throw fault('PROVIDER_ENDPOINT_LIMIT');
  };
  const plans = async region => {const raw=await request('ListPlans',{},region);if(!Array.isArray(raw.Plans))throw fault('PROVIDER_RESPONSE_INVALID');return raw.Plans;};
  return {
    async listCatalog(options={}) {const {region,country}=selectRegion(COUNTRY_REGIONS,options), rows=await plans(region), raw=await request('ListImages',{},region);
      const image=raw.Images?.find(i=>/ubuntu/i.test(i.ImageName || '') && /24\.04|22\.04/.test(i.ImageName || ''));
      if(!image)throw fault('PROVIDER_RESPONSE_INVALID');
      return {region,country,regions:COUNTRY_REGIONS[country],blueprint_id:identifier(image.ImageId),blueprint_name:image.ImageName,plans:rows.map(p=>({id:identifier(p.PlanId),cpu:p.Core ?? null,memory_gb:p.Memory ?? null,bandwidth_mbps:p.Bandwidth ?? null,price:p.OriginPrice ?? null,currency:p.Currency ?? null}))};},
    listInstances,
    async getAccountSummary(options){const rows=await listInstances(options);return {balance:null,currency:null,active_count:rows.length,expiring_count:rows.filter(i=>Date.parse(i.expires_at)<Date.now()+7*86400000).length};},
    async listEndpoints(){return [];},
    async quoteOrder({action,params}){const {region}=selectRegion(COUNTRY_REGIONS,params),{period,quantity}=orderInput(params);
      let planId=params.bundle_id;
      if(action==='renew'){const i=(await listInstances({...params,instanceId:params.external_id}))[0];if(!i)throw fault('PROVIDER_RESPONSE_INVALID');planId=i.bundle_id;}
      const p=(await plans(region)).find(p=>p.PlanId===planId);if(!p)throw fault('PROVIDER_RESPONSE_INVALID');
      // ListPlans is the official monthly list price, not a discounted checkout inquiry.
      const quote=priceQuote(p.OriginPrice,p.Currency,params,'Alibaba Cloud SWAS · ' + region + ' · official list price');
      quote.amount=Math.round(quote.amount*period*quantity*100)/100;return quote;},
    async acquireEndpoint({params}){const {region}=selectRegion(COUNTRY_REGIONS,params),{period,quantity}=orderInput(params);
      const raw=await request('CreateInstances',{PlanId:identifier(params.bundle_id),ImageId:identifier(params.blueprint_id),Period:period,Amount:quantity,ChargeType:'PrePaid',AutoRenew:false,ClientToken:identifier(params.client_token || randomUUID())},region);
      if(!Array.isArray(raw.InstanceIds) || !raw.InstanceIds.length)throw fault('PROVIDER_RESPONSE_INVALID');
      return {endpoints:[],order_id:identifier(String(raw.OrderId || raw.RequestId)),instance_ids:raw.InstanceIds.map(identifier),region};},
    async renewEndpoint({params}){const {region}=selectRegion(COUNTRY_REGIONS,params),{period}=orderInput(params),raw=await request('RenewInstance',{InstanceId:identifier(params.external_id),Period:period,AutoRenew:false,ClientToken:randomUUID()},region);return {endpoints:[],order_id:identifier(String(raw.OrderId || raw.RequestId))};},
    async provisionProxy({instanceId,region,country,proto,port,allowCidr,username,password,onInvocation}){
      const script=buildBootstrapScript({proto,port,allowCidr,username,password});allowCidr=validateCidr(allowCidr);
      const instance=(await listInstances({region,country,instanceId})).find(i=>i.instance_id===instanceId);
      if(instance?.status!=='Running' || !publicIpv4(instance.public_ip))throw fault('PROVIDER_INSTANCE_NOT_RUNNING');
      await request('CreateFirewallRules',{InstanceId:instanceId,'FirewallRules.1.RuleProtocol':'TCP','FirewallRules.1.Port':String(port),'FirewallRules.1.SourceCidrIp':allowCidr,'FirewallRules.1.Remark':'VaMoon proxy'},instance.region);
      // SWAS CommandContent is plain text. Signing keeps it in the hashed POST body, never in the URL.
      const body=new URLSearchParams({RegionId:instance.region,InstanceId:instanceId,Type:'RunShellScript',Name:'VaMoon-proxy',Timeout:'180',CommandContent:script}).toString();
      const host='swas.'+instance.region+'.aliyuncs.com', signed=signAcs3Request({accessKeyId:credentials.apiKey,accessKeySecret:credentials.apiSecret,host,action:'RunCommand',body});
      const raw=await fetch('https://'+host+'/',{method:'POST',headers:signed.headers,body});
      if(raw?.Code && raw.Code!=='Success')throw fault('PROVIDER_PROVISION_FAILED');checkPayload?.(raw);
      const invocation_id=identifier(raw?.InvokeId);
      onInvocation?.(invocation_id);
      await awaitCommand(async()=>{const r=await request('DescribeInvocationResult',{InstanceId:instanceId,InvokeId:invocation_id},instance.region);return {status:r.InvocationResult?.InvocationStatus,exitCode:r.InvocationResult?.ExitCode};});
      return {invocation_id,endpoint:endpointFor(instance,{proto,port,username,password})};
    },
  };
}
