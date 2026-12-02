import type {Count,Fact as LiveFact,RepositoryInventory,RepositoryLog,CommitDetail,RepositoryTree,RepositoryBlob,OwnerChain as LiveChain,RepositoryItem as LiveItem} from '../../shared/repository.ts';
import type {Tone} from '../components/viz/Badge.tsx';
import type {Acceptance, CheckoutKind, CommitNode, ItemOwner, OwnerChain, RepositoryItem, RepositoryObservationDraft} from './model.ts';

/** Repository facts add an untinted outline treatment to the shared tone set. */
export type FactTone=Tone|'outline';
export interface Fact{label:string;tone:FactTone}

export type InventorySummary={available:false}|{
 available:true;checkouts:number;branches:number;owned:number;withChanges:number;accepted:number;
 unattributed:number;drift:number;integrated:number;retired:number|null;
};

const isDefault=(item:RepositoryItem,defaultBranch:string)=>item.branch.state==='known'&&item.branch.value===defaultBranch;
const changeCount=(item:RepositoryItem)=>item.workingTree.state==='known'?Object.values(item.workingTree.value).reduce((a,b)=>a+b,0):0;

export function inventorySummary(draft:RepositoryObservationDraft):InventorySummary{
 if(draft.available.state!=='known')return {available:false};
 const items=draft.items,count=(test:(item:RepositoryItem)=>boolean)=>items.filter(test).length;
 return {
  available:true,
  checkouts:count(i=>i.kind!=='branch-only'),
  branches:count(i=>i.branch.state==='known'&&i.branch.value!==null),
  owned:count(i=>i.owner==='work-bundle'),
  withChanges:count(i=>changeCount(i)>0),
  accepted:count(i=>i.acceptance==='accepted-result'),
  unattributed:count(i=>i.acceptance==='not-attributed'),
  drift:count(i=>i.drift.length>0),
  integrated:count(i=>!isDefault(i,draft.defaultBranch)&&i.integration.state==='known'&&i.integration.value.containedInDefault),
  retired:draft.retiredRecords.state==='known'?draft.retiredRecords.value:null,
 };
}

const plural=(n:number,one:string,many:string)=>`${n} ${n===1?one:many}`;

/** The four Overview metric parts, zero parts omitted; an unavailable repository yields no parts. */
export function inventoryMetricParts(summary:InventorySummary):{key:string;text:string}[]{
 if(!summary.available)return [];
 return [
  {key:'checkouts',value:summary.checkouts,text:plural(summary.checkouts,'checkout','checkouts')},
  {key:'branches',value:summary.branches,text:plural(summary.branches,'branch','branches')},
  {key:'changes',value:summary.withChanges,text:`${summary.withChanges} with changes`},
  {key:'unattributed',value:summary.unattributed,text:`${summary.unattributed} unattributed`},
 ].filter(p=>p.value>0).map(({key,text})=>({key,text}));
}

export function inventoryMetricText(summary:InventorySummary):string{
 if(!summary.available)return 'Inventory unavailable';
 const parts=inventoryMetricParts(summary);
 return parts.length?parts.map(p=>p.text).join(' · '):'No branches or checkouts';
}

export const kindLabel:Record<CheckoutKind,string>={'member-checkout':'Member checkout','execution-worktree':'Execution worktree','linked-worktree':'Linked worktree','branch-only':'Branch only','unknown':'Checkout'};
/** Row kind label; a live branch held by several checkouts states how many instead of one type. */
export const itemKindLabel=(item:RepositoryItem)=>item.kind==='unknown'&&(item.live?.checkouts.items.length??0)>1?`${item.live!.checkouts.items.length} checkouts`:kindLabel[item.kind];
export const ownerLabel:Record<ItemOwner,string>={'work-bundle':'WorkBundle','harness':'Harness','user':'User','unknown':'Unknown'};

