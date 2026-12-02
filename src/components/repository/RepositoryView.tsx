import {AlertTriangle, Archive, Bot, CheckCircle2, ChevronRight, File, FileCode2, Folder, FolderGit2, GitBranch, GitCommitHorizontal, GitFork, GitPullRequestArrow, Layers, ListTree, PieChart, Server, ShieldCheck, Tag, UserRound, Workflow} from 'lucide-react';
import type {LucideIcon} from 'lucide-react';
import {lazy,Suspense,type CSSProperties,type ReactNode} from 'react';
import {encodeSelection} from '../../../shared/navigation.ts';
import {remoteMarkerSummary} from '../../dashboard.ts';
import {acceptanceFact, ageText, branchText, chainLinks, changeParts, countNumber, countValue, driftText, integrationFact, inventoryComposition, inventorySummary, itemKindLabel, kindLabel, ownerLabel, shortSha, upstreamFact, workingTreeFact, type Fact} from '../../repository/derive.ts';
import type {CheckoutKind, Known, OwnerChain, RepositoryItem, RepositoryObservationDraft} from '../../repository/model.ts';
import {formatCount, shortDate} from '../dashboard/display.ts';
import {Badge, Chip} from '../viz/Badge.tsx';
import {Clip} from '../viz/Clip.tsx';
import {Copyable,CopyButton} from '../viz/Copy.tsx';
import {HudPanel} from '../viz/HudPanel.tsx';
import {KpiTile} from '../viz/KpiTile.tsx';
import {Ring} from '../viz/Ring.tsx';
import {StackedBar} from '../viz/StackedBar.tsx';
import {CommitGraph} from './CommitGraph.tsx';
import {Divergence} from './Divergence.tsx';
import {FactBadge} from './FactBadge.tsx';
import {rowClick} from './rowClick.ts';
const CodeViewer=lazy(()=>import('../CodeViewer.tsx'));

export interface RepositoryControls {workspaceId:string;selectItem:(key:string)=>void;selectCommit:(commit:string)=>void;selectPath:(path:string)=>void;openRemote?:()=>void;inventoryNext?:()=>void;inventoryFirst:()=>void;inventoryPaged?:boolean;logNext?:()=>void;logFirst:()=>void;logPaged?:boolean;changesNext?:()=>void;treeNext?:()=>void;blobNext?:()=>void;blobBack?:()=>void;busy:Record<string,boolean>;errors:Record<string,string>;selectedPath:string;blobOffset:number;blobTotal?:number;parents?:string[]}
const readState=(controls:RepositoryControls|undefined,key:string,empty:string)=>controls?.errors[key]?<p className="warning" role="alert">{controls.errors[key]}</p>:<p className="empty" role={controls?.busy[key]?'status':undefined}>{controls?.busy[key]?'Reading…':empty}</p>;

const kindIcon:Record<CheckoutKind,LucideIcon>={'member-checkout':FolderGit2,'execution-worktree':Workflow,'linked-worktree':GitFork,'branch-only':GitBranch,'unknown':Layers};
const ownerIcon={'work-bundle':Workflow,harness:Bot,user:UserRound,unknown:UserRound};
const Muted=({children}:{children:ReactNode})=><span className="muted">{children}</span>;
const isMuted=(fact:Fact)=>fact.tone==='muted';
// Live presentation refs are shortened by the projection; copy their admitted raw facts.
const branchValue=(item:RepositoryItem)=>item.live?(item.live.branch.state==='known'?item.live.branch.value:null):(item.branch.state==='known'?item.branch.value:null);
const upstreamValue=(item:RepositoryItem)=>item.live?(item.live.upstream.state==='known'?item.live.upstream.value?.ref:undefined):(item.upstream.state==='known'?item.upstream.value?.ref:undefined);
const BranchLabel=({item,className}:{item:RepositoryItem;className?:string})=>{const value=branchValue(item);return value?<Copyable value={value} text={branchText(item)} textClassName={className} label="Copy branch ref"/>:<Clip text={branchText(item)} className={className}/>;};
const CommitLabel=({value,short=false}:{value:string;short?:boolean})=>value==='Unborn'?<span className="mono">{value}</span>:<Copyable value={value} text={short?shortSha(value):value} textClassName="mono" label="Copy commit ID"/>;
/** Facts that only say a value is missing read as muted text, not as a pill. */
const FactText=({fact,dot=false,prefix}:{fact:Fact;dot?:boolean;prefix?:string})=>isMuted(fact)?<span className="fact-muted">{prefix&&<span className="sr-only">{prefix}: </span>}{fact.label}</span>:<FactBadge fact={fact} dot={dot} prefix={prefix}/>;

function TreeCell({item}:{item:RepositoryItem}){
 const parts=changeParts(item);
 if(item.workingTree.state==='not-checked-out')return <span className="cell-sub muted nowrap">Not checked out</span>;
 if(!parts)return <span className="cell-sub muted nowrap">Unavailable</span>;
 if(!parts.total)return <span className="state-line tone-green"><i className="dot" aria-hidden="true"/>Clean</span>;
 return <span className="cell-stack"><span className="state-line tone-amber"><i className="dot" aria-hidden="true"/><b className="mono">{parts.total}</b> {parts.total===1?'change':'changes'}</span><Clip text={parts.text} className="cell-sub"/></span>;
}

