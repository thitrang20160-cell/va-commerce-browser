import http from 'node:http';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod';
export async function startSopFixture() {
 const state={calls:[],score:80,verdict:'GO',scenario:'clear',cost:8,balance:1000,delay:80};
 const server=http.createServer(async(req,res)=>{
  if(req.method!=='POST'){res.writeHead(405);res.end();return;}
  const chunks=[];for await(const c of req)chunks.push(c);const body=JSON.parse(Buffer.concat(chunks));
  const mcp=new McpServer({name:'isolated-sop-fixture',version:'1'});
  const reply=data=>({content:[{type:'text',text:JSON.stringify(data)}]});
  mcp.tool('get_balance','',{},async()=>{state.calls.push({name:'get_balance'});return reply({status:200,data:{totalRemaining:state.balance,pricing:{troCheck:0,imageCheckBatch:state.cost}}});});
  mcp.tool('deep_dive','',{keyword:z.string(),marketplace:z.string()},async args=>{state.calls.push({name:'deep_dive',args});return reply({composite_score:state.score,ai_verdict:state.verdict,summary:'Fixture market evidence'});});
  mcp.tool('website_request','',{method:z.string(),path:z.string(),body:z.record(z.string(),z.any())},async args=>{
   state.calls.push({name:'website_request',args});await new Promise(r=>setTimeout(r,state.delay));
   if(state.scenario==='error')return {...reply({status:503}),isError:true};
   if(args.path==='/api/check-brands-batch') return reply({status:200,events:[{event:'message',data:{rowIndex:0,risk:state.scenario==='tro'?'高风险':'低风险',isTro:state.scenario==='tro',titleChecks:[],troHits:state.scenario==='tro'?[{word:'Fixture TRO'}]:[],scanned:state.scenario!=='unscanned'}}]});
   return reply({status:200,data:{scoinCharged:state.cost,results:[{idx:0,ok:true,scanned:{patent:state.scenario!=='unscanned',tro:true},patentMatches:state.scenario==='high'||args.body.imageUrls?.[0]?.includes('high-fixture')?[{patent_number:'USD123456S1',similarity:.91}]:[],troMatches:[]}]}});
  });
  const transport=new StreamableHTTPServerTransport({sessionIdGenerator:undefined,enableJsonResponse:true});res.on('close',()=>{void transport.close();void mcp.close();});await mcp.connect(transport);await transport.handleRequest(req,res,body);
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r));return {state,url:`http://127.0.0.1:${server.address().port}/mcp`,close:()=>new Promise(r=>server.close(r))};
}
