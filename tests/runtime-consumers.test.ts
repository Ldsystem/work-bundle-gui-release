import { test } from 'node:test';
import assert from 'node:assert/strict';
import { McpServer } from '@modelcontextprotocol/server';
import { Client,InMemoryTransport } from '@modelcontextprotocol/client';
import { registerMcpTools,type RuntimeToolClient,type PresentationToolOptions,type StartupToolOptions } from '../server/mcp-tools.ts';
import type { ObservationFacade } from '../server/facade.ts';
import type { RuntimeHandle } from '../shared/runtime.ts';

const handle=(port:number,id:string):RuntimeHandle=>({schema_version:1,pid:100,instance_id:id,origin:'http://127.0.0.1:'+port,installation_root:'/synthetic-installation',config_root:'/synthetic-config'});
async function connect(facade:ObservationFacade,runtime:RuntimeToolClient,presentation?:PresentationToolOptions,startup?:StartupToolOptions){const server=new McpServer({name:'runtime-test',version:'1'});registerMcpTools(server,facade,runtime,presentation,startup);const client=new Client({name:'runtime-caller',version:'1'});const [a,b]=InMemoryTransport.createLinkedPair();await server.connect(b);await client.connect(a);return {client,close:async()=>{await client.close();await server.close()}}}

test('startup permission precedes runtime calls, closed inputs refuse process overrides, and reads never start',async()=>{
 let ensures=0,discoveries=0,reads=0;const runtime:RuntimeToolClient={discover:async()=>{discoveries++;return {ok:true,handle:handle(4001,'one')}},ensure:async()=>{ensures++;return {ok:true,status:'started',handle:handle(4001,'one')}}};
 const facade={listWorkspaces:async()=>{reads++;return {state:'empty',data:{items:[]}}}} as unknown as ObservationFacade;
 const denied=await connect(facade,runtime,{granted:true});try{assert.equal(ensures,0);assert.equal(discoveries,0);const refusal=await denied.client.callTool({name:'wb_gui_ensure_runtime',arguments:{}});assert.equal(refusal.isError,true);assert.equal((refusal.content as any)[0].text,'RUNTIME_START_GRANT_REQUIRED');await denied.client.callTool({name:'wb_gui_list_workspaces',arguments:{}});assert.equal(reads,1);assert.equal(ensures,0);assert.equal(discoveries,0)}finally{await denied.close()}
 const allowed=await connect(facade,runtime,undefined,{granted:true});try{
  for(const args of [{origin:'http://127.0.0.1:4444'},{pid:123},{executable:'/tmp/run'},{shell:'echo test'},{runtimeRoot:'/tmp'},{configRoot:'/tmp'}]){const refusal=await allowed.client.callTool({name:'wb_gui_ensure_runtime',arguments:args});assert.equal(refusal.isError,true)}assert.equal(ensures,0);
  const started=await allowed.client.callTool({name:'wb_gui_ensure_runtime',arguments:{}});assert.deepEqual(started.structuredContent,{status:'started',origin:'http://127.0.0.1:4001',pid:100,instance_id:'one'});assert.equal(ensures,1);assert.equal(discoveries,0);
  const present=await allowed.client.callTool({name:'wb_gui_present',arguments:{workspaceId:'wb-a',view:'overview',pageHandle:'a'.repeat(32)}});assert.equal((present.content as any)[0].text,'PRESENTATION_GRANT_REQUIRED');assert.equal(discoveries,0);
 }finally{await allowed.close()}
});