function IntegrationCell({item,draft,scale}:{item:RepositoryItem;draft:RepositoryObservationDraft;scale:number}){
 const fact=integrationFact(item,draft.defaultBranch);
 if(fact.label==='Is default branch')return <span className="state-line tone-cyan"><GitBranch size={13} aria-hidden="true"/>Default branch</span>;
 if(item.integration.state!=='known')return <Muted>Unknown</Muted>;
 const {containedInDefault,ahead,behind}=item.integration.value;
 return <span className="cell-stack"><Divergence ahead={ahead} behind={behind} scale={scale} base={draft.defaultBranch}/>{containedInDefault?<span className="state-line tone-cyan cell-sub"><CheckCircle2 size={12} aria-hidden="true"/>Integrated</span>:<span className="cell-sub muted">Not integrated</span>}</span>;
}

function UpstreamText({item}:{item:RepositoryItem}){
 const u=item.upstream;
 if(u.state!=='known')return <span className="cell-sub muted">Upstream unavailable</span>;
 if(!u.value)return <span className="cell-sub muted">No upstream</span>;
 const {ref,ahead,behind}=u.value;
 return <span className="cell-sub upstream-line"><Copyable value={upstreamValue(item)??ref} text={ref} textClassName="mono" label="Copy upstream ref"/>{ahead||behind?<span className="mono">↑{ahead} ↓{behind}</span>:<span className="tone-green">in sync</span>}</span>;
}

function TaskCell({item}:{item:RepositoryItem}){
 const fact=acceptanceFact(item),accept=item.acceptance==='accepted-result'?<Badge tone="blue" dot>Accepted</Badge>:item.acceptance==='no-accepted-result'?<FactBadge fact={fact}/>:null;
 if(item.attribution.state!=='known')return <span className="cell-stack"><Muted>{item.attribution.reason==='Not loaded'?'Attribution not loaded':'Attribution unavailable'}</Muted>{accept}</span>;
 let task:string|null=null,more=0;
 if(item.live){const latest=item.live.latestChain;task=latest.state==='known'&&latest.value?.task.state==='known'?latest.value.task.value.id:null;const extra=item.live.additionalTaskCount;more=extra.state==='known'?extra.value:extra.state==='partial'&&extra.minimum>0?extra.minimum:-1;}
 else{const chains=item.attribution.value,first=chains[0];task=first?first.taskId??first.planId??first.specificationId??'Unidentified link':null;more=Math.max(0,chains.length-1);}
 return <span className="cell-stack">
  {task?<span className="task-line">{task==='Unidentified link'?<Clip text={task} className="mono"/>:<Copyable value={task} textClassName="mono" label="Copy task reference ID"/>}{more>0&&<span className="chip mono">+{more}{item.live?.additionalTaskCount.state==='partial'?'+':''}</span>}{more<0&&<span className="chip mono muted" title="Additional task count unavailable">+?<span className="sr-only"> additional tasks unavailable</span></span>}</span>:<Muted>{item.attribution.value.length?'Latest task unavailable':'No task chain'}</Muted>}
  {accept??(task&&!isMuted(fact)?null:item.acceptance!=='not-attributed'&&item.acceptance!=='unavailable'?<span className="cell-sub muted">{fact.label}</span>:null)}
 </span>;
}

function Heading({draft,title,picker,controls}:{draft:RepositoryObservationDraft|null;title:string;picker?:ReactNode;controls?:RepositoryControls}){
 const remoteSummary=draft?.remoteExecution?remoteMarkerSummary(draft.remoteExecution):null;
 return <div className="page-heading view-heading repository-heading">
  <div className="repository-title">
   <h1>{draft?<Copyable value={draft.repositoryId} label="Copy repository ID"/>:title}</h1>
   {draft&&<p className="repository-meta">
    <span className="meta-item"><FolderGit2 size={13} aria-hidden="true"/>{draft.remote?<span className="mono">{draft.remote}</span>:<Muted>Remote unavailable</Muted>}</span>
    <span className="meta-item"><GitBranch size={13} aria-hidden="true"/><span className="sr-only">Default branch </span>{draft.inventory&&draft.inventory.defaultBranch.state!=='known'?<Muted>Default branch unavailable</Muted>:<Copyable value={draft.inventory?.defaultBranch.state==='known'?draft.inventory.defaultBranch.value:draft.defaultBranch} text={draft.defaultBranch} textClassName="mono" label="Copy default branch ref"/>}</span>
    <span className="meta-item">Observed <time className="mono" dateTime={draft.observedAt}>{shortDate(draft.observedAt)}</time></span>
   </p>}
   {remoteSummary&&<div className="remote-badge-row" aria-label="Remote execution policy">
    <Badge tone={draft!.remoteExecution!.mode==='required'?'amber':'cyan'}><Server size={11} aria-hidden="true"/>{remoteSummary.modeLabel}</Badge>
    {remoteSummary.environments.map(env=><Chip key={env.name} mono>{env.name} · {env.osFamily}{env.arch?'/'+env.arch:''}{env.isDefault?' · default':''}</Chip>)}
    {controls?.openRemote&&<button type="button" className="link-button" onClick={controls.openRemote}>Remote resources <ChevronRight size={12} aria-hidden="true"/></button>}
   </div>}
  </div>
  {picker}
 </div>;
}

