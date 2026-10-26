import {AlertTriangle, Archive, Bot, CheckCircle2, File, FileCode2, Folder, FolderGit2, GitBranch, GitCommitHorizontal, GitFork, GitPullRequestArrow, Layers, ListTree, ShieldCheck, Tag, UserRound, Workflow} from 'lucide-react';
import type {LucideIcon} from 'lucide-react';
import {lazy,Suspense,type CSSProperties} from 'react';
import {encodeSelection} from '../../../shared/navigation.ts';
import {countText} from '../../repository/derive.ts';
const CodeViewer=lazy(()=>import('../CodeViewer.tsx'));
export interface RepositoryControls {workspaceId:string;selectItem:(key:string)=>void;selectCommit:(commit:string)=>void;selectPath:(path:string)=>void;inventoryNext?:()=>void;inventoryFirst:()=>void;logNext?:()=>void;logFirst:()=>void;changesNext?:()=>void;treeNext?:()=>void;blobNext?:()=>void;blobBack?:()=>void;busy:Record<string,boolean>;errors:Record<string,string>;selectedPath:string;blobOffset:number;blobTotal?:number;parents?:string[]}
const readState=(controls:RepositoryControls|undefined,key:string,empty:string)=>controls?.errors[key]?<p className="warning" role="alert">{controls.errors[key]}</p>:<p className="empty" role={controls?.busy[key]?'status':undefined}>{controls?.busy[key]?'Reading…':empty}</p>;
import {acceptanceFact, ageText, branchText, chainLinks, driftText, integrationFact, inventorySummary, kindLabel, ownerLabel, shortSha, upstreamFact, workingTreeFact, type Fact} from '../../repository/derive.ts';
import type {CheckoutKind, Known, OwnerChain, RepositoryItem, RepositoryObservationDraft} from '../../repository/model.ts';
import {formatCount, shortDate} from '../dashboard/display.ts';
import {Badge} from '../viz/Badge.tsx';
import {Clip} from '../viz/Clip.tsx';
import {HudPanel} from '../viz/HudPanel.tsx';
import {KpiTile} from '../viz/KpiTile.tsx';
import {CommitGraph} from './CommitGraph.tsx';
import {FactBadge} from './FactBadge.tsx';

const kindIcon:Record<CheckoutKind,LucideIcon>={'member-checkout':FolderGit2,'execution-worktree':Workflow,'linked-worktree':GitFork,'branch-only':GitBranch,'unknown':FolderGit2};
const ownerIcon={'work-bundle':Workflow,harness:Bot,user:UserRound,unknown:UserRound};
const knownText=<T,>(k:Known<T>,show:(v:T)=>string)=>k.state==='known'?show(k.value):'Unavailable';

function memberTreeFact(draft:RepositoryObservationDraft):Fact{
 return workingTreeFact({workingTree:draft.member.workingTree} as RepositoryItem);
}

function StatusPanel({draft}:{draft:RepositoryObservationDraft}){
 const main=draft.items.find(i=>i.kind==='member-checkout');
 return <HudPanel id="repository-status" title="Repository status" icon={FolderGit2} className="repository-status">
  <dl className="fact-grid">
   <div><dt>Remote</dt><dd><Clip text={draft.remote??'Unavailable'} className="mono"/></dd></div>
   <div><dt>Default branch</dt><dd><span className="mono">{draft.defaultBranch}</span></dd></div>
   <div><dt>Member branch</dt><dd><Clip text={knownText(draft.member.branch,v=>v??'Detached HEAD')} className="mono"/></dd></div>
   <div><dt>HEAD</dt><dd><Clip text={knownText(draft.member.head,v=>v)} className="mono"/></dd></div>
   <div><dt>Working tree</dt><dd><FactBadge fact={memberTreeFact(draft)} dot/></dd></div>
   <div><dt>Upstream</dt><dd>{main?<FactBadge fact={upstreamFact(main)}/>:<span className="muted">Unavailable</span>}</dd></div>
  </dl>
 </HudPanel>;
}