test('same adapter rediscovers after restart; one selected handle supplies both link and private publication without replay',async()=>{
 let current=handle(4001,'first'),discoveries=0,ensures=0,publishes=0;const destinations:string[]=[],published:RuntimeHandle[]=[];
 const runtime:RuntimeToolClient={discover:async options=>{if(options?.deadline!==undefined)assert.ok(options.deadline>Date.now()&&options.deadline<=Date.now()+15000);assert.ok(options?.signal);discoveries++;return {ok:true,handle:current}},ensure:async()=>{ensures++;return {ok:true,status:'reused',handle:current}}};
 const destination=(origin:string)=>({state:'available' as const,data:{url:origin+'/#selection',selection:{workspaceId:'wb-a',workspaceView:'overview' as const}},provenance:{workspaceId:'wb-a'}});
 const facade={deepLink:async(_workspace:string,_target:unknown,origin:string)=>{destinations.push(origin);return destination(origin)},presentDestination:async(_workspace:string,_view:string,_target:unknown,origin:string)=>{destinations.push(origin);current=handle(4002,'second');return destination(origin)}} as unknown as ObservationFacade;
 const oldOrigin=process.env.WB_GUI_ORIGIN;process.env.WB_GUI_ORIGIN='http://127.0.0.1:4999';
 const c=await connect(facade,runtime,{granted:true,publish:async(_input,destination,_deadline,_signal,selected)=>{publishes++;published.push(selected);assert.equal(destination.data.url,selected.origin+'/#selection');return {...destination,data:{...destination.data,delivery:{status:'unknown',reason:'APPLICATION_UNKNOWN'}}}}});try{
  const link=await c.client.callTool({name:'wb_gui_deep_link',arguments:{workspaceId:'wb-a',recordKey:'a'.repeat(64)}});assert.equal((link.structuredContent as any).data.url,'http://127.0.0.1:4001/#selection');
  const first=await c.client.callTool({name:'wb_gui_present',arguments:{workspaceId:'wb-a',view:'overview',pageHandle:'a'.repeat(32)}});assert.equal((first.structuredContent as any).data.delivery.status,'unknown');assert.equal(published[0].instance_id,'first');assert.equal(discoveries,2);assert.equal(publishes,1);
  const second=await c.client.callTool({name:'wb_gui_present',arguments:{workspaceId:'wb-a',view:'overview',pageHandle:'a'.repeat(32)}});assert.equal((second.structuredContent as any).data.url,'http://127.0.0.1:4002/#selection');assert.equal(published[1].instance_id,'second');assert.equal(discoveries,3);assert.equal(publishes,2);assert.equal(ensures,0);assert.deepEqual(destinations,['http://127.0.0.1:4001','http://127.0.0.1:4001','http://127.0.0.1:4002']);
 }finally{if(oldOrigin===undefined)delete process.env.WB_GUI_ORIGIN;else process.env.WB_GUI_ORIGIN=oldOrigin;await c.close()}
});

test('unavailable runtime never falls back or starts; explicit ensure reports truthful reuse or safe failure',async()=>{
 let destinations=0,ensures=0;const runtime:RuntimeToolClient={discover:async()=>({ok:false,reason:'RUNTIME_UNAVAILABLE'}),ensure:async()=>{ensures++;return ensures===1?{ok:true,status:'reused',handle:handle(4003,'reused')}:{ok:false,reason:'RUNTIME_UNAVAILABLE'}}};const facade=new Proxy({}, {get:()=>async()=>{destinations++;return {}}}) as ObservationFacade;const c=await connect(facade,runtime,{granted:true},{granted:true});try{
  for(const [name,args] of [['wb_gui_deep_link',{workspaceId:'wb-a',recordKey:'a'.repeat(64)}],['wb_gui_present',{workspaceId:'wb-a',view:'overview',pageHandle:'a'.repeat(32)}]] as const){const result=await c.client.callTool({name,arguments:args});assert.equal(result.isError,true);assert.equal((result.content as any)[0].text,'RUNTIME_UNAVAILABLE')}assert.equal(destinations,0);assert.equal(ensures,0);
  const reused=await c.client.callTool({name:'wb_gui_ensure_runtime',arguments:{}}),unavailable=await c.client.callTool({name:'wb_gui_ensure_runtime',arguments:{}});assert.deepEqual(reused.structuredContent,{status:'reused',origin:'http://127.0.0.1:4003',pid:100,instance_id:'reused'});assert.deepEqual(unavailable.structuredContent,{status:'unavailable',reason:'RUNTIME_UNAVAILABLE'});assert.deepEqual(JSON.parse((reused.content as any)[0].text),reused.structuredContent);assert.deepEqual(JSON.parse((unavailable.content as any)[0].text),unavailable.structuredContent);
 }finally{await c.close()}
});

test('cancelling runtime discovery prevents late destination admission and publication',async()=>{
 let enter:()=>void=()=>{},finish:(value:any)=>void=()=>{},destinations=0,publishes=0;const entered=new Promise<void>(resolve=>enter=resolve);const runtime:RuntimeToolClient={discover:async()=>{enter();return new Promise(resolve=>finish=resolve)},ensure:async()=>({ok:false,reason:'RUNTIME_UNAVAILABLE'})};const facade={presentDestination:async()=>{destinations++;throw new Error('UNEXPECTED_ADMISSION')}} as unknown as ObservationFacade;
 const c=await connect(facade,runtime,{granted:true,publish:async()=>{publishes++;throw new Error('UNEXPECTED_PUBLISH')}});try{const controller=new AbortController();const pending=c.client.callTool({name:'wb_gui_present',arguments:{workspaceId:'wb-a',view:'overview',pageHandle:'a'.repeat(32)}},{signal:controller.signal});await entered;controller.abort();await assert.rejects(pending);finish({ok:true,handle:handle(4001,'late')});await new Promise(resolve=>setTimeout(resolve,20));assert.equal(destinations,0);assert.equal(publishes,0)}finally{await c.close()}
});