function Kpis({draft}:{draft:RepositoryObservationDraft}){
 const counts=draft.inventory?.counts,summary=inventorySummary(draft);
 if(!summary.available)return null;
 const num=(live:keyof NonNullable<typeof counts>,draftValue:number|null)=>counts?countNumber(counts[live]):draftValue;
 const val=(live:keyof NonNullable<typeof counts>,draftValue:number|null)=>counts?countValue(counts[live]):draftValue===null?null:formatCount(draftValue);
 const checkouts=num('checkouts',summary.checkouts),owned=num('ownedCheckouts',summary.owned),branches=num('branches',summary.branches),integrated=num('integrated',summary.integrated),changed=num('changed',summary.withChanges);
 const attributed=counts?countNumber(counts.attributed):null,unattributed=num('unattributed',summary.unattributed),unknownAttribution=counts?countNumber(counts.unknownAttribution):null;
 const ownedText=val('ownedCheckouts',summary.owned),integratedText=val('integrated',summary.integrated),checkoutsText=val('checkouts',summary.checkouts);
 const unknownCount=counts?.unknownAttribution,unknownText=unknownCount?countValue(unknownCount):null;
 const attributionDetail=!unknownCount?null:unknownText!==null&&unknownText!=='0'?`${unknownText} attribution unknown`:unknownCount.state==='known'?'Items without a task chain':unknownCount.state==='not-loaded'?'Attribution not loaded':'Attribution unavailable';
 const ring=(value:number|null,total:number|null,label:string,tone:'cyan'|'blue'|'amber')=>value!==null&&total?<Ring value={value} total={total} tone={tone} label={label}/>:undefined;
 return <dl className="kpi-strip repository-kpis" aria-label="Branch and worktree summary">
  <KpiTile label="Checkouts" icon={FolderGit2} tone="cyan" value={val('checkouts',summary.checkouts)} detail={ownedText!==null?`${ownedText} WorkBundle-owned`:'Ownership unavailable'} visual={ring(owned,checkouts,`${owned} of ${checkouts} checkouts are WorkBundle-owned`,'cyan')}/>
  <KpiTile label="Branches" icon={GitBranch} tone="blue" value={val('branches',summary.branches)} detail={integratedText!==null?`${integratedText} integrated into ${draft.defaultBranch}`:'Integration unavailable'} visual={ring(integrated,branches,`${integrated} of ${branches} branches integrated into ${draft.defaultBranch}`,'blue')}/>
  <KpiTile label="With changes" icon={FileCode2} tone="amber" value={val('changed',summary.withChanges)} detail={checkoutsText!==null?`of ${checkoutsText} checkouts`:'Uncommitted work in a checkout'} visual={ring(changed,checkouts,`${changed} of ${checkouts} checkouts have uncommitted changes`,'amber')}/>
  <KpiTile label="Accepted results" icon={CheckCircle2} tone="blue" value={val('accepted',summary.accepted)} detail="Task acceptance recorded"/>
  <KpiTile label="Unattributed" icon={AlertTriangle} tone="muted" value={val('unattributed',summary.unattributed)}
   detail={attributionDetail??`${summary.drift} with drift`}
   visual={attributed!==null&&unattributed!==null&&unknownAttribution!==null?<StackedBar thin label="Attribution" segments={[{key:'attributed',label:'Attributed',value:attributed,tone:'blue' as const},{key:'unattributed',label:'Unattributed',value:unattributed,tone:'muted' as const},{key:'unknown',label:'Unknown',value:unknownAttribution,tone:'amber' as const}].filter(x=>x.value>0)}/>:undefined}/>
  <KpiTile label="Retired or missing" icon={Archive} tone="purple" value={counts?countValue(counts.retiredOrMissing):summary.retired===null?null:formatCount(summary.retired)} detail="Records without a checkout"/>
 </dl>;
}

function RepositoryPanel({draft}:{draft:RepositoryObservationDraft}){
 const main=draft.items.find(i=>i.kind==='member-checkout'),memberTree=workingTreeFact({workingTree:draft.member.workingTree} as RepositoryItem);
 const releases=draft.mandatory.filter(m=>m.role==='release');
 return <HudPanel id="repository-status" title="Repository" icon={FolderGit2} className="repository-status" aside={draft.releaseConvention?<span className="chip mono" title="Release branches are local branches matching this user-declared pattern">{'release: '+draft.releaseConvention}</span>:undefined}>
  <dl className="fact-grid">
   <div><dt>Member branch</dt><dd>{draft.member.branch.state==='known'?(draft.member.branch.value?<Copyable value={draft.inventory?.member.state==='known'&&draft.inventory.member.value.branch.state==='known'?draft.inventory.member.value.branch.value??draft.member.branch.value:draft.member.branch.value} text={draft.member.branch.value} textClassName="mono" label="Copy member branch ref"/>:<Clip text="Detached HEAD" className="mono"/>):<Muted>Unavailable</Muted>}</dd></div>
   <div><dt>HEAD</dt><dd>{draft.member.head.state==='known'?<CommitLabel value={draft.member.head.value} short/>:<Muted>Unavailable</Muted>}</dd></div>
   <div><dt>Working tree</dt><dd><FactText fact={memberTree} dot/></dd></div>
   <div><dt>Upstream</dt><dd>{main?<UpstreamText item={main}/>:<Muted>Unavailable</Muted>}</dd></div>
  </dl>
  <h3 className="detail-heading" id="mandatory-title"><ShieldCheck size={14} aria-hidden="true"/>Mandatory branches</h3>
  <ul className="mandatory-list" aria-labelledby="mandatory-title">
   {draft.mandatory.map((m,index)=><li key={m.name} className="mandatory-row">
    <span className="mandatory-name">{m.role==='default'?<GitBranch size={14} aria-hidden="true"/>:<Tag size={14} aria-hidden="true"/>}<Copyable value={draft.inventory?.mandatoryBranches.items[index]?.ref??m.name} text={m.name} textClassName="mono" label="Copy mandatory branch ref"/></span>
    <span className="chip">{(m.roles??[m.role]).map(role=>role==='default'?'Default':'Release').join(' · ')}</span>
    {m.exists.state!=='known'?<Muted>Presence unavailable</Muted>:m.exists.value?<Badge tone="green" dot>Exists</Badge>:<Badge tone="red" dot>Missing</Badge>}
    {!draft.inventory&&<span className="mandatory-where">{m.checkedOutAt?<Copyable value={m.checkedOutAt} text={'Checked out · '+m.checkedOutAt} label="Copy checkout path"/>:<Muted>Not checked out</Muted>}</span>}
   </li>)}
  </ul>
  {!draft.mandatory.length&&<p className="empty">No mandatory branches observed.</p>}
  {!draft.inventory&&!releases.length&&<p className="panel-foot">Release branches: none matching <span className="mono">{draft.releaseConvention}</span></p>}
 </HudPanel>;
}