const acceptanceFacts:Record<Acceptance,Fact>={
 'accepted-result':{label:'Accepted result recorded',tone:'blue'},
 'no-accepted-result':{label:'No accepted result',tone:'outline'},
 'not-attributed':{label:'Unattributed',tone:'muted'},
 'not-applicable':{label:'Not applicable',tone:'muted'},
 'unavailable':{label:'Acceptance unavailable',tone:'muted'},
};
export const acceptanceFact=(item:RepositoryItem):Fact=>acceptanceFacts[item.acceptance];

export function workingTreeFact(item:RepositoryItem):Fact{
 const tree=item.workingTree;
 if(tree.state==='not-checked-out')return {label:'Not checked out',tone:'muted'};
 if(tree.state==='unknown')return {label:'Working tree unavailable',tone:'muted'};
 const {staged,unstaged,untracked,conflicted}=tree.value;
 const parts=[[staged,'staged'],[unstaged,'unstaged'],[untracked,'untracked'],[conflicted,'conflicted']].filter(([n])=>(n as number)>0).map(([n,w])=>`${n} ${w}`);
 return parts.length?{label:parts.join(' · '),tone:'amber'}:{label:'Clean',tone:'green'};
}

export function integrationFact(item:RepositoryItem,defaultBranch:string):Fact{
 if(item.live?item.live.mandatoryRoles.includes('default'):isDefault(item,defaultBranch))return {label:'Is default branch',tone:'cyan'};
 if(item.integration.state!=='known')return {label:'Unknown',tone:'muted'};
 const {containedInDefault,ahead,behind}=item.integration.value;
 return containedInDefault?{label:`Integrated into ${defaultBranch}`,tone:'cyan'}:{label:`Ahead ${ahead} · Behind ${behind} of ${defaultBranch}`,tone:'outline'};
}

export function upstreamFact(item:Pick<RepositoryItem,'upstream'>):Fact{
 const upstream=item.upstream;
 if(upstream.state!=='known')return {label:'Upstream unavailable',tone:'muted'};
 if(!upstream.value)return {label:'No upstream',tone:'muted'};
 const {ref,ahead,behind}=upstream.value;
 return {label:ahead||behind?`${ref} ahead ${ahead} · behind ${behind} · as of last fetch`:`In sync with ${ref} · as of last fetch`,tone:'outline'};
}

export const driftText=(item:RepositoryItem)=>item.drift.map(d=>`${d.field}: recorded ${d.recorded}, live ${d.live}`).join('; ');

export const branchText=(item:RepositoryItem)=>item.branch.state!=='known'?'Branch unavailable':item.branch.value??'Detached HEAD';

/** Known chain links in outline → task order, then results. */
export function chainLinks(chain:OwnerChain):{kind:string;id:string}[]{
 const links:[string,string|undefined][]=[['Outline',chain.outlineId],['Specification',chain.specificationId],['Plan',chain.planId],['Phase',chain.phaseId],['Task',chain.taskId],['Executor result',chain.executorResultId],['Accepted result',chain.acceptedResultId]];
 return links.filter((l):l is [string,string]=>!!l[1]).map(([kind,id])=>({kind,id}));
}

export const shortSha=(id:string)=>id.slice(0,7);

/** Coarse age of an instant relative to the observation time. */
export function ageText(date:string,observedAt:string):string{
 const ms=Date.parse(observedAt)-Date.parse(date);
 if(!Number.isFinite(ms))return 'Age unavailable';
 const minutes=Math.max(0,Math.floor(ms/60000));
 if(minutes<60)return `${minutes} min ago`;
 const hours=Math.floor(minutes/60);if(hours<48)return `${hours} h ago`;
 return `${Math.floor(hours/24)} d ago`;
}

export interface LaneRow{id:string;lane:number;before:(string|null)[];after:(string|null)[];parents:string[]}

/**
 * Assigns each commit (newest first, parents after children) a lane. `before`/`after` are the lane
 * occupants around the row, so a renderer can draw pass-through, converging and branching edges.
 */