function MandatoryPanel({draft}:{draft:RepositoryObservationDraft}){
 const releases=draft.mandatory.filter(m=>m.role==='release');
 return <HudPanel id="mandatory-branches" title="Mandatory branches" icon={ShieldCheck} className="mandatory-panel" aside={draft.releaseConvention?<span className="chip mono" title="Release branches are local branches matching this user-declared pattern">{'release: '+draft.releaseConvention}</span>:undefined}>
  <ul className="mandatory-list">
   {draft.mandatory.map(m=><li key={m.name} className="mandatory-row">
    <span className="mandatory-name">{m.role==='default'?<GitBranch size={15} aria-hidden="true"/>:<Tag size={15} aria-hidden="true"/>}<Clip text={m.name} className="mono"/></span>
    <span className="chip">{m.roles?m.roles.map(role=>role==='default'?'Default':'Release').join(' · '):m.role==='default'?'Default':'Release'}</span>
    {m.exists.state!=='known'?<Badge tone="muted">Unavailable</Badge>:m.exists.value?<Badge tone="green" dot>Exists</Badge>:<Badge tone="red" dot>Missing</Badge>}
    <span className="mandatory-where">{draft.inventory?<span className="muted">Unavailable</span>:m.checkedOutAt?<Clip text={'Checked out · '+m.checkedOutAt}/>:<span className="muted">Not checked out</span>}</span>
    {!draft.inventory&&<FactBadge fact={upstreamFact(m)}/>}
   </li>)}
  </ul>
  {!draft.inventory&&!releases.length&&<p className="panel-foot">Release branches: none matching <span className="mono">{draft.releaseConvention}</span></p>}
 </HudPanel>;
}

function OwnerCell({item}:{item:RepositoryItem}){
 if(item.attribution.state!=='known')return <span className="muted">{item.attribution.reason}</span>;
 if(item.live){const latest=item.live.latestChain,task=latest.state==='known'&&latest.value?.task.state==='known'?latest.value.task.value.id:null;return <span className="owner-cell"><Clip text={task??(item.attribution.state==='known'&&!item.attribution.value.length?'No task chain':'Latest task unavailable')} className="mono"/>{(item.live.additionalTaskCount.state!=='known'||item.live.additionalTaskCount.value>0)&&<span className="chip">{countText(item.live.additionalTaskCount)} additional tasks</span>}</span>;}
 const chains=item.attribution.value;
 if(!chains.length)return <span className="muted">No task chain</span>;
 const latest=chains[0],task=latest.taskId??latest.planId??latest.specificationId??'Unidentified link';
 return <span className="owner-cell"><Clip text={task} className="mono"/>{chains.length>1&&<span className="chip">+{chains.length-1} {chains.length===2?'task':'tasks'}</span>}</span>;
}