function CompositionPanel({draft,controls}:{draft:RepositoryObservationDraft;controls?:RepositoryControls}){
 const {kinds,trees,integration}=inventoryComposition(draft),paged=!!draft.inventory?.nextCursor||!!controls?.inventoryPaged;
 const row=(title:string,segments:typeof kinds)=><div className="composition-row"><h3>{title}</h3><StackedBar legend label={title} segments={segments.filter(s=>s.value>0||s.key!=='unknown')}/></div>;
 return <HudPanel id="inventory-composition" title="Composition" icon={PieChart} className="composition-panel" aside={<span className="muted mono">{draft.items.length} rows</span>}>
  <div className="composition-body">
   {row('Row kind',kinds)}
   {row('Working tree',trees)}
   {row(`Integration into ${draft.defaultBranch}`,integration)}
  </div>
  <p className="panel-foot">{paged?'Rows on the current inventory page.':'All observed rows.'} Integration excludes the default branch and detached checkouts; rows whose branch is unavailable count as unknown.</p>
 </HudPanel>;
}

function InventoryPanel({draft,controls}:{draft:RepositoryObservationDraft;controls?:RepositoryControls}){
 const scale=Math.max(1,...draft.items.map(i=>i.integration.state==='known'?Math.max(i.integration.value.ahead,i.integration.value.behind):0));
 const paging=controls&&(controls.inventoryNext||controls.inventoryPaged);
 const reasons=new Set(draft.items.map(i=>i.attribution.state==='unknown'&&i.acceptance!=='accepted-result'&&i.acceptance!=='no-accepted-result'?i.attribution.reason:null));
 const sharedAttribution=draft.items.length>0&&reasons.size===1&&!reasons.has(null)?[...reasons][0]:null;
 return <HudPanel id="inventory" title="Branches and worktrees" icon={Layers} className="inventory-panel" aside={<span className="muted"><span className="mono">{draft.items.length}</span> rows · one per branch or detached checkout</span>}>
  {!draft.items.length?<p className="empty">{draft.inventory&&draft.inventory.coverage.state!=='complete'?'Inventory incomplete':'No branches or checkouts observed.'}</p>:<div className="table-scroll inventory-scroll"><table className={'data-table inventory-table'+(sharedAttribution?' no-task':'')}>
   <colgroup><col className="c-item"/>{!sharedAttribution&&<col className="c-task"/>}<col className="c-tree"/><col className="c-integration"/><col className="c-commit"/></colgroup>
   <thead><tr><th scope="col">Branch / checkout</th>{!sharedAttribution&&<th scope="col">Task</th>}<th scope="col">Working tree</th><th scope="col">vs {draft.defaultBranch}</th><th scope="col">{draft.inventory?'Tip · upstream':'Last commit'}</th></tr></thead>
   <tbody>{draft.items.map(item=>{const Icon=kindIcon[item.kind],selected=item.key===draft.selectedKey;return <tr key={item.key} className={'inventory-row'+(selected?' is-selected':'')} aria-current={selected||undefined} data-selectable={controls?'':undefined} onClick={controls&&rowClick(()=>controls.selectItem(item.key))}>
    <td><div className="item-cell">
     <span className="item-head"><Icon size={15} aria-hidden="true"/>{controls?<span className="copyable item-identity"><button className="mono item-branch" aria-pressed={selected} onClick={()=>controls.selectItem(item.key)}><Clip text={branchText(item)} focusable={false}/></button>{branchValue(item)&&<CopyButton value={branchValue(item)!} label="Copy branch ref"/>}</span>:<BranchLabel item={item} className="mono item-branch"/>}</span>
     <span className="item-meta"><span className="item-kind">{itemKindLabel(item)}</span>{item.path&&<Copyable value={item.path} textClassName="mono item-path" label="Copy checkout path"/>}</span>
     {item.drift.length>0&&<span className="drift-flag"><AlertTriangle size={12} aria-hidden="true"/><Clip text={'Drift · '+driftText(item)}/></span>}
    </div></td>
    {!sharedAttribution&&<td><TaskCell item={item}/></td>}
    <td><TreeCell item={item}/></td>
    <td><IntegrationCell item={item} draft={draft} scale={scale}/></td>
    <td>{draft.inventory?<span className="cell-stack">{item.head.state==='known'?<CommitLabel value={item.head.value} short/>:<Muted>Tip unavailable</Muted>}<UpstreamText item={item}/></span>:item.lastCommit.state==='known'?<span className="cell-stack"><CommitLabel value={item.lastCommit.value.id} short/><span className="cell-sub muted">{ageText(item.lastCommit.value.date,draft.observedAt)}</span></span>:<Muted>Unavailable</Muted>}</td>
   </tr>;})}</tbody>
  </table></div>}
  {paging&&<div className="panel-foot pager">{controls.inventoryPaged&&<button className="link-button" onClick={controls.inventoryFirst}>First page</button>}{controls.inventoryNext&&<button className="link-button" onClick={controls.inventoryNext}>Next page</button>}</div>}
  {(draft.inventory||sharedAttribution)&&<p className="panel-foot">{sharedAttribution&&<>Task attribution {sharedAttribution==='Not loaded'?'was not loaded':'is unavailable'} for every row, so the task column is omitted. </>}{draft.inventory&&'Upstream counts are as of the last fetch.'}</p>}
  {!draft.inventory&&<details className="retired-records">
   <summary><Archive size={14} aria-hidden="true"/>Retired or missing records ({draft.retiredRecords.state==='known'?formatCount(draft.retiredRecords.value):'Unavailable'})</summary>
   <p>Runtime records whose checkout path no longer exists. They are listed separately from live checkouts and never counted as branches; the per-record list arrives with stage-2 observations.</p>
  </details>}
 </HudPanel>;
}