test('presentation errors distinguish admission expiry from an attempted publication with unknown outcome',async()=>{
 const runtime:RuntimeToolClient={discover:async()=>({ok:true,handle:handle(4001,'one')}),ensure:async()=>({ok:false,reason:'RUNTIME_UNAVAILABLE'})};
 const destination={state:'available' as const,provenance:{workspaceId:'wb-a'},data:{url:'http://127.0.0.1:4001/#selection',selection:{workspaceId:'wb-a',workspaceView:'overview' as const}}};
 let admitted=false,published=0;
 const facade={presentDestination:async()=>{if(!admitted)throw new Error('PRESENTATION_EXPIRED');return destination}} as unknown as ObservationFacade;
 const c=await connect(facade,runtime,{granted:true,publish:async()=>{published++;throw new Error('PRESENTATION_EXPIRED')}});try{
  const before=await c.client.callTool({name:'wb_gui_present',arguments:{workspaceId:'wb-a',view:'overview',pageHandle:'a'.repeat(32)}});
  assert.equal(before.isError,true);assert.equal(published,0);
  assert.deepEqual((before.structuredContent as any).data.delivery,{status:'not_delivered',reason:'PRESENTATION_EXPIRED'});
  assert.equal((before.structuredContent as any).data.url,undefined,'failed admission must not issue a destination');
  admitted=true;
  const after=await c.client.callTool({name:'wb_gui_present',arguments:{workspaceId:'wb-a',view:'overview',pageHandle:'a'.repeat(32)}});
  assert.equal(after.isError,true);assert.equal(published,1);
  assert.deepEqual((after.structuredContent as any).data.delivery,{status:'unknown',reason:'APPLICATION_UNKNOWN'});
 }finally{await c.close()}
});

test('deep-link reads do not inherit a live presentation deadline',async t=>{
 let clock=Date.now(),lookups=0;
 t.mock.method(Date,'now',()=>clock);
 const runtime:RuntimeToolClient={discover:async options=>{assert.equal(options?.deadline,undefined);clock+=6000;return {ok:true,handle:handle(4001,'one')}},ensure:async()=>({ok:false,reason:'RUNTIME_UNAVAILABLE'})};
 const facade={deepLink:async()=>{lookups++;return {state:'available',provenance:{workspaceId:'wb-a'},data:{url:'http://127.0.0.1:4001/#admitted',selection:{workspaceId:'wb-a',recordKey:'a'.repeat(64)}}}}} as unknown as ObservationFacade;
 const c=await connect(facade,runtime);try{
  const result=await c.client.callTool({name:'wb_gui_deep_link',arguments:{workspaceId:'wb-a',recordKey:'a'.repeat(64)}});
  assert.ok(!result.isError,JSON.stringify(result));assert.equal(lookups,1);assert.equal((result.structuredContent as any).data.url,'http://127.0.0.1:4001/#admitted');
 }finally{await c.close()}
});

test('admission that resolves after the 15s admission deadline cannot publish even before the timer callback runs',async t=>{
 let clock=Date.now(),published=0;t.mock.method(Date,'now',()=>clock);
 const runtime:RuntimeToolClient={discover:async()=>({ok:true,handle:handle(4001,'one')}),ensure:async()=>({ok:false,reason:'RUNTIME_UNAVAILABLE'})};
 const facade={presentDestination:async()=>{clock+=15001;return {state:'available',provenance:{workspaceId:'wb-a'},data:{url:'http://127.0.0.1:4001/?workspaceId=wb-a&view=overview',selection:{workspaceId:'wb-a',workspaceView:'overview'}}}}} as unknown as ObservationFacade;
 const c=await connect(facade,runtime,{granted:true,publish:async(_input,destination)=>{published++;return {...destination,data:{...destination.data,delivery:{status:'applied'}}}}});try{
  const result=await c.client.callTool({name:'wb_gui_present',arguments:{workspaceId:'wb-a',view:'overview',pageHandle:'a'.repeat(32)}});
  assert.equal(published,0);assert.equal(result.isError,true);
  assert.deepEqual((result.structuredContent as any).data.delivery,{status:'not_delivered',reason:'PRESENTATION_EXPIRED'});
 }finally{await c.close()}
});