function InventoryPanel({draft,controls}:{draft:RepositoryObservationDraft;controls?:RepositoryControls}){
 return <HudPanel id="inventory" title="Branches and worktrees" icon={Layers} className="inventory-panel" aside={<span className="muted">{draft.items.length} items · one row per branch or detached checkout</span>}>
  {!draft.items.length?<p className="empty">{draft.inventory&&draft.inventory.coverage.state!=='complete'?'Inventory incomplete':'No branches or checkouts observed.'}</p>:<div className="table-scroll inventory-scroll"><table className="data-table inventory-table">
   <colgroup><col className="c-item"/><col className="c-owner"/><col className="c-tree"/><col className="c-accept"/><col className="c-integration"/><col className="c-upstream"/><col className="c-commit"/></colgroup>
   <thead><tr><th scope="col">Branch / checkout</th><th scope="col">{draft.inventory?'Task association':'Owning task'}</th><th scope="col">Working tree</th><th scope="col">Acceptance</th><th scope="col">Integration</th><th scope="col">Upstream</th><th scope="col">{draft.inventory?'Tip':'Last commit'}</th></tr></thead>
   <tbody>{draft.items.map(item=>{const Icon=kindIcon[item.kind],selected=item.key===draft.selectedKey;return <tr key={item.key} className={selected?'is-selected':undefined} aria-current={selected||undefined}>
    <td><div className="item-cell">
     <span className="item-head"><Icon size={15} aria-hidden="true"/>{controls?<button className="mono item-branch" aria-pressed={selected} onClick={()=>controls.selectItem(item.key)}><Clip text={branchText(item)} focusable={false}/></button>:<Clip text={branchText(item)} className="mono item-branch"/>}</span>
     <span className="item-meta"><span className="chip">{kindLabel[item.kind]}</span>{item.path&&<Clip text={item.path} className="mono item-path"/>}</span>
     {item.drift.length>0&&<span className="drift-flag"><AlertTriangle size={13} aria-hidden="true"/><span><b>Drift</b> · {driftText(item)}</span></span>}
    </div></td>
    <td><div className="owner-wrap"><span className="owner-kind">{ownerLabel[item.owner]}</span><OwnerCell item={item}/></div></td>
    <td><FactBadge fact={workingTreeFact(item)} dot prefix="Working tree"/></td>
    <td><FactBadge fact={acceptanceFact(item)} prefix="Acceptance"/></td>
    <td><FactBadge fact={integrationFact(item,draft.defaultBranch)} prefix="Integration"/></td>
    <td><FactBadge fact={upstreamFact(item)} prefix="Upstream"/></td>
    <td>{draft.inventory?<span className="mono">{knownText(item.head,shortSha)}</span>:item.lastCommit.state==='known'?<div className="commit-cell"><Clip text={item.lastCommit.value.subject}/><span className="muted mono">{shortSha(item.lastCommit.value.id)} · {ageText(item.lastCommit.value.date,draft.observedAt)}</span></div>:<span className="muted">Unavailable</span>}</td>
   </tr>;})}</tbody>
  </table></div>}
  {controls&&<div className="panel-foot"><button onClick={controls.inventoryFirst}>First page</button><button disabled={!controls.inventoryNext} onClick={controls.inventoryNext}>Next page</button></div>}
  {!draft.inventory&&<details className="retired-records">
   <summary><Archive size={14} aria-hidden="true"/>Retired or missing records ({draft.retiredRecords.state==='known'?formatCount(draft.retiredRecords.value):'Unavailable'})</summary>
   <p>Runtime records whose checkout path no longer exists. They are listed separately from live checkouts and never counted as branches; the per-record list arrives with stage-2 observations.</p>
  </details>}
 </HudPanel>;
}

function Chain({chain,controls}:{chain:OwnerChain;controls?:RepositoryControls}){
 const links=chainLinks(chain);
 if(chain.references)return <div>{chain.association&&<p className="muted mono">{chain.association.executionId} · {chain.association.lifecycle.state==='known'?chain.association.lifecycle.value:'Lifecycle unavailable'} · {countText(chain.association.bindingCount)} bindings</p>}{chain.historical&&<span className="chip">Historical task association</span>}<ol className="owner-chain" aria-label="Ownership chain">{chain.references.map((r,i)=><li key={r.recordKey??r.path+String(i)}><span className="chain-kind">{r.type}</span>{controls&&r.recordKey?<a className="mono" href={encodeSelection({workspaceId:controls.workspaceId,recordKey:r.recordKey})}><Clip text={r.id} focusable={false}/></a>:<Clip text={r.id} className="mono"/>}</li>)}</ol>{chain.acceptedEntries?.map((a,i)=><p className="muted mono" key={a.reference.path+i}>{a.reference.id}{a.acceptedAt?' · Accepted '+a.acceptedAt:''}{a.recordedDate?' · Recorded '+a.recordedDate:''}{!a.acceptedAt&&!a.recordedDate?' · Date unavailable':''}</p>)}</div>;
 return <ol className="owner-chain" aria-label="Ownership chain">{links.map(l=><li key={l.kind}><span className="chain-kind">{l.kind}</span><Clip text={l.id} className="mono"/></li>)}</ol>;
}