function Chain({chain,controls}:{chain:OwnerChain;controls?:RepositoryControls}){
 const links=chainLinks(chain);
 if(chain.references)return <div className="chain-block">
  {(chain.association||chain.historical)&&<p className="chain-meta">{chain.historical&&<span className="chip">Historical</span>}{chain.association&&<span className="mono muted"><Copyable value={chain.association.executionId} label="Copy association execution ID"/> · {chain.association.lifecycle.state==='known'?chain.association.lifecycle.value:'Lifecycle unavailable'} · {countValue(chain.association.bindingCount)!==null?countValue(chain.association.bindingCount)+' bindings':chain.association.bindingCount.state==='not-loaded'?'bindings not loaded':'bindings unavailable'}</span>}</p>}
  <ol className="owner-chain" aria-label="Ownership chain">{chain.references.map((r,i)=><li key={r.recordKey??r.path+String(i)}><span className="chain-kind">{r.type}</span>{controls&&r.recordKey?<span className="copyable"><a className="mono" href={encodeSelection({workspaceId:controls.workspaceId,recordKey:r.recordKey})}><Clip text={r.id} focusable={false}/></a><CopyButton value={r.id} label="Copy artifact ID"/></span>:<Copyable value={r.id} textClassName="mono" label="Copy artifact ID"/>}</li>)}</ol>
  {chain.acceptedEntries?.map((a,i)=><p className="chain-accepted" key={a.reference.path+i}><CheckCircle2 size={13} aria-hidden="true"/><Copyable value={a.reference.id} textClassName="mono" label="Copy accepted result ID"/><span className="muted">{a.acceptedAt?'Accepted '+shortDate(a.acceptedAt):a.recordedDate?'Recorded '+a.recordedDate:'Date unavailable'}</span></p>)}
 </div>;
 return <div className="chain-block"><ol className="owner-chain" aria-label="Ownership chain">{links.map(l=><li key={l.kind}><span className="chain-kind">{l.kind}</span><Copyable value={l.id} textClassName="mono" label={'Copy '+l.kind.toLowerCase()+' ID'}/></li>)}</ol></div>;
}

function Checkouts({item}:{item:RepositoryItem}){
 const live=item.live!;
 if(!live.checkouts.items.length)return <p className="muted detail-note">{live.checkouts.coverage.state==='complete'?'Not checked out.':'Checkouts unavailable.'}</p>;
 return <div className="table-scroll"><table className="data-table checkout-table">
  <colgroup><col className="c-path"/><col className="c-type"/><col className="c-head"/><col className="c-tree"/><col className="c-owner"/><col className="c-fresh"/></colgroup>
  <thead><tr><th scope="col">Path</th><th scope="col">Type</th><th scope="col">HEAD</th><th scope="col">Working tree</th><th scope="col">Native owner</th><th scope="col">Accepted commit</th></tr></thead>
  <tbody>{live.checkouts.items.map(c=>{const owners=c.associations.items.filter(a=>a.relation==='current-checkout').map(a=>a.nativeOwner.state==='known'?ownerLabel[a.nativeOwner.value]:'Unknown').join(', ');return <tr key={c.checkoutKey}>
   <td><Copyable value={c.path} textClassName="mono" label="Copy checkout path"/></td>
   <td>{c.type.state==='known'?kindLabel[c.type.value]:<Muted>Unknown</Muted>}</td>
   <td>{c.tip.state==='known'?(c.tip.value?<CommitLabel value={c.tip.value} short/>:<span className="mono">Unborn</span>):<Muted>Unavailable</Muted>}</td>
   <td><FactText fact={workingTreeFact({workingTree:c.status.state==='known'?c.status:{state:'unknown',reason:'Unavailable'}} as RepositoryItem)} dot/></td>
   <td>{owners&&owners!=='Unknown'?owners:<Muted>Unknown</Muted>}</td>
   <td>{c.acceptanceFreshness.state==='known'?(c.acceptanceFreshness.value==='at-accepted-commit'?<span className="state-line tone-green"><i className="dot" aria-hidden="true"/>At accepted commit</span>:<span className="state-line tone-amber"><i className="dot" aria-hidden="true"/>Moved since acceptance</span>):<Muted>Unavailable</Muted>}</td>
  </tr>;})}</tbody>
 </table></div>;
}

