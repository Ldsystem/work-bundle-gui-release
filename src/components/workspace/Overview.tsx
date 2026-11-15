import {useRepositoryRead,type RepositorySummaryPage} from '../repository/RepositoryController.tsx';
import {RepositoryInventoryMetric} from '../repository/RepositoryInventoryMetric.tsx';
import {BookOpen, ChevronRight, FileText, GitBranch, GitCommitHorizontal, KeyRound, ShieldCheck} from 'lucide-react';
import type {Workspace} from '../../../shared/contracts.ts';
import {countBy, repositoryState, ruleDistribution} from '../../dashboard.ts';
import {orchestrationRoots} from '../../orchestration-roots.ts';
import type {Selection} from '../../state.ts';
import {formatCount, shortDate} from '../dashboard/display.ts';
import {Badge} from '../viz/Badge.tsx';
import {Copyable,CopyButton} from '../viz/Copy.tsx';
import {Clip} from '../viz/Clip.tsx';
import {HudPanel} from '../viz/HudPanel.tsx';
import {KpiTile} from '../viz/KpiTile.tsx';
import {Ring} from '../viz/Ring.tsx';
import {StackedBar} from '../viz/StackedBar.tsx';
import {Diagnostics} from './Diagnostics.tsx';
import {WorkspaceMetadata} from './WorkspaceMetadata.tsx';
import {RepositoryHealth, repositoryLabel, repositoryTone} from './repository.tsx';

function Repositories({workspace:w,navigate,refresh}:{workspace:Workspace;navigate:(p:Partial<Selection>)=>void;refresh:string}){
 const summaries=useRepositoryRead<RepositorySummaryPage>({workspaceId:w.id,operation:'summary'},refresh,'items');
 return <HudPanel id="repositories" title="Source repositories" icon={GitBranch} className="repo-panel" aside={<RepositoryHealth repositories={w.repositories}/>}>
  {!w.repositories.length?<p className="empty">No source members are declared.</p>:<ul className="bounded-list repo-list">{w.repositories.map(r=>{const state=repositoryState(r),commit=r.latestCommit;return <li className="repo-row" key={r.id}>
   <div className="repo-id"><button className="catalog-title repo-open" onClick={()=>navigate({operation:'repository',repositoryId:r.id,itemKey:'',commit:'',path:''})}><Clip text={r.id} focusable={false}/><ChevronRight size={14} aria-hidden="true"/><span className="sr-only"> · open branches and worktrees</span></button><CopyButton value={r.id} label="Copy repository ID"/><Badge tone={repositoryTone[state]} dot><span className="sr-only">{state==='unavailable'?'Repository: ':'Working tree: '}</span>{repositoryLabel[state]}</Badge></div>
   {!r.available?<p className="warning repo-reason">{r.reason??'Reason unavailable'}</p>:<>
    <dl className="repo-facts">
     <div><dt>Branch</dt><dd>{r.branch?<Copyable value={r.branch} className="mono"/>:<span className="muted">Unavailable</span>}</dd></div>
     <div><dt>HEAD</dt><dd>{r.head?<Copyable value={r.head} className="mono"/>:<span className="muted">Unavailable</span>}</dd></div>
    </dl>
    <p className="repo-commit"><GitCommitHorizontal size={14} aria-hidden="true"/><span className="sr-only">Latest commit: </span>{commit?<><Clip text={`${commit.subject} · ${commit.repositoryId}`}/><time className="mono" dateTime={commit.date}>{shortDate(commit.date)}</time></>:<span className="muted">Unavailable</span>}</p>
   </>}
   <RepositoryInventoryMetric counts={summaries.value?.items.find(v=>v.repositoryId===r.id)?.counts} loading={summaries.busy}/>
  </li>;})}</ul>}
 </HudPanel>;
}

function OrchestrationState({roots,onExplore}:{roots:ReturnType<typeof orchestrationRoots>|null;onExplore:()=>void}){
 const active=roots?.filter(a=>a.lifecycle==='active').length??0;
 return <HudPanel id="specification-state" title="Specifications and plans" icon={FileText} className="spec-state-panel">
  <div className="spec-state">
   {roots?<>
    <div className="spec-state-ring"><Ring size={88} value={active} total={roots.length} tone="cyan" label={`${active} of ${roots.length} specifications and plans in the active folder`}/><span><b className="mono">{formatCount(active)}</b><small>of {formatCount(roots.length)} in the active folder</small></span></div>
    <StackedBar legend label="Specifications and plans by lifecycle location" segments={countBy(roots,a=>a.lifecycle).map(l=>({key:l.value!,label:l.value+' folder',value:l.count,tone:l.value==='active'?'cyan':l.value==='archived'?'blue':l.value==='superseded'?'purple':'muted'}))}/>
   </>:<div className="panel-state"><Badge tone="red" dot>Unavailable</Badge><p>Specification and plan folder counts are unavailable.</p></div>}
  </div>
  <div className="panel-foot spec-state-foot"><button onClick={onExplore}>Explore specifications and plans <ChevronRight size={15} aria-hidden="true"/></button></div>
 </HudPanel>;
}

export function Overview({workspace:w,navigate,refresh=''}:{workspace:Workspace;navigate:(p:Partial<Selection>)=>void;refresh?:string}){
 const roots=w.specificationCounts===null||w.projection==='summary'||w.projection==='registry'?null:orchestrationRoots(w);
 const rules=ruleDistribution(w.rules),rulesMatch=w.counts.rules!==null&&w.counts.rules===rules.total&&rules.total>0;
 const credentials=w.credentials.state==='unavailable'?'Index unavailable':w.credentials.generatedAt?'Generated '+shortDate(w.credentials.generatedAt):'Generation time unavailable';
 return <div className="workspace-view">
  <div className="page-heading view-heading"><h1>{w.slug}</h1><p className="mono"><Copyable value={w.id}/></p></div>
  <dl className="kpi-strip kpi-4" aria-label="Workspace summary">
   <KpiTile label="Specifications and plans" icon={FileText} tone="blue" value={formatCount(roots?.length??null)}
    detail={roots?`${formatCount(roots.filter(a=>a.lifecycle==='active').length)} in the active folder`:'Folder counts unavailable'}/>
   <KpiTile label="Curated notes" icon={BookOpen} tone="purple" value={formatCount(w.counts.notes)}/>
   <KpiTile label="Visible rules" icon={ShieldCheck} tone="green" value={formatCount(w.counts.rules)}
    detail={rulesMatch?`${rules.enforcement.must} must · ${rules.enforcement.should} should · ${rules.enforcement.other} other`:undefined}
    visual={rulesMatch&&<StackedBar thin label="Rule enforcement" segments={[{key:'must',label:'Must',value:rules.enforcement.must,tone:'green'},{key:'should',label:'Should',value:rules.enforcement.should,tone:'cyan'},{key:'other',label:'Other or undeclared',value:rules.enforcement.other,tone:'muted'}]}/>}/>
   <KpiTile label="Credential index entries" icon={KeyRound} tone="amber" value={formatCount(w.counts.credentials)} detail={credentials}/>
  </dl>
  <div className="overview-grid">
   <Repositories workspace={w} navigate={navigate} refresh={refresh}/>
   <OrchestrationState roots={roots} onExplore={()=>navigate({operation:'specifications'})}/>
  </div>
  <WorkspaceMetadata workspace={w}/>
  <Diagnostics workspace={w}/>
 </div>;
}