function DetailPanel({draft,item,controls}:{draft:RepositoryObservationDraft;item:RepositoryItem;controls?:RepositoryControls}){
 const Icon=ownerIcon[item.owner],r=item.runtime,chains=item.attribution.state==='known'?item.attribution.value:null;
 const accepted=chains?.find(c=>c.acceptedAt);
 return <HudPanel id="item-detail" title="Selected item" icon={ListTree} className="detail-panel" aside={<FactBadge fact={acceptanceFact(item)}/>}>
  <div className="detail-body">
   <div className="detail-title"><Clip text={branchText(item)} className="mono"/><span className="chip">{kindLabel[item.kind]}</span><span className="owner-kind"><Icon size={13} aria-hidden="true"/>{ownerLabel[item.owner]}</span></div>
   <dl className="fact-grid">
    {!draft.inventory&&<div><dt>Path</dt><dd><Clip text={item.path??'Not checked out'} className="mono"/></dd></div>}
    <div><dt>HEAD</dt><dd><Clip text={knownText(item.head,v=>v)} className="mono"/></dd></div>
    <div><dt>Working tree</dt><dd><FactBadge fact={workingTreeFact(item)} dot/></dd></div>
    <div><dt>Integration</dt><dd><FactBadge fact={integrationFact(item,draft.defaultBranch)}/></dd></div>
    <div><dt>Upstream</dt><dd><FactBadge fact={upstreamFact(item)}/></dd></div>
    <div><dt>Accepted</dt><dd>{accepted?.acceptedAt?<time className="mono" dateTime={accepted.acceptedAt}>{shortDate(accepted.acceptedAt)}</time>:<span className="muted">Acceptance time unavailable</span>}</dd></div>
    {!draft.inventory&&<div><dt>Last commit</dt><dd>{item.lastCommit.state==='known'?<span className="mono">{shortSha(item.lastCommit.value.id)} · {ageText(item.lastCommit.value.date,draft.observedAt)}</span>:<span className="muted">Unavailable</span>}</dd></div>}
   </dl>
   {!draft.inventory&&<h3 className="detail-heading"><Workflow size={14} aria-hidden="true"/>Runtime record</h3>}
   {!draft.inventory&&(r?<dl className="fact-grid">
    <div><dt>Execution</dt><dd><Clip text={r.executionId??'Unavailable'} className="mono"/></dd></div>
    <div><dt>Base commit</dt><dd><Clip text={r.baseCommit?shortSha(r.baseCommit):'Unavailable'} className="mono"/></dd></div>
    <div><dt>Created</dt><dd><time className="mono" dateTime={r.createdAt}>{shortDate(r.createdAt)}</time></dd></div>
    <div><dt>Cleanup policy</dt><dd className="mono">{r.cleanupPolicy}</dd></div>
    <div><dt>Recorded lifecycle</dt><dd><span className="mono">{r.lifecycle}</span> <span className="muted">· as recorded</span></dd></div>
    <div><dt>Binding</dt><dd className="mono">{r.bindingState??'No binding'}</dd></div>
   </dl>:<p className="muted detail-note">No WorkBundle runtime record for this item.</p>)}
   {item.live&&<><h3 className="detail-heading">Checkouts</h3>{item.live.checkouts.items.map(c=><dl className="fact-grid" key={c.checkoutKey}><div><dt>Type</dt><dd>{c.type.state==='known'?kindLabel[c.type.value]:'Unknown'}</dd></div><div><dt>Path</dt><dd><Clip text={c.path} className="mono"/></dd></div><div><dt>HEAD</dt><dd className="mono">{c.tip.state==='known'?c.tip.value??'Unborn':'Unavailable'}</dd></div><div><dt>Working tree</dt><dd><FactBadge fact={workingTreeFact({workingTree:c.status.state==='known'?c.status:{state:'unknown',reason:'Unavailable'}} as RepositoryItem)}/></dd></div><div><dt>Native owner</dt><dd>{c.associations.items.filter(a=>a.relation==='current-checkout').map(a=>a.nativeOwner.state==='known'?ownerLabel[a.nativeOwner.value]:'Unknown').join(', ')||'Unknown'}</dd></div><div><dt>Accepted commit</dt><dd>{c.acceptanceFreshness.state==='known'?(c.acceptanceFreshness.value==='at-accepted-commit'?'At accepted commit':'HEAD moved since accepted commit'):'Unavailable'}</dd></div></dl>)}{!item.live.checkouts.items.length&&<p className="muted">{item.live.checkouts.coverage.state==='complete'?'Not checked out':'Checkouts unavailable'}</p>}</>}
   {item.drift.length>0&&<p className="drift-note"><AlertTriangle size={14} aria-hidden="true"/>{driftText(item)}</p>}
   <h3 className="detail-heading"><GitPullRequestArrow size={14} aria-hidden="true"/>{draft.inventory?'Task associations':'Ownership'}</h3>
   {chains===null?<p className="muted detail-note">{item.attribution.state==='unknown'?item.attribution.reason:''}</p>
    :!chains.length?<p className="muted detail-note">No task chain is recorded for this item.</p>
    :chains.map((c,i)=><Chain key={i} chain={c} controls={controls}/>)}
  </div>
 </HudPanel>;
}