function DetailPanel({draft,item,controls}:{draft:RepositoryObservationDraft;item:RepositoryItem;controls?:RepositoryControls}){
 const Icon=ownerIcon[item.owner],r=item.runtime,chains=item.attribution.state==='known'?item.attribution.value:null;
 const accepted=chains?.find(c=>c.acceptedAt),fact=integrationFact(item,draft.defaultBranch);
 const integration=item.integration.state==='known'&&!item.integration.value.containedInDefault&&fact.label!=='Is default branch'?{...fact,label:`Not integrated into ${draft.defaultBranch}`}:fact;
 const scale=item.integration.state==='known'?Math.max(1,item.integration.value.ahead,item.integration.value.behind):1;
 return <HudPanel id="item-detail" title="Selected item" icon={ListTree} className="detail-panel" aside={<FactText fact={acceptanceFact(item)}/>}>
  <div className="detail-body">
   <div className="detail-title"><BranchLabel item={item} className="mono"/><span className="chip">{itemKindLabel(item)}</span>{item.owner!=='unknown'&&<span className="owner-kind"><Icon size={13} aria-hidden="true"/>{ownerLabel[item.owner]}</span>}</div>
   <dl className="fact-grid">
    {!draft.inventory&&<div><dt>Path</dt><dd>{item.path?<Copyable value={item.path} textClassName="mono" label="Copy checkout path"/>:<Clip text="Not checked out" className="mono"/>}</dd></div>}
    <div><dt>HEAD</dt><dd>{item.head.state==='known'?<CommitLabel value={item.head.value}/>:<Muted>Unavailable</Muted>}</dd></div>
    <div><dt>Working tree</dt><dd><FactText fact={workingTreeFact(item)} dot/></dd></div>
    <div><dt>vs {draft.defaultBranch}</dt><dd className="cell-stack"><FactText fact={integration}/>{item.integration.state==='known'&&integration.label!=='Is default branch'&&<Divergence ahead={item.integration.value.ahead} behind={item.integration.value.behind} scale={scale} base={draft.defaultBranch}/>}</dd></div>
    <div><dt>Upstream</dt><dd><span className="copyable"><FactText fact={upstreamFact(item)}/>{upstreamValue(item)&&<CopyButton value={upstreamValue(item)!} label="Copy upstream ref"/>}</span></dd></div>
    {chains!==null&&<div><dt>Accepted</dt><dd>{accepted?.acceptedAt?<time className="mono" dateTime={accepted.acceptedAt}>{shortDate(accepted.acceptedAt)}</time>:<Muted>{chains.length?'Time unavailable':'No accepted result'}</Muted>}</dd></div>}
    {!draft.inventory&&<div><dt>Last commit</dt><dd>{item.lastCommit.state==='known'?<span className="mono"><CommitLabel value={item.lastCommit.value.id} short/> · {ageText(item.lastCommit.value.date,draft.observedAt)}</span>:<Muted>Unavailable</Muted>}</dd></div>}
   </dl>
   {item.drift.length>0&&<p className="drift-note"><AlertTriangle size={14} aria-hidden="true"/>{driftText(item)}</p>}
   {!draft.inventory&&<h3 className="detail-heading"><Workflow size={14} aria-hidden="true"/>Runtime record</h3>}
   {!draft.inventory&&(r?<dl className="fact-grid">
    <div><dt>Execution</dt><dd>{r.executionId?<Copyable value={r.executionId} textClassName="mono" label="Copy execution ID"/>:<Clip text="Unavailable" className="mono"/>}</dd></div>
    <div><dt>Base commit</dt><dd>{r.baseCommit?<CommitLabel value={r.baseCommit} short/>:<Clip text="Unavailable" className="mono"/>}</dd></div>
    <div><dt>Created</dt><dd><time className="mono" dateTime={r.createdAt}>{shortDate(r.createdAt)}</time></dd></div>
    <div><dt>Cleanup policy</dt><dd className="mono">{r.cleanupPolicy}</dd></div>
    <div><dt>Recorded lifecycle</dt><dd><span className="mono">{r.lifecycle}</span> <span className="muted">· as recorded</span></dd></div>
    <div><dt>Binding</dt><dd className="mono">{r.bindingState??'No binding'}</dd></div>
   </dl>:<p className="muted detail-note">No WorkBundle runtime record for this item.</p>)}
   {item.live&&<><h3 className="detail-heading"><FolderGit2 size={14} aria-hidden="true"/>Checkouts <span className="mono muted">{item.live.checkouts.items.length}</span></h3><Checkouts item={item}/></>}
   <h3 className="detail-heading"><GitPullRequestArrow size={14} aria-hidden="true"/>{draft.inventory?'Task associations':'Ownership'}</h3>
   {chains===null?<p className="muted detail-note">{item.attribution.state==='unknown'?(item.attribution.reason==='Not loaded'?'Attribution not loaded.':'Attribution unavailable.'):''}</p>
    :!chains.length?<p className="muted detail-note">No task chain is recorded for this item.</p>
    :chains.map((c,i)=><Chain key={i} chain={c} controls={controls}/>)}
  </div>
 </HudPanel>;
}

