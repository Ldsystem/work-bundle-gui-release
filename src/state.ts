import { decodeSelection, decodeSelectionFromLocation, encodeSelection, sectionAnchorSchema, type SectionAnchor, type Selection as OpaqueSelection } from '../shared/navigation.ts';
import type { Artifact, TimelinePlan, TimelineTask, ElapsedEstimate, Note, Snapshot } from '../shared/contracts.ts';

export type Operation = import('../shared/navigation.ts').WorkspaceView;
export interface Selection { modelId:string;nodeId:string;flowView:'business'|'implementation';flowParentId:string; view:'dashboard'|'workspace'; workspaceId:string; operation:Operation; section:SectionAnchor|''; specificationId:string; taskId:string; category:string; itemRef:string; noteId:string; knowledgeView:KnowledgeMode; knowledgeTag:string; specificationPath:string; specificationFamily:string; artifactPath:string; artifactFamily:string; planPath:string; phasePath:string; taskPath:string; breadcrumbs:string[]; recordKey:string; specificationKey:string; taskKey:string; agendaTab:'entries'|'sprints'; agendaLayout:'list'|'board'; agendaStatus:string; sprintId:string; stageId:string; activityKey:string;repositoryId:string;itemKey:string;commit:string;path:string }
export const initialSelection:Selection={modelId:'',nodeId:'',flowView:'business',flowParentId:'',view:'dashboard',workspaceId:'',operation:'overview',section:'',specificationId:'',taskId:'',category:'',itemRef:'',noteId:'',knowledgeView:'notes',knowledgeTag:'',specificationPath:'',specificationFamily:'',artifactPath:'',artifactFamily:'',planPath:'',phasePath:'',taskPath:'',breadcrumbs:[],recordKey:'',specificationKey:'',taskKey:'',agendaTab:'entries',agendaLayout:'list',agendaStatus:'',sprintId:'',stageId:'',activityKey:'',repositoryId:'',itemKey:'',commit:'',path:''};
const operations:Operation[]=['overview','agenda','specifications','knowledge','rules','credentials','repository','flows','remote'];
function selectionFromOpaque(opaque:OpaqueSelection):Selection {
 return {...initialSelection,view:'workspace',workspaceId:opaque.workspaceId,operation:opaque.workspaceView??'specifications',section:opaque.section??'',modelId:opaque.modelId??'',nodeId:opaque.nodeId??'',flowView:opaque.flowView??'business',recordKey:opaque.recordKey??'',itemRef:opaque.contentRef??'',specificationKey:opaque.specificationKey??'',taskKey:opaque.taskKey??'',repositoryId:opaque.repositoryId??'',itemKey:opaque.itemKey??'',commit:opaque.commit??'',path:opaque.path??''};
}
export function readSelection(hash:string):Selection {
 const opaque=decodeSelection(hash);if(opaque)return selectionFromOpaque(opaque);
 const [route,query='']=hash.replace(/^#/,'').split('?');const p=new URLSearchParams(query);
 const parsedSection=sectionAnchorSchema.safeParse(p.get('section'));
 return {...initialSelection,view:route==='/workspace'?'workspace':'dashboard',workspaceId:p.get('workspace')??'',operation:operations.includes(p.get('op') as Operation)?p.get('op') as Operation:'overview',section:parsedSection.success?parsedSection.data:'',modelId:p.get('model')??'',nodeId:p.get('node')??'',flowView:p.get('fview')==='implementation'?'implementation':'business',flowParentId:p.get('parent')??'',specificationId:p.get('spec')??'',taskId:p.get('task')??'',category:p.get('category')??'',itemRef:p.get('item')??'',noteId:p.get('note')??'',knowledgeView:p.get('kview')==='tags'?'tags':'notes',knowledgeTag:p.get('tag')??'',agendaTab:p.get('atab')==='sprints'?'sprints':'entries',agendaLayout:p.get('layout')==='board'?'board':'list',agendaStatus:p.get('status')??'',sprintId:p.get('sprint')??'',stageId:p.get('stage')??'',activityKey:p.get('activity')??'',...Object.fromEntries(exactFields.map(key=>[key,p.get(key)??''])),breadcrumbs:readBreadcrumbs(p.get('trail'))};
}
/** Query-first location parser for canonical /p/:channelId?<allowlisted-qs> with legacy #wb= read fallback. */
export function readSelectionFromLocation(search:string,hash:string):Selection {
 const opaque=decodeSelectionFromLocation(search,hash);
 if(opaque)return selectionFromOpaque(opaque);
 return readSelection(hash);
}
const exactFields=['specificationPath','specificationFamily','artifactPath','artifactFamily','planPath','phasePath','taskPath'] as const;
function readBreadcrumbs(raw:string|null):string[]{try{const v=JSON.parse(raw??'[]');return Array.isArray(v)&&v.every(x=>typeof x==='string')?v:[]}catch{return []}}
export function selectionHash(s:Selection):string {
 if(s.view==='workspace'&&s.operation==='flows'&&!s.flowParentId)return encodeSelection({workspaceId:s.workspaceId,workspaceView:'flows',...(s.section?{section:s.section}:{}),...(s.modelId?{modelId:s.modelId}:{}),...(s.nodeId?{nodeId:s.nodeId}:{})});
 if(s.view==='workspace'&&s.operation==='repository')return encodeSelection({workspaceId:s.workspaceId,workspaceView:'repository',...(s.section?{section:s.section}:{}),...(s.repositoryId?{repositoryId:s.repositoryId}:{}),...(s.itemKey?{itemKey:s.itemKey}:{}),...(s.commit?{commit:s.commit}:{}),...(s.path?{path:s.path}:{})});
 if(s.view==='workspace'&&(s.recordKey||s.specificationKey||s.taskKey))return encodeSelection({workspaceId:s.workspaceId,workspaceView:s.operation,...(s.section?{section:s.section}:{}),...(s.recordKey?{recordKey:s.recordKey}:{}),...(s.specificationKey?{specificationKey:s.specificationKey}:{}),...(s.taskKey?{taskKey:s.taskKey}:{}),...(s.itemRef?{contentRef:s.itemRef}:{}),...(s.nodeId?{nodeId:s.nodeId}:{}),...(s.operation==='specifications'&&s.nodeId?{flowView:s.flowView}:{})});
 const p=new URLSearchParams();for(const [key,value] of Object.entries({model:s.modelId,node:s.nodeId,fview:s.flowView==='business'?'':s.flowView,parent:s.flowParentId,workspace:s.workspaceId,op:s.operation==='overview'?'':s.operation,section:s.section,spec:s.specificationId,task:s.taskId,category:s.category,item:s.itemRef,note:s.noteId,kview:s.knowledgeView==='notes'?'':s.knowledgeView,tag:s.knowledgeTag,atab:s.agendaTab==='entries'?'':s.agendaTab,layout:s.agendaLayout==='list'?'':s.agendaLayout,status:s.agendaStatus,sprint:s.sprintId,stage:s.stageId,activity:s.activityKey}))if(value)p.set(key,value);
 for(const key of exactFields)if(s[key])p.set(key,s[key]);if(s.breadcrumbs.length)p.set('trail',JSON.stringify(s.breadcrumbs));
 return '#/'+s.view+(p.size?'?'+p:'');
}
// Canonical paths and families, rather than labels, identify ordinary navigation.
export function exactArtifact(items:Artifact[],path:string,family:string,id=''):Artifact|undefined {
 const matches=items.filter(a=>path?a.path===path&&(!family||a.family===family):a.id===id&&(!family||a.family===family));return matches.length===1?matches[0]:undefined;
}
export function exactTask(plans:TimelinePlan[],s:Selection):TimelineTask|undefined {
 const matches=plans.filter(p=>!s.planPath||p.path===s.planPath).flatMap(p=>p.phases.filter(ph=>!s.phasePath||ph.path===s.phasePath).flatMap(ph=>ph.tasks)).filter(t=>s.taskPath?t.path===s.taskPath:t.id===s.taskId);return matches.length===1?matches[0]:undefined;
}
export function elapsedLabel(estimate:ElapsedEstimate|undefined):string {
 if(!estimate||estimate.state!=='available'||estimate.totalMs===null)return 'Unavailable · '+(estimate?.reason??'Start or acceptance endpoint unavailable.');
 const ms=estimate.totalMs;return (ms<1000?ms+' ms':ms<60000?(ms/1000).toFixed(1)+' s':ms<3600000?(ms/60000).toFixed(1)+' min':(ms/3600000).toFixed(2)+' h');
}
/** Quick Operations order: two per row in the sidebar grid, so Visible Rules and Credentials share the last row. */
export const QUICK_OPERATIONS=['overview','specifications','flows','knowledge','agenda','rules','credentials'] as const satisfies readonly Operation[];
export function admittedSelection(fragment:string,search=''):OpaqueSelection|null{return decodeSelectionFromLocation(search,fragment)}
export function admittedSelectionFromLocation(search:string,hash:string):OpaqueSelection|null{return decodeSelectionFromLocation(search,hash)}
export const clearExploration={modelId:'',nodeId:'',flowView:'business' as const,flowParentId:'',section:'' as const,specificationId:'',specificationPath:'',specificationFamily:'',artifactPath:'',artifactFamily:'',planPath:'',phasePath:'',taskPath:'',taskId:'',category:'',itemRef:'',noteId:'',knowledgeView:'notes' as const,knowledgeTag:'',breadcrumbs:[],recordKey:'',specificationKey:'',taskKey:'',stageId:'',activityKey:'',repositoryId:'',itemKey:'',commit:'',path:''};
// Preserve equal branches at every depth so polling cannot remount viewers or reset a scene.
function share(old:unknown,next:unknown):unknown {
 if(Object.is(old,next))return old;
 if(!old||!next||typeof old!=='object'||typeof next!=='object'||Array.isArray(old)!==Array.isArray(next))return next;
 const a=old as Record<string,unknown>,b=next as Record<string,unknown>;
 const keys=Object.keys(b);let equal=keys.length===Object.keys(a).length;
 const out:Array<unknown>|Record<string,unknown>=Array.isArray(next)?[]:{};
 for(const key of keys){const value=share(a[key],b[key]);(out as Record<string,unknown>)[key]=value;if(!Object.is(value,a[key]))equal=false;}
 return equal?old:out;
}
export function reconcileSnapshot(old:Snapshot|null,next:Snapshot):Snapshot { return share(old,next) as Snapshot; }
export interface RefreshOptions<T> { automatic?:boolean; load:(signal:AbortSignal)=>Promise<T>; commit:(data:T)=>void; fail:(error:unknown)=>void; schedule:(work:()=>void)=>unknown; cancel:(timer:unknown)=>void }
export class RefreshLoop<T> {
 private active=false;private disposed=false;private controller:AbortController|null=null;private timer:unknown=null;private generation=0;
 private automatic:boolean;
 constructor(private options:RefreshOptions<T>){this.automatic=options.automatic??true;}
 setAutomatic(value:boolean):void{if(this.disposed||this.automatic===value)return;this.automatic=value;this.cancel();if(value&&this.active)this.refresh();}
 setActive(active:boolean):void {if(this.disposed||this.active===active)return;this.active=active;this.cancel();if(active&&this.automatic)this.refresh();}
 private cancel(){this.generation++;this.controller?.abort();if(this.timer!==null){this.options.cancel(this.timer);this.timer=null;}}
 refresh():void {
  if(!this.active||this.disposed)return;this.cancel();const generation=this.generation;const controller=new AbortController();this.controller=controller;
  void this.options.load(controller.signal).then(data=>{if(this.active&&!this.disposed&&generation===this.generation)this.options.commit(data);},error=>{if(this.active&&!this.disposed&&generation===this.generation&&!controller.signal.aborted)this.options.fail(error);}).finally(()=>{if(this.automatic&&this.active&&!this.disposed&&generation===this.generation)this.timer=this.options.schedule(()=>{this.timer=null;this.refresh();});});
 }
 dispose():void {this.disposed=true;this.active=false;this.cancel();}
}

export type KnowledgeMode='notes'|'tags';
export interface Point3 { x:number; y:number; z:number }
export interface KnowledgeLayout {
 notes:{id:string;position:Point3}[];
 tags:{id:string;count:number;radius:number;spread:number;position:Point3}[];
 edges:{source:string;target:string}[];
 unresolved:{source:string;target:string}[];
}
const order=(a:string,b:string)=>a<b?-1:a>b?1:0;
function randomPoint(seed:string):Point3 {
 let value=2166136261;for(const char of seed)value=Math.imul(value^char.charCodeAt(0),16777619);
 const random=()=>{value+=0x6D2B79F5;let n=value;n=Math.imul(n^(n>>>15),n|1);n^=n+Math.imul(n^(n>>>7),n|61);return ((n^(n>>>14))>>>0)/4294967296;};
 return {x:random()*2-1,y:random()*2-1,z:random()*2-1};
}
export function buildKnowledgeLayout(input:Note[],mode:KnowledgeMode,tag=''):KnowledgeLayout {
 const notes=[...input].sort((a,b)=>order(a.id,b.id));const result:KnowledgeLayout={notes:[],tags:[],edges:[],unresolved:[]};
 if(mode==='tags'){
  const buckets=new Map<string,Note[]>();for(const note of notes)for(const name of new Set(note.tags.length?note.tags:['Untagged']))buckets.set(name,[...(buckets.get(name)??[]),note]);
  result.tags=[...buckets].sort(([a],[b])=>order(a,b)).map(([id,members])=>{const p=randomPoint('tag:'+id);return {id,count:members.length,radius:.85+Math.cbrt(members.length)*.65,spread:3+Math.sqrt(members.length)*1.4,position:{x:p.x*34,y:p.y*26,z:p.z*34}};});
  const center=result.tags.find(t=>t.id===tag);if(center)result.notes=(buckets.get(tag)??[]).map(note=>{const p=randomPoint(tag+'\0'+note.id);return {id:note.id,position:{x:center.position.x+p.x*center.spread,y:center.position.y+p.y*center.spread,z:center.position.z+p.z*center.spread}};});
  return result;
 }
 const aliases=new Map<string,string|null>();for(const note of notes)for(const key of [note.id,note.path,note.path.startsWith('.work-bundle/knowledge/')?note.path.slice('.work-bundle/knowledge/'.length):'']){if(!key)continue;aliases.set(key,aliases.has(key)&&aliases.get(key)!==note.id?null:note.id);}
 const edgeKeys=new Set<string>();const unavailable=new Set<string>();for(const note of notes)for(const relation of note.relations){if(relation.type!=='related_notes')continue;const target=aliases.get(relation.target);const key=note.id+'\0'+(target??relation.target);if(target){if(!edgeKeys.has(key)){result.edges.push({source:note.id,target});edgeKeys.add(key);}}else if(!unavailable.has(key)){result.unresolved.push({source:note.id,target:relation.target});unavailable.add(key);}}
 result.edges.sort((a,b)=>order(a.source,b.source)||order(a.target,b.target));result.unresolved.sort((a,b)=>order(a.source,b.source)||order(a.target,b.target));
 // Undirected connectedness organizes space; rendered arrows retain declared direction.
 const adjacent=new Map(notes.map(n=>[n.id,new Set<string>()]));for(const edge of result.edges){adjacent.get(edge.source)?.add(edge.target);adjacent.get(edge.target)?.add(edge.source);}
 const visited=new Set<string>();const components:string[][]=[];for(const note of notes){if(visited.has(note.id))continue;const members:string[]=[],queue=[note.id];while(queue.length){const id=queue.pop()!;if(visited.has(id))continue;visited.add(id);members.push(id);queue.push(...(adjacent.get(id)??[]));}components.push(members.sort(order));}
 components.sort((a,b)=>b.length-a.length||order(a[0],b[0]));
 const lattice:Point3[]=[];const side=Math.ceil(Math.cbrt(components.length));for(let x=-side;x<=side;x++)for(let y=-side;y<=side;y++)for(let z=-side;z<=side;z++)lattice.push({x,y,z});lattice.sort((a,b)=>(a.x*a.x+a.y*a.y+a.z*a.z)-(b.x*b.x+b.y*b.y+b.z*b.z)||a.y-b.y||a.z-b.z||a.x-b.x);
 const spacing=Math.max(18,Math.sqrt(components[0]?.length??1)*4+10);const positions=new Map<string,Point3>();
 components.forEach((members,componentIndex)=>{
  const root=[...members].sort((a,b)=>(adjacent.get(b)?.size??0)-(adjacent.get(a)?.size??0)||order(a,b))[0];const depth=new Map([[root,0]]);const queue=[root];while(queue.length){const id=queue.shift()!;for(const next of [...(adjacent.get(id)??[])].sort(order))if(!depth.has(next)){depth.set(next,depth.get(id)!+1);queue.push(next);}}
  const layers=new Map<number,string[]>();for(const id of members){const d=depth.get(id)??0;layers.set(d,[...(layers.get(d)??[]),id]);}
  const scaffold=new Map<string,Point3>();for(const [d,ids] of layers)ids.forEach((id,index)=>{const angle=index/ids.length*Math.PI*2+d*.48;const radius=d?Math.max(3,Math.sqrt(ids.length)*2.2):0;scaffold.set(id,{x:Math.cos(angle)*radius,y:d*3.8,z:Math.sin(angle)*radius+(ids.length===1&&d?d*1.4:0)});});
  const local=new Map([...scaffold].map(([id,p])=>[id,{...p}]));const links=result.edges.filter(e=>depth.has(e.source)&&depth.has(e.target));
  // Bounded relaxation keeps connected notes near each other and preserves depth tiers.
  if(members.length<=180)for(let iteration=0;iteration<48;iteration++){
   const forces=new Map(members.map(id=>[id,{x:0,y:0,z:0}]));for(let a=0;a<members.length;a++)for(let b=a+1;b<members.length;b++){const p=local.get(members[a])!,q=local.get(members[b])!;let dx=p.x-q.x,dy=p.y-q.y,dz=p.z-q.z;if(Math.abs(dx)+Math.abs(dy)+Math.abs(dz)<.01){dx=.1;dz=.1;}const distance=Math.max(.8,Math.hypot(dx,dy,dz)),weight=5/(distance*distance);for(const [id,sign] of [[members[a],1],[members[b],-1]] as const){const f=forces.get(id)!;f.x+=sign*dx/distance*weight;f.y+=sign*dy/distance*weight;f.z+=sign*dz/distance*weight;}}
   for(const link of links){const p=local.get(link.source)!,q=local.get(link.target)!,distance=Math.max(.1,Math.hypot(q.x-p.x,q.y-p.y,q.z-p.z)),weight=(distance-4)*.09;for(const [id,sign] of [[link.source,1],[link.target,-1]] as const){const f=forces.get(id)!;f.x+=sign*(q.x-p.x)/distance*weight;f.y+=sign*(q.y-p.y)/distance*weight;f.z+=sign*(q.z-p.z)/distance*weight;}}
   for(const id of members){const p=local.get(id)!,base=scaffold.get(id)!,f=forces.get(id)!;p.x+=Math.max(-1,Math.min(1,f.x+(base.x-p.x)*.1))*.28;p.y+=Math.max(-1,Math.min(1,f.y+(base.y-p.y)*.3))*.2;p.z+=Math.max(-1,Math.min(1,f.z+(base.z-p.z)*.1))*.28;}
  }
  const center=lattice[componentIndex];for(const [id,p] of local)positions.set(id,{x:p.x+center.x*spacing,y:p.y+center.y*spacing,z:p.z+center.z*spacing});
 });
 result.notes=notes.map(note=>({id:note.id,position:positions.get(note.id)!}));return result;
}

/** Keep chronological entries and expanded IDs through additive page observations.
 * A changed retained range or reduced count invalidates old cached pages. */
export function mergeSprintHistory(previous:import('../shared/contracts.ts').SprintHistoryPage|null,next:import('../shared/contracts.ts').SprintHistoryPage,append=false):import('../shared/contracts.ts').SprintHistoryPage {
 if(!previous)return next;
 const lost=previous.range.first_recorded_at!==next.range.first_recorded_at||next.total<previous.total||['pruned_entries','cleared_entries'].some(key=>previous.retention[key]!==next.retention[key]);
 if(lost)return next;
 // Every core write changes its opaque continuation generation, even when a
 // different target was written. Exposed global retention facts reveal that
 // change; never decode or synthesize the owner cursor.
 const changed=previous.total!==next.total||previous.range.last_recorded_at!==next.range.last_recorded_at||['retained_entries','compressed_bytes'].some(key=>previous.retention[key]!==next.retention[key]);
 const entries=new Map(previous.entries.map(entry=>[entry.id,entry]));for(const entry of next.entries)entries.set(entry.id,entry);
 const observations=new Map<string,unknown>();for(const value of [...(previous.reference_observations??[]),...(next.reference_observations??[])])if(value&&typeof value==='object'&&typeof (value as {entry_id?:unknown}).entry_id==='string')observations.set((value as {entry_id:string}).entry_id,value);
 return {...next,entries:[...entries.values()],reference_observations:[...observations.values()],next_cursor:append||changed?next.next_cursor:previous.next_cursor??(entries.size<next.total?next.next_cursor:null)};
}

export interface SprintHistoryReaderOptions {
 policy:(signal:AbortSignal)=>Promise<import('../shared/contracts.ts').Observation<import('../shared/contracts.ts').SprintPolicy>>;
 history:(cursor:string|undefined,signal:AbortSignal)=>Promise<import('../shared/contracts.ts').Observation<import('../shared/contracts.ts').SprintHistoryPage>>;
 onPolicy:(policy:import('../shared/contracts.ts').Observation<import('../shared/contracts.ts').SprintPolicy>)=>void;
 onPage:(page:import('../shared/contracts.ts').SprintHistoryPage,append:boolean)=>void;
 onError:(message:string)=>void;onPolicyError:(message:string)=>void;onBusy:(busy:boolean)=>void;
 schedule:(work:()=>void)=>unknown;cancel:(timer:unknown)=>void;
}
/** Policy gates only automatic history work. Explicit retained reads remain
 * possible while disabled, and late/cancelled observations cannot commit. */
export class SprintHistoryReader {
 private active=false;private disposed=false;private enabled=false;private paused=false;private manual:AbortController|null=null;private generation=0;
 private policyLoop:RefreshLoop<import('../shared/contracts.ts').Observation<import('../shared/contracts.ts').SprintPolicy>>;
 private historyLoop:RefreshLoop<import('../shared/contracts.ts').Observation<import('../shared/contracts.ts').SprintHistoryPage>>;
 constructor(private options:SprintHistoryReaderOptions){
  const common={schedule:options.schedule,cancel:options.cancel};
  this.historyLoop=new RefreshLoop({...common,load:signal=>{options.onBusy(true);return options.history(undefined,signal)},commit:value=>{this.commit(value,false);options.onBusy(false)},fail:()=>{options.onError('History read failed. Retained observations remain visible.');options.onBusy(false)}});
  this.policyLoop=new RefreshLoop({...common,load:options.policy,commit:value=>{options.onPolicy(value);options.onPolicyError('');this.enabled=value.state==='available'&&value.data.valid&&value.data.enabled;this.sync()},fail:()=>{this.enabled=false;options.onPolicyError('Policy read unavailable. Automatic history reads are paused.');this.sync()}});
 }
 private commit(value:import('../shared/contracts.ts').Observation<import('../shared/contracts.ts').SprintHistoryPage>,append:boolean){if(value.state==='unavailable')this.options.onError(value.reason??'History unavailable.');else {this.options.onPage(value.data,append);this.options.onError('')}}
 private sync(){this.historyLoop.setActive(this.active&&this.enabled&&!this.paused&&!this.manual);if(!this.manual&&(!this.active||!this.enabled||this.paused))this.options.onBusy(false)}
 setActive(active:boolean){if(this.disposed)return;this.active=active;this.policyLoop.setActive(active);this.sync()}
 refreshPolicy(){this.policyLoop.refresh()}
 async read(cursor?:string):Promise<void>{
  if(this.disposed)return;this.manual?.abort();const controller=new AbortController();this.manual=controller;const generation=++this.generation;this.paused=false;this.sync();this.options.onBusy(true);this.options.onError('');
  try{const value=await this.options.history(cursor,controller.signal);if(!this.disposed&&!controller.signal.aborted&&generation===this.generation)this.commit(value,cursor!==undefined)}catch{if(!this.disposed&&!controller.signal.aborted&&generation===this.generation)this.options.onError('History read failed. Retry fresh history if the saved cursor is stale.')}finally{if(!this.disposed&&generation===this.generation){this.manual=null;this.options.onBusy(false);this.sync()}}
 }
 cancel(){this.generation++;this.manual?.abort();this.manual=null;this.paused=true;this.sync();this.options.onBusy(false)}
 dispose(){this.disposed=true;this.generation++;this.manual?.abort();this.policyLoop.dispose();this.historyLoop.dispose()}
}

/** One selection-bound read slot. Clear before loading; even non-cooperative transports cannot publish late results. */
export class RepositoryReadSlot<T> {
 private generation=0;private controller:AbortController|null=null;
 constructor(private commit:(value:T|null)=>void,private fail:(error:unknown)=>void=()=>{}){}
 cancel(){this.generation++;this.controller?.abort();this.controller=null;}
 async read(load:(signal:AbortSignal)=>Promise<T>):Promise<void>{
  this.cancel();const generation=this.generation,controller=new AbortController();this.controller=controller;this.commit(null);
  try{const value=await load(controller.signal);if(!controller.signal.aborted&&generation===this.generation)this.commit(value)}
  catch(error){if(!controller.signal.aborted&&generation===this.generation)this.fail(error)}
 }
 dispose(){this.cancel();}
}

/** Cost follows explicit selection. Inventory and Overview are loaded separately. */
export function repositoryReadIntents(selection:Pick<Selection,'workspaceId'|'repositoryId'|'itemKey'|'commit'|'path'>):import('../shared/repository.ts').RepositoryQuery[]{
 const {workspaceId,repositoryId,itemKey,commit,path}=selection;if(!repositoryId)return [];
 const result:import('../shared/repository.ts').RepositoryQuery[]=[];
 if(itemKey)result.push({workspaceId,repositoryId,operation:'log',itemKey});
 if(commit){result.push({workspaceId,repositoryId,operation:'commit',commit});const directory=path.endsWith('/')?path.slice(0,-1):path.includes('/')?path.slice(0,path.lastIndexOf('/')):'';result.push({workspaceId,repositoryId,operation:'tree',commit,...(directory?{directory}:{})});if(path&&!path.endsWith('/'))result.push({workspaceId,repositoryId,operation:'blob',commit,path,offset:0,maxChars:65536});}
 return result;
}

/** Display options only. Selecting one still requires fresh server admission. */
export function repositoryOptions(workspace:Pick<import('../shared/contracts.ts').Workspace,'repositories'|'metadata'>):string[]{
 const declared=Array.isArray(workspace.metadata.source_repositories)?workspace.metadata.source_repositories:[];
 return [...new Set([...workspace.repositories.map(r=>r.id),...declared.flatMap(value=>value&&typeof value==='object'&&'id'in value&&typeof value.id==='string'?[value.id]:[])])].filter(id=>/^[A-Za-z0-9][A-Za-z0-9._:-]{0,255}$/.test(id));
}

export interface RepositoryInventoryPage {scope:string;cursor?:string;anchor?:string}
/** One current inventory position; this stores navigation selectors, never repository data or admission. */
export class RepositoryInventoryPager {
 constructor(private page:RepositoryInventoryPage){}
 current(scope:string,itemKey:string):RepositoryInventoryPage{if(this.page.scope!==scope)this.page={scope,anchor:itemKey||undefined};return this.page;}
 set(page:RepositoryInventoryPage):void{this.page=page;}
}