const statusTone={A:'green',M:'amber',D:'red',R:'blue'} as const;
const statusWord={A:'Added',M:'Modified',D:'Deleted',R:'Renamed'};

function FilesPanel({draft,controls}:{draft:RepositoryObservationDraft;controls?:RepositoryControls}){
 const commit=draft.commits.find(c=>c.id===draft.selectedCommit);
 return <HudPanel id="commit-files" title="Commit files" icon={GitCommitHorizontal} className="files-panel" aside={commit&&<span className="mono muted">{shortSha(commit.id)}</span>}>
  <div className="files-body">
   <section aria-labelledby="changed-files-title">
    <h3 className="detail-heading" id="changed-files-title">Changed in this commit</h3>
    <ul className="changed-files">{draft.selectedCommitFiles.map(f=><li key={f.path}><span className={'status-letter tone-'+statusTone[f.status]} title={statusWord[f.status]}>{f.status}<span className="sr-only"> {statusWord[f.status]}</span></span>{controls?<button className="mono" aria-pressed={controls.selectedPath===f.path} onClick={()=>controls.selectPath(f.path)}><Clip text={f.path} focusable={false}/></button>:<Clip text={f.path} className="mono"/>}</li>)}</ul>
    {controls&&!draft.selectedCommitFiles.length&&readState(controls,'detail',draft.selectedCommit?'No changed files observed.':'Select a commit.')}
    {controls?.parents&&<p className="muted mono">{controls.parents.length?<>{'First parent comparison · '}{controls.parents.map(parent=><button key={parent} onClick={()=>controls.selectCommit(parent)}>{shortSha(parent)}</button>)}</>:'Root commit · empty tree comparison'}</p>}
    {controls?.changesNext&&<button onClick={controls.changesNext}>More changed files</button>}
   </section>
   <section aria-labelledby="tree-title">
    <h3 className="detail-heading" id="tree-title">Tree at this commit</h3>
    {controls&&draft.selectedCommit&&<button onClick={()=>controls.selectPath('')}>Root</button>}
    <ul className="file-tree">{draft.tree.map(e=>{const depth=e.path.split('/').length-1,name=e.path.split('/').pop()!,selected=e.path===draft.preview.path;return <li key={e.path} style={{'--depth':depth} as CSSProperties} className={selected?'is-selected':undefined} aria-current={selected||undefined}>
     {e.type==='tree'?<Folder size={14} aria-hidden="true"/>:<File size={14} aria-hidden="true"/>}{controls?<button className="mono" aria-pressed={controls.selectedPath===e.path+(e.type==='tree'?'/':'')} disabled={e.type==='unavailable'} onClick={()=>controls.selectPath(e.path+(e.type==='tree'?'/':''))}><Clip text={name} focusable={false}/></button>:<span className="mono">{name}</span>}
    </li>;})}</ul>
    {controls&&!draft.tree.length&&readState(controls,'tree',draft.selectedCommit?'No entries observed.':'Select a commit.')}
    {controls?.treeNext&&<button onClick={controls.treeNext}>More entries</button>}
   </section>
  </div>
 </HudPanel>;
}

function PreviewPanel({draft,controls}:{draft:RepositoryObservationDraft;controls?:RepositoryControls}){
 return <HudPanel id="file-preview" title="File preview" icon={FileCode2} className="preview-panel">
  <div className="file-preview-head"><Clip text={draft.preview.path||controls?.selectedPath||'Select a file'} className="mono"/><span className="mono muted">{shortSha(draft.selectedCommit)}</span></div>
  {draft.preview.path?<div className="file-preview-body" style={{height:'min(60dvh, 520px)',padding:0}}><Suspense fallback={<p role="status">Loading local code viewer…</p>}><CodeViewer text={draft.preview.text} path={draft.preview.path}/></Suspense></div>:readState(controls,'blob','Select a file.')}
  {controls&&draft.preview.path&&<div className="panel-foot"><span className="mono muted">{controls.blobOffset}–{controls.blobOffset+draft.preview.text.length} / {controls.blobTotal}</span><button disabled={!controls.blobBack} onClick={controls.blobBack}>Previous slice</button><button disabled={!controls.blobNext} onClick={controls.blobNext}>Next slice</button></div>}
 </HudPanel>;
}