const statusTone={A:'green',M:'amber',D:'red',R:'blue'} as const;
const statusWord={A:'Added',M:'Modified',D:'Deleted',R:'Renamed'};

function TreeCrumbs({path,controls}:{path:string;controls:RepositoryControls}){
 const directory=path.endsWith('/')?path.slice(0,-1):path.includes('/')?path.slice(0,path.lastIndexOf('/')):'';
 const parts=directory?directory.split('/'):[];
 return <nav className="tree-crumbs" aria-label="Directory">
  <button className="link-button" aria-current={!parts.length||undefined} onClick={()=>controls.selectPath('')}>Root</button>
  {parts.map((part,i)=>{const target=parts.slice(0,i+1).join('/')+'/';return <span key={target} className="tree-crumb"><ChevronRight size={12} aria-hidden="true"/><span className="copyable"><button className="link-button mono" aria-current={i===parts.length-1||undefined} onClick={()=>controls.selectPath(target)}>{part}</button><CopyButton value={target} label="Copy directory path"/></span></span>;})}
 </nav>;
}

function ChangedFiles({draft,controls}:{draft:RepositoryObservationDraft;controls?:RepositoryControls}){
 const files=draft.selectedCommitFiles;
 return <section className="file-changes" aria-labelledby="changed-files-title">
  <h3 className="detail-heading" id="changed-files-title">Changed in this commit {files.length>0&&<span className="mono muted">{files.length}</span>}</h3>
  {files.length>0&&<div className="change-summary"><StackedBar legend label="Changed files by status" segments={(['A','M','D','R'] as const).map(s=>({key:s,label:statusWord[s],value:files.filter(f=>f.status===s).length,tone:statusTone[s]})).filter(s=>s.value>0)}/></div>}
  {files.length>0&&<ul className="changed-files row-list">{files.map(f=><li key={f.path} className={controls?.selectedPath===f.path?'is-selected':undefined} onClick={controls&&rowClick(()=>controls.selectPath(f.path))}><span className={'status-letter tone-'+statusTone[f.status]} title={statusWord[f.status]}>{f.status}<span className="sr-only"> {statusWord[f.status]}</span></span>{controls?<span className="copyable file-identity"><button className="mono" aria-pressed={controls.selectedPath===f.path} onClick={()=>controls.selectPath(f.path)}><Clip text={f.path} focusable={false}/></button><CopyButton value={f.path} label="Copy changed file path"/></span>:<Copyable value={f.path} textClassName="mono" label="Copy changed file path"/>}</li>)}</ul>}
  {controls&&!files.length&&readState(controls,'detail',draft.selectedCommit?'No changed files observed.':'Select a commit.')}
  {controls?.parents&&<p className="parent-line">{controls.parents.length?<>{controls.parents.length>1?'Parents':'Parent'}{controls.parents.map(parent=><span key={parent} className="copyable"><button className="link-button mono" onClick={()=>controls.selectCommit(parent)}>{shortSha(parent)}</button><CopyButton value={parent} label="Copy parent commit ID"/></span>)}<span className="muted">· diff against the first parent</span></>:<span className="muted">Root commit · compared with an empty tree</span>}</p>}
  {controls?.changesNext&&<div className="panel-foot pager"><button className="link-button" onClick={controls.changesNext}>More changed files</button></div>}
 </section>;
}

function FileNavigation({draft,controls}:{draft:RepositoryObservationDraft;controls?:RepositoryControls}){
 const directory=controls?(controls.selectedPath.endsWith('/')?controls.selectedPath.slice(0,-1):controls.selectedPath.includes('/')?controls.selectedPath.slice(0,controls.selectedPath.lastIndexOf('/')):''):'';
 const baseDepth=directory?directory.split('/').length:0;
 return <section className="file-nav" aria-labelledby="tree-title">
  <div className="file-nav-tree">
   {draft.tree.length>0&&<ul className="file-tree row-list">{draft.tree.map(e=>{const depth=Math.max(0,e.path.split('/').length-1-baseDepth),name=e.path.split('/').pop()!,target=e.path+(e.type==='tree'?'/':''),selected=controls?controls.selectedPath===target:e.path===draft.preview.path;return <li key={e.path} style={{'--depth':depth} as CSSProperties} className={selected?'is-selected':undefined} aria-current={selected||undefined} onClick={controls&&e.type!=='unavailable'?rowClick(()=>controls.selectPath(target)):undefined}>
    {e.type==='tree'?<Folder size={14} aria-hidden="true" className="tree-folder"/>:<File size={14} aria-hidden="true"/>}{controls?<span className="copyable file-identity"><button className="mono" aria-pressed={selected} aria-disabled={e.type==='unavailable'||undefined} onClick={()=>{if(e.type!=='unavailable')controls.selectPath(target);}}><Clip text={name} focusable={false}/>{e.type==='unavailable'&&<span className="sr-only"> (unavailable)</span>}</button><CopyButton value={target} label={e.type==='tree'?'Copy directory path':'Copy file path'}/></span>:<Copyable value={target} text={name} textClassName="mono" label={e.type==='tree'?'Copy directory path':'Copy file path'}/>}
   </li>;})}</ul>}
   {controls&&!draft.tree.length&&readState(controls,'tree',draft.selectedCommit?'No entries observed.':'Select a commit.')}
   {controls?.treeNext&&<div className="panel-foot pager"><button className="link-button" onClick={controls.treeNext}>More entries</button></div>}
  </div>
 </section>;
}

