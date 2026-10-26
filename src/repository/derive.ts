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

export const kindLabel:Record<CheckoutKind,string>={'member-checkout':'Member checkout','execution-worktree':'Execution worktree','linked-worktree':'Linked worktree','branch-only':'Branch only'};
export const ownerLabel:Record<ItemOwner,string>={'work-bundle':'WorkBundle','harness':'Harness','user':'User','unknown':'Unknown'};

const acceptanceFacts:Record<Acceptance,Fact>={
 'accepted-result':{label:'Accepted result recorded',tone:'blue'},
 'no-accepted-result':{label:'No accepted result',tone:'outline'},
 'not-attributed':{label:'Unattributed',tone:'muted'},
 'not-applicable':{label:'Not applicable',tone:'muted'},
 'unavailable':{label:'Unavailable',tone:'red'},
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
 if(isDefault(item,defaultBranch))return {label:'Is default branch',tone:'cyan'};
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