/** Inherited stage-1 panels, driven by live projection or the DEV-only fixture preview. */
export function RepositoryView({draft,controls}:{draft:RepositoryObservationDraft;controls?:RepositoryControls}){
 const summary=inventorySummary(draft);
 if(!summary.available)return <div className="workspace-view repository-view">
  <div className="page-heading view-heading"><h1>{draft.repositoryId}</h1><p className="warning">Inventory unavailable · {draft.available.state==='unknown'?draft.available.reason:''}</p></div>
 </div>;
 const selected=draft.items.find(i=>i.key===draft.selectedKey)??(draft.inventory?undefined:draft.items[0]);
 const counts=draft.inventory?.counts;
 return <div className="workspace-view repository-view">
  <div className="page-heading view-heading repository-heading">
   <h1>{draft.repositoryId}</h1>
   <p><span className="mono">{draft.remote??'Remote unavailable'}</span> · observed <time className="mono" dateTime={draft.observedAt}>{shortDate(draft.observedAt)}</time></p>
  </div>
  <dl className="kpi-strip" aria-label="Branch and worktree summary">
   <KpiTile label="Checkouts" icon={FolderGit2} tone="cyan" value={counts?countText(counts.checkouts):formatCount(summary.checkouts)} detail={counts?countText(counts.ownedCheckouts)+' WorkBundle-owned checkouts':`${summary.owned} WorkBundle-owned`}/>
   <KpiTile label="Branches" icon={GitBranch} tone="blue" value={counts?countText(counts.branches):formatCount(summary.branches)} detail={`${counts?countText(counts.integrated):summary.integrated} integrated into ${draft.defaultBranch}`}/>
   <KpiTile label="With changes" icon={FileCode2} tone="amber" value={counts?countText(counts.changed):formatCount(summary.withChanges)} detail="Uncommitted work in a checkout"/>
   <KpiTile label={counts?'Items with accepted task results':'Accepted results'} icon={CheckCircle2} tone="blue" value={counts?countText(counts.accepted):formatCount(summary.accepted)} detail="Task acceptance recorded"/>
   <KpiTile label="Unattributed" icon={AlertTriangle} tone="muted" value={counts?countText(counts.unattributed):formatCount(summary.unattributed)} detail={counts?countText(counts.unknownAttribution)+' attribution unknown':`${summary.drift} with drift`}/>
   <KpiTile label="Retired or missing" icon={Archive} tone="purple" value={counts?countText(counts.retiredOrMissing):summary.retired===null?'Unavailable':formatCount(summary.retired)} detail={counts?'Retired or missing runtime records':'Runtime records without a checkout'}/>
  </dl>
  <div className="repository-top">
   <StatusPanel draft={draft}/>
   <MandatoryPanel draft={draft}/>
  </div>
  <InventoryPanel draft={draft} controls={controls}/>
  <div className="repository-detail">
   {!selected&&controls&&<HudPanel id="item-detail" title="Selected item" icon={ListTree} className="detail-panel"><p className="empty">Select an item.</p></HudPanel>}
   {selected&&<DetailPanel draft={draft} item={selected} controls={controls}/>}
   <HudPanel id="commit-browser" title="Commits" icon={GitCommitHorizontal} className="commit-panel" aside={<span className="muted">{selected?branchText(selected):''} vs {draft.defaultBranch} · {controls?draft.commits.length+' commits':'latest 50'}</span>}>
    {controls&&!draft.commits.length?readState(controls,'log',selected?'No commits observed.':'Select an item.'):<CommitGraph commits={draft.commits} selected={draft.selectedCommit} onSelect={controls?.selectCommit}/>}
    {controls&&selected&&<div className="panel-foot"><button onClick={controls.logFirst}>Latest</button><button disabled={!controls.logNext} onClick={controls.logNext}>Older commits</button></div>}
   </HudPanel>
  </div>
  <div className="repository-files">
   <FilesPanel draft={draft} controls={controls}/>
   <PreviewPanel draft={draft} controls={controls}/>
  </div>
 </div>;
}