function FileViewer({draft,controls}:{draft:RepositoryObservationDraft;controls?:RepositoryControls}){
 const text=draft.preview.text,start=controls?.blobOffset??0,total=controls?.blobTotal;
 return <section className="file-viewer" aria-labelledby="file-preview-title">
  <h3 className="sr-only" id="file-preview-title">File preview</h3>
  <div className="file-preview-head"><FileCode2 size={14} aria-hidden="true"/>{draft.preview.path||controls?.selectedPath?<Copyable value={draft.preview.path||controls!.selectedPath} textClassName="mono" label="Copy preview path"/>:<Clip text="No file selected" className="mono"/>}</div>
  {draft.preview.path?<div className="file-preview-body code-preview"><Suspense fallback={<p className="empty" role="status">Loading local code viewer…</p>}><CodeViewer text={text} path={draft.preview.path}/></Suspense></div>:<div className="preview-empty">{readState(controls,'blob','Select a file in the commit tree or changed files.')}</div>}
  {controls&&draft.preview.path&&<div className="panel-foot pager"><span className="muted">Characters <span className="mono">{formatCount(text.length?start+1:0)}–{formatCount(start+text.length)}</span>{total!==undefined&&<> of <span className="mono">{formatCount(total)}</span></>}</span>{controls.blobBack&&<button className="link-button" onClick={controls.blobBack}>Previous part</button>}{controls.blobNext&&<button className="link-button" onClick={controls.blobNext}>Next part</button>}</div>}
 </section>;
}

function FilesPanel({draft,controls}:{draft:RepositoryObservationDraft;controls?:RepositoryControls}){
 const commit=draft.commits.find(c=>c.id===draft.selectedCommit);
 return <HudPanel id="commit-files" title="Files" icon={FileCode2} className="files-panel" aside={draft.selectedCommit?<span className="mono muted">at <CommitLabel value={draft.selectedCommit} short/>{commit?' · '+shortDate(commit.date):''}</span>:undefined}>
  <ChangedFiles draft={draft} controls={controls}/>
  <div className="file-lower">
   <div className="file-lower-head"><h3 className="sr-only" id="tree-title">Tree at this commit</h3>{controls&&draft.selectedCommit&&<TreeCrumbs path={controls.selectedPath} controls={controls}/>}</div>
   <div className="file-browser">
    <FileNavigation draft={draft} controls={controls}/>
    <FileViewer draft={draft} controls={controls}/>
   </div>
  </div>
 </HudPanel>;
}

/** Repository observation page, driven by the live projection or the DEV-only fixture preview. */
export function RepositoryView({draft,controls,picker,title='Repository',pending}:{draft:RepositoryObservationDraft|null;controls?:RepositoryControls;picker?:ReactNode;title?:string;pending?:ReactNode}){
 if(!draft)return <div className="workspace-view repository-view"><Heading draft={null} title={title} picker={picker} controls={controls}/>{pending}</div>;
 const summary=inventorySummary(draft);
 if(!summary.available)return <div className="workspace-view repository-view">
  <Heading draft={draft} title={title} picker={picker} controls={controls}/>
  <div className="hud-panel panel-state"><p className="warning">Inventory unavailable · {draft.available.state==='unknown'?draft.available.reason:''}</p></div>
 </div>;
 const selected=draft.items.find(i=>i.key===draft.selectedKey)??(draft.inventory?undefined:draft.items[0]);
 return <div className="workspace-view repository-view">
  <Heading draft={draft} title={title} picker={picker} controls={controls}/>
  <Kpis draft={draft}/>
  <div className="repository-top">
   <RepositoryPanel draft={draft}/>
   <CompositionPanel draft={draft} controls={controls}/>
  </div>
  <InventoryPanel draft={draft} controls={controls}/>
  {!selected&&controls&&<HudPanel id="item-detail" title="Selected item" icon={ListTree} className="detail-panel"><p className="empty">Select a branch or checkout above to see its checkouts, task associations and commits.</p></HudPanel>}
  {selected&&<DetailPanel draft={draft} item={selected} controls={controls}/>}
  <HudPanel id="commit-browser" title="Commits" icon={GitCommitHorizontal} className="commit-panel" aside={selected?<span className="panel-aside-line muted"><BranchLabel item={selected} className="mono"/>{draft.commits.length>0&&<span className="nowrap">· <span className="mono">{draft.commits.length}</span> shown</span>}</span>:undefined}>
   {controls&&!draft.commits.length?readState(controls,'log',selected?'No commits observed.':'Select an item.'):<CommitGraph commits={draft.commits} selected={draft.selectedCommit} defaultBranch={draft.defaultBranch} onSelect={controls?.selectCommit}/>}
   {controls&&selected&&(controls.logNext||controls.logPaged)&&<div className="panel-foot pager">{controls.logPaged&&<button className="link-button" onClick={controls.logFirst}>Back to latest</button>}{controls.logNext&&<button className="link-button" onClick={controls.logNext}>Older commits</button>}</div>}
  </HudPanel>
  <FilesPanel draft={draft} controls={controls}/>
 </div>;
}