export function laneLayout(commits:CommitNode[]):{rows:LaneRow[];width:number}{
 let lanes:(string|null)[]=[];const rows:LaneRow[]=[];let width=0;
 for(const c of commits){
  const before=[...lanes];
  let lane=lanes.indexOf(c.id);
  if(lane<0){lane=lanes.indexOf(null);if(lane<0){lane=lanes.length;lanes.push(null);}}
  const next=lanes.map(v=>v===c.id?null:v);
  const [first,...rest]=c.parents;
  const held=first?next.indexOf(first):-1;
  if(held>lane)next[held]=null;
  next[lane]=first&&!(held>=0&&held<lane)?first:null;
  for(const p of rest){if(next.includes(p))continue;const free=next.indexOf(null);if(free<0)next.push(p);else next[free]=p;}
  while(next.length&&next[next.length-1]===null)next.pop();
  rows.push({id:c.id,lane,before,after:[...next],parents:c.parents});
  width=Math.max(width,before.length,next.length,lane+1);
  lanes=next;
 }
 return {rows,width};
}

export function countText(count:Count):string {return count.state==='known'?String(count.value):count.state==='partial'?count.minimum+'+':count.state==='not-loaded'?'Not loaded':'Unavailable';}
/** A count usable as a headline: known, or a partial lower bound above zero. `null` reads as unavailable. */
export function countValue(count:Count):string|null {return count.state==='known'?String(count.value):count.state==='partial'&&count.minimum>0?count.minimum+'+':null;}
export const countNumber=(count:Count)=>count.state==='known'?count.value:null;
/** Overview metric parts; unknown parts are flagged so the metric can mute them instead of reading as numbers. */
export function liveMetricParts(counts:RepositoryInventory['counts']):{key:string;text:string;unknown?:boolean}[]{
 const names=[['checkouts','checkout','checkouts','Checkouts'],['branches','branch','branches','Branches'],['changed','with changes','with changes','Changes'],['unattributed','unattributed','unattributed','Attribution'],['unknownAttribution','attribution unknown','attribution unknown','']] as const;
 return names.filter(([key])=>key==='unknownAttribution'?(counts[key].state==='known'?counts[key].value>0:counts[key].state==='partial'&&counts[key].minimum>0):counts[key].state!=='known'||counts[key].value>0).map(([key,one,many,noun])=>{
  const count=counts[key],value=countValue(count);
  if(value!==null)return {key,text:value+' '+(count.state==='known'&&count.value===1?one:many)};
  return {key,text:noun+(count.state==='not-loaded'?' not loaded':' unavailable'),unknown:true};
 });
}
/** Short ref for display: local, remote-tracking and tag prefixes are dropped. */
export const displayRef=(ref:string)=>ref.replace(/^refs\/(heads|remotes|tags)\//,'');

export interface Composition{key:string;label:string;value:number;tone:Tone}
/** Kind, working-tree and integration composition of the observed rows (one inventory page). */
export function inventoryComposition(draft:RepositoryObservationDraft):{kinds:Composition[];trees:Composition[];integration:Composition[]}{
 const items=draft.items,count=(test:(item:RepositoryItem)=>boolean)=>items.filter(test).length;
 const kinds:Composition[]=[
  {key:'member-checkout',label:'Member checkout',value:count(i=>i.kind==='member-checkout'),tone:'cyan'},
  {key:'execution-worktree',label:'Execution worktree',value:count(i=>i.kind==='execution-worktree'),tone:'blue'},
  {key:'linked-worktree',label:'Linked worktree',value:count(i=>i.kind==='linked-worktree'),tone:'purple'},
  {key:'unknown',label:'Other checkouts',value:count(i=>i.kind==='unknown'),tone:'amber'},
  {key:'branch-only',label:'Branch only',value:count(i=>i.kind==='branch-only'),tone:'muted'},
 ];
 const checked=items.filter(i=>i.workingTree.state!=='not-checked-out');
 const trees:Composition[]=[
  {key:'clean',label:'Clean',value:checked.filter(i=>i.workingTree.state==='known'&&changeCount(i)===0).length,tone:'green'},
  {key:'changes',label:'With changes',value:checked.filter(i=>changeCount(i)>0).length,tone:'amber'},
  {key:'unknown',label:'Unavailable',value:checked.filter(i=>i.workingTree.state==='unknown').length,tone:'muted'},
 ];
 const isDefaultItem=(i:RepositoryItem)=>i.live?i.live.mandatoryRoles.includes('default'):isDefault(i,draft.defaultBranch);
 const branches=items.filter(i=>i.branch.state==='known'&&i.branch.value!==null&&!isDefaultItem(i));
 const integration:Composition[]=[
  {key:'integrated',label:'Integrated',value:branches.filter(i=>i.integration.state==='known'&&i.integration.value.containedInDefault).length,tone:'cyan'},
  {key:'diverged',label:'Not integrated',value:branches.filter(i=>i.integration.state==='known'&&!i.integration.value.containedInDefault).length,tone:'blue'},
  {key:'unknown',label:'Unknown',value:branches.filter(i=>i.integration.state!=='known').length+items.filter(i=>i.branch.state!=='known').length,tone:'muted'},
 ];
 return {kinds:kinds.filter(k=>k.value>0),trees,integration};
}

/** Working-tree change total and its non-zero parts, for compact rows. */
export function changeParts(item:RepositoryItem):{total:number;text:string}|null{
 if(item.workingTree.state!=='known')return null;
 const v=item.workingTree.value,parts=([['staged',v.staged],['unstaged',v.unstaged],['untracked',v.untracked],['conflicted',v.conflicted]] as const).filter(([,n])=>n>0);
 return {total:changeCount(item),text:parts.map(([w,n])=>`${n} ${w}`).join(' · ')};
}
function viewFact<T,U>(fact:LiveFact<T>,map:(v:T)=>U):import('./model.ts').Known<U>{return fact.state==='known'?{state:'known',value:map(fact.value)}:{state:'unknown',reason:fact.state==='not-applicable'?'Not applicable':'Unavailable'};}
export function projectRepository(inventory:RepositoryInventory,selection:{itemKey:string;commit:string;path:string},log:RepositoryLog|null=null,detail:CommitDetail|null=null,tree:RepositoryTree|null=null,blob:RepositoryBlob|null=null):RepositoryObservationDraft {
 const chain=(c:LiveChain,historical:boolean):OwnerChain=>{
  const one=(value:LiveFact<{id:string} | null>)=>value.state==='known'?value.value?.id:undefined;
  const references=[c.outline,c.specification,c.plan,c.phase,c.task].flatMap(f=>f.state==='known'&&f.value?[f.value]:[]).concat(c.executor_results.items,c.accepted_results.items.map(a=>a.reference));
  return {outlineId:one(c.outline),specificationId:one(c.specification),planId:one(c.plan),phaseId:one(c.phase),taskId:one(c.task),source:'toolkit-reader',references,historical,
   acceptedEntries:c.accepted_results.items.map(a=>({reference:a.reference,acceptedAt:a.accepted_at.state==='known'?a.accepted_at.value:undefined,recordedDate:a.recorded_date??undefined})),acceptedResultId:c.accepted_results.items[0]?.reference.id,acceptedAt:c.accepted_results.items.find(a=>a.accepted_at.state==='known')?.accepted_at.state==='known'?(c.accepted_results.items.find(a=>a.accepted_at.state==='known')!.accepted_at as {state:'known';value:string}).value:undefined};
 };
 const items:RepositoryItem[]=inventory.items.map(i=>{
  const checkouts=i.checkouts.items,current=i.associations.items.filter(a=>a.relation==='current-checkout'),owners=current.flatMap(a=>a.nativeOwner.state==='known'?[a.nativeOwner.value]:[]),owner=checkouts.length===1&&current.length>0&&current.every(a=>a.nativeOwner.state==='known')&&i.associations.coverage.state==='complete'&&new Set(owners).size===1?owners[0]:'unknown';
  const chains=i.associations.items.flatMap(a=>a.chains.items.map(c=>({...chain(c,a.relation==='historical-branch'),association:a})));
  const attribution=i.associations.coverage.state==='complete'||chains.length>0?{state:'known' as const,value:chains}:{state:'unknown' as const,reason:i.associations.coverage.state==='not-loaded'?'Not loaded':'Attribution unavailable'};
  const checkout=checkouts.length===1?checkouts[0]:undefined;
  return {key:i.itemKey,live:i,kind:i.rowKind==='branch-only'?'branch-only':checkout?.type.state==='known'?checkout.type.value:'unknown',branch:viewFact(i.branch,v=>v===null?null:displayRef(v)),path:checkout?.path,
   head:viewFact(i.tip,v=>v??'Unborn'),workingTree:i.status.state==='not-applicable'?{state:'not-checked-out'}:viewFact(i.status,v=>v),owner,attribution,
   acceptance:i.acceptance.state==='known'?(i.acceptance.value?'accepted-result':inventory.detail==='summary'?'unavailable':chains.length?'no-accepted-result':i.mandatoryRoles.includes('default')?'not-applicable':'not-attributed'):'unavailable',
   integration:viewFact(i.ancestry,v=>({containedInDefault:v.contained,ahead:v.ahead,behind:v.behind})),upstream:viewFact(i.upstream,v=>v&&({...v,ref:displayRef(v.ref)})),
   drift:checkouts.flatMap(c=>c.drift.filter(d=>d.state==='differs').map(d=>({field:checkouts.length>1?c.path+' · '+d.field:d.field,recorded:String(d.recorded),live:String(d.live)}))),lastCommit:{state:'unknown',reason:'Not loaded'}};
 });
 const member=inventory.member.state==='known'?inventory.member.value:null,checkout=member?items.flatMap(i=>i.live?.checkouts.items??[]).find(c=>c.checkoutKey===member.checkoutKey):undefined;
 return {repositoryId:inventory.repositoryId,inventory,remote:inventory.remoteHost.state==='known'?inventory.remoteHost.value:undefined,...(inventory.remoteExecution?{remoteExecution:inventory.remoteExecution}:{}),defaultBranch:inventory.defaultBranch.state==='known'?displayRef(inventory.defaultBranch.value):'Unavailable',available:{state:'known',value:true},
 member:{branch:member?viewFact(member.branch,v=>v===null?null:displayRef(v)):{state:'unknown',reason:'Unavailable'},head:member?viewFact(member.tip,v=>v??'Unborn'):{state:'unknown',reason:'Unavailable'},workingTree:checkout?viewFact(checkout.status,v=>v):{state:'unknown',reason:'Unavailable'}},
 mandatory:inventory.mandatoryBranches.items.map(m=>({name:displayRef(m.ref),role:m.roles.includes('default')?'default':'release',roles:m.roles,exists:viewFact(m.present,v=>v),upstream:{state:'unknown',reason:'Unavailable'}})),releaseConvention:'',items,retiredRecords:inventory.counts.retiredOrMissing.state==='known'?{state:'known',value:inventory.counts.retiredOrMissing.value}:{state:'unknown',reason:'Unavailable'},observedAt:inventory.observedAt,selectedKey:selection.itemKey,
 commits:log?.commits.map(c=>({...c,date:c.committedAt}))??[],selectedCommit:selection.commit,selectedCommitFiles:detail?.changes.items.map(c=>({path:c.path,status:c.status as 'A'|'M'|'D'|'R'}))??[],tree:tree?.entries.items.map(e=>({path:e.path,type:e.kind==='tree'?'tree':e.kind==='unavailable'?'unavailable':'blob'}))??[],preview:{path:blob?.path??'',text:blob?.text??''}};
}
