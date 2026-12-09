// Entirely offline HTTP fixture. No real account identifiers or credentials.
export function cloudMock(id) {
  const tencent=id==='tencent-lighthouse', calls=[], state={currency:'USD',running:true,failed:false,timeout:false,pending:0},instanceId=tencent?'lhins-fixture':'ali-fixture';
  const fetchImpl=async (url,opts)=>{
    const action=opts.headers['X-TC-Action'] || opts.headers['x-acs-action'], params=tencent?JSON.parse(opts.body):Object.fromEntries(new URLSearchParams(opts.body || new URL(url).search));
    calls.push({url,action,params,headers:opts.headers});
    if(state.timeout && action==='RunCommand')throw new Error('uncertain transport');
    let result={RequestId:'request-fixture'};
    if(action==='DescribeBundles')result.BundleSet=[{BundleId:'bundle-fixture',CPU:2,Memory:2,InternetMaxBandwidthOut:30,Price:{InstancePrice:{DiscountPrice:4, Currency:state.currency}}}];
    if(action==='DescribeBlueprints')result.BlueprintSet=[{BlueprintId:'ubuntu-fixture',BlueprintName:'Ubuntu 24.04 LTS',OsName:'Ubuntu 24.04'}];
    if(action==='ListPlans')result.Plans=[{PlanId:'bundle-fixture',Core:2,Memory:2,Bandwidth:30,OriginPrice:'4',...(state.currency?{Currency:state.currency}:{})}];
    if(action==='ListImages')result.Images=[{ImageId:'ubuntu-fixture',ImageName:'Ubuntu 24.04 LTS'}];
    if(action==='DescribeInstances')Object.assign(result,{TotalCount:1,InstanceSet:[{InstanceId:instanceId,InstanceName:'US workspace',PublicAddresses:['203.0.113.45'],InstanceState:state.running?'RUNNING':'STOPPED',BundleId:'bundle-fixture',ExpiredTime:'2030-01-01T00:00:00Z',OsName:'Ubuntu 24.04',CPU:2,Memory:2}]});
    if(action==='ListInstances')Object.assign(result,{TotalCount:1,Instances:[{InstanceId:instanceId,InstanceName:'US workspace',PublicIpAddress:'203.0.113.45',Status:state.running?'Running':'Stopped',PlanId:'bundle-fixture',ExpiredTime:'2030-01-01T00:00:00Z',ImageName:'Ubuntu 24.04',Cpu:2,Memory:2}]});
    if(action?.startsWith('InquirePrice'))result.Price={InstancePrice:{DiscountPrice:4,...(state.currency?{Currency:state.currency}:{})}};
    if(action==='CreateInstances')Object.assign(result,tencent?{InstanceIdSet:[instanceId],OrderId:'order-fixture'}:{InstanceIds:[instanceId],OrderId:'order-fixture'});
    if(action==='RenewInstances'||action==='RenewInstance')result.OrderId='renew-fixture';
    if(action==='RunCommand')Object.assign(result,tencent?{InvocationId:'inv-fixture'}:{InvokeId:'inv-fixture'});
    if(action==='DescribeInvocationTasks')result.InvocationTaskSet=[{InstanceId:instanceId,TaskStatus:state.failed?'FAILED':'SUCCESS',TaskResult:{ExitCode:state.failed?1:0}}];
    if(action==='DescribeInvocationResult')result.InvocationResult={InvocationStatus:state.failed?'Failed':'Success',ExitCode:state.failed?1:0};
    if(action==='DescribeInvocationTasks' && state.pending-->0)result.InvocationTaskSet=[];
    return new Response(JSON.stringify(tencent?{Response:result}:result),{status:200});
  };
  return {fetchImpl,calls,state,instanceId,region:tencent?'na-siliconvalley':'us-west-1'};
}
