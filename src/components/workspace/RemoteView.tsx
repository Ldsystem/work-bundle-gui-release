import {useEffect,useMemo,useRef,useState} from 'react';
import {Activity,ArrowLeftRight,FileCode2,HardDrive,Link2,Server} from 'lucide-react';
import type {
 RemoteExecutionMarker,
 RemoteRepositoryStatus,
 Workspace,
 WorkspaceRemoteViewData,
} from '../../../shared/contracts.ts';
import {parseRawRemoteExecutionMarker} from '../../../shared/repository.ts';
import {api} from '../../api.ts';
import {formatBytes,keyed,remoteMarkerSummary} from '../../dashboard.ts';
import {formatTimestamp} from '../../format.ts';
import {useRemoteInvalidation} from '../../refresh.tsx';
import {formatCount,shortDate,statusTone} from '../dashboard/display.ts';
import {formatFieldLabel} from '../StructuredYamlView.tsx';
import {Badge,Chip} from '../viz/Badge.tsx';

const RESOURCE_KIND_LABELS:Record<string,string>={
 temp_file:'Temporary file',
 job_dir:'Job directory',
 mirror:'Mirror',
};
const formatResourceKind=(kind:string)=>RESOURCE_KIND_LABELS[kind]??formatFieldLabel(kind);
import {Clip} from '../viz/Clip.tsx';
import {Copyable} from '../viz/Copy.tsx';
import {HudPanel} from '../viz/HudPanel.tsx';
import {KpiTile} from '../viz/KpiTile.tsx';

interface DeclaredRepositoryMarker {
 repositoryId:string;
 marker?:RemoteExecutionMarker;
}

function collectDeclaredRepositories(workspace:Workspace):DeclaredRepositoryMarker[]{
 const map=new Map<string,RemoteExecutionMarker|undefined>();
 for(const repo of workspace.repositories){
  map.set(repo.id,repo.remoteExecution);
 }
 const rawRepos=Array.isArray(workspace.metadata.source_repositories)?workspace.metadata.source_repositories:[];
 for(const entry of rawRepos){
  if(!entry||typeof entry!=='object'||typeof (entry as {id?:unknown}).id!=='string')continue;
  const repoId=(entry as {id:string}).id;
  if(!map.has(repoId)||!map.get(repoId)){
   const parsed=parseRawRemoteExecutionMarker((entry as {remote_execution?:unknown}).remote_execution);
   if(!map.has(repoId)||parsed)map.set(repoId,parsed);
  }
 }
 return [...map.entries()]
  .sort(([a],[b])=>a.localeCompare(b))
  .map(([repositoryId,marker])=>({repositoryId,marker}));
}

export interface RemoteViewProps {
 workspace:Workspace;
 refresh:string;
 /** Optional preloaded status for SSR/tests; browser also fetches live updates via /api/remote/:workspaceId. */
 initialData?:WorkspaceRemoteViewData|null;
}

/** Dedicated 9th focused workspace view: strictly read-only, last-recorded local remote ledger state. */
export function RemoteView({workspace,refresh,initialData}:RemoteViewProps){
 const seed=initialData!==undefined?initialData:(workspace.remoteStatus??null);
 const [data,setData]=useState<WorkspaceRemoteViewData|null>(seed);
 const [loading,setLoading]=useState(false);
 const [error,setError]=useState('');
 const [remoteSeq,setRemoteSeq]=useState(0);
 const lastWorkspaceId=useRef(workspace.id);

 // Sync with snapshot-provided remoteStatus without resetting visible state on background reloads.
 useEffect(()=>{
  if(lastWorkspaceId.current!==workspace.id){
   lastWorkspaceId.current=workspace.id;
   setData(seed);
   setError('');
  }else if(seed){
   setData(seed);
  }
 },[workspace.id,seed]);

 useRemoteInvalidation(()=>{
  setRemoteSeq(n=>n+1);
 });

 useEffect(()=>{
  if(initialData!==undefined)return;
  const controller=new AbortController();
  setLoading(true);
  void api.remoteStatus(workspace.id,controller.signal).then(obs=>{
   if(controller.signal.aborted)return;
   setData(obs.data);
   setError(obs.state==='unavailable'?(obs.reason??'Remote status unavailable.'):'');
   setLoading(false);
  },()=>{
   if(controller.signal.aborted)return;
   setError('Remote status refresh failed. Showing last-loaded local ledger state.');
   setLoading(false);
  });
  return ()=>controller.abort();
 },[workspace.id,refresh,remoteSeq,initialData]);

 const declaredRepos=useMemo(()=>collectDeclaredRepositories(workspace),[workspace]);
 const activeData=data;
 const summary=activeData?.summary;
 const statusAvailable=activeData?.state==='available';
 const statePresent=statusAvailable&&activeData.statePresent;

 const repoRows=useMemo(()=>{
  const byId=new Map<string,{marker?:RemoteExecutionMarker;remote?:RemoteRepositoryStatus}>();
  for(const decl of declaredRepos)byId.set(decl.repositoryId,{marker:decl.marker});
  for(const r of activeData?.repositories??[]){
   const existing=byId.get(r.repositoryId);
   byId.set(r.repositoryId,{marker:existing?.marker,remote:r});
  }
  return [...byId.entries()]
   .sort(([a],[b])=>a.localeCompare(b))
   .map(([repositoryId,entry])=>({repositoryId,...entry}));
 },[declaredRepos,activeData?.repositories]);

 const jobs=activeData?.jobs??[];
 const tunnels=activeData?.tunnels??[];
 const tempFiles=activeData?.tempFiles??[];
 const connections=activeData?.connections??[];
 const pendingCleanups=activeData?.pendingCleanups??[];
 const executionMirrors=(activeData?.mirrors??[]).filter(m=>m.isExecutionMirror&&m.state==='active');

 return <div className="workspace-view remote-view" data-testid="remote-view">
  <div className="page-heading view-heading remote-heading">
   <div>
    <h1>Remote execution</h1>
    <p className="remote-subtitle">
     <Copyable value={workspace.id} className="mono"/>
     <span> · Workspace remote-execution ledger.</span>
    </p>
   </div>
   <div className="panel-aside-line">
    <Badge tone="muted">Last-recorded local state</Badge>
    <span className="remote-refresh-slot muted mono" role="status" aria-live="polite">{loading?'Refreshing…':''}</span>
   </div>
  </div>

  <div className="status-slot" aria-live="polite">
   {error&&<p className="warning" role="alert">{error}</p>}
  </div>

  <dl className="kpi-strip kpi-4" aria-label="Workspace remote resource summary">
   <KpiTile
    label="Mirror storage"
    icon={HardDrive}
    tone="cyan"
    value={summary?formatBytes(summary.totalMirrorBytes):'Unavailable'}
    detail={summary?`${formatCount(summary.totalMirrorFiles)} files · ${formatCount(summary.activeMirrorCount)} mirrors (${formatCount(summary.executionMirrorCount)} exec)`:undefined}
   />
   <KpiTile
    label="Detached jobs"
    icon={Activity}
    tone={summary&&summary.runningJobCount>0?'green':'blue'}
    value={summary?formatCount(summary.runningJobCount):'Unavailable'}
    detail={summary?`${formatCount(summary.totalJobCount)} tracked · ${formatBytes(summary.totalJobLogBytes)} observed logs`:undefined}
   />
   <KpiTile
    label="Active tunnels"
    icon={ArrowLeftRight}
    tone={summary&&summary.activeTunnelCount>0?'cyan':'muted'}
    value={summary?formatCount(summary.activeTunnelCount):'Unavailable'}
    detail={summary?`${formatCount(summary.activeConnectionCount)} ControlMaster connections`:undefined}
   />
   <KpiTile
    label="Temp & cleanup"
    icon={FileCode2}
    tone={summary&&summary.pendingCleanupCount>0?'amber':'muted'}
    value={summary?formatBytes(summary.totalTempBytes):'Unavailable'}
    detail={summary?`${formatCount(summary.activeTempFileCount)} staged · ${formatCount(summary.pendingCleanupCount)} pending cleanup`:undefined}
   />
  </dl>

  <HudPanel
   id="remote-repositories"
   title="Repository bindings & resource consumption"
   icon={Server}
   className="remote-repos-panel"
   aside={<span className="muted mono">{formatCount(repoRows.length)} {repoRows.length===1?'repository':'repositories'}</span>}
  >
   {!repoRows.length?(
    <p className="empty">No repositories declared or bound for remote execution in this workspace.</p>
   ):(
    <div className="bounded-list table-scroll">
     <table className="data-table remote-repos-table">
      <caption className="sr-only">Workspace repository remote bindings and resource consumption</caption>
      <colgroup>
       <col className="c-repo"/>
       <col className="c-bindings"/>
       <col className="c-mirror"/>
       <col className="c-usage"/>
       <col className="c-sync"/>
       <col className="c-active"/>
      </colgroup>
      <thead>
       <tr>
        <th scope="col">Repository</th>
        <th scope="col">Environment bindings</th>
        <th scope="col">Mirror</th>
        <th scope="col">Resource usage</th>
        <th scope="col">Last sync</th>
        <th scope="col">Active</th>
       </tr>
      </thead>
      <tbody>
       {repoRows.map(({repositoryId,marker,remote})=>{
        const markerInfo=marker?remoteMarkerSummary(marker):null;
        const boundByEnv=new Map((remote?.environments??[]).map(e=>[e.environment,e]));
        const envNames=[...new Set([
         ...(markerInfo?.environments.map(e=>e.name)??[]),
         ...(remote?.environments.map(e=>e.environment)??[]),
        ])];
        return <tr key={repositoryId}>
         <td>
          <div className="cell-stack">
           <strong className="mono"><Clip text={repositoryId}/></strong>
           {markerInfo?(
            <span className="remote-badge-row">
             <Badge tone={marker!.mode==='required'?'amber':'cyan'}>{markerInfo.modeLabel}</Badge>
             {markerInfo.environments.map(e=><Chip key={e.name} mono>{e.name} ({e.osFamily}{e.isDefault?' · default':''})</Chip>)}
            </span>
           ):(
            <span className="cell-sub muted">Unmarked</span>
           )}
          </div>
         </td>
         <td>
          {envNames.length?(
           <ul className="remote-env-list">
            {envNames.map(envName=>{
             const binding=boundByEnv.get(envName);
             return <li key={envName} className="mono">
              <span>{envName}</span>
              <span> → </span>
              {binding?.machineId?(
               <>
                <strong>{binding.machineId}</strong>
                {binding.preferredSync&&<span className="muted"> ({binding.preferredSync})</span>}
               </>
              ):(
               <span className="muted">Unbound</span>
              )}
             </li>;
            })}
           </ul>
          ):(
           <span className="muted">No local bindings</span>
          )}
         </td>
         <td>
          {remote?.mirrorSlug?(
           <div className="cell-stack">
            <Clip text={remote.mirrorSlug} className="mono"/>
            {remote.activeExecutionMirrors>0&&(
             <span className="cell-sub muted">{formatCount(remote.activeExecutionMirrors)} execution {remote.activeExecutionMirrors===1?'mirror':'mirrors'}</span>
            )}
           </div>
          ):(
           <span className="muted">None recorded</span>
          )}
         </td>
         <td>
          {remote?(
           <div className="cell-stack mono">
            <span>{formatCount(remote.fileCount)} files · {formatBytes(remote.totalBytes)}</span>
            <span className="cell-sub muted">temp {formatBytes(remote.tempBytes)} · logs {formatBytes(remote.logBytes)}</span>
           </div>
          ):(
           <span className="muted">No usage recorded</span>
          )}
         </td>
         <td>
          {remote?.lastSyncedAt||remote?.candidateDigest?(
           <div className="cell-stack mono">
            {remote.lastSyncedAt?<time dateTime={remote.lastSyncedAt} title={formatTimestamp(remote.lastSyncedAt)}>{shortDate(remote.lastSyncedAt)}</time>:<span className="muted">Never</span>}
            {remote.candidateDigest&&(
             <details className="remote-disclosure">
              <summary>Digest</summary>
              <code className="cell-sub muted mono">{remote.candidateDigest.slice(0,12)}</code>
             </details>
            )}
           </div>
          ):(
           <span className="muted">Not synced</span>
          )}
         </td>
         <td>
          {remote?(
           <span className="remote-activity-counts mono">
            <span>{formatCount(remote.runningJobs)} jobs</span>
            <span> · {formatCount(remote.activeTunnels)} tunnels</span>
            {remote.pendingCleanupCount>0&&<Badge tone="amber">{formatCount(remote.pendingCleanupCount)} cleanup</Badge>}
           </span>
          ):(
           <span className="muted">—</span>
          )}
         </td>
        </tr>;
       })}
      </tbody>
     </table>
    </div>
   )}
   {executionMirrors.length>0&&(
    <div className="remote-subpanel">
     <h3>Active execution worktree mirrors</h3>
     <ul className="remote-compact-list">
      {keyed(executionMirrors,m=>m.mirrorId).map(({key,item:m})=><li key={key} className="mono">
       <Chip mono>{m.repositoryId??'unknown'}</Chip>
       <span>{m.executionId??m.mirrorId}</span>
       <Clip text={m.mirrorSlug} className="muted"/>
       <span>{formatCount(m.fileCount)} files · {formatBytes(m.totalBytes)}</span>
       <Badge tone={statusTone(m.state)}>{m.state}</Badge>
      </li>)}
     </ul>
    </div>
   )}
  </HudPanel>

  <HudPanel
   id="remote-jobs"
   title="Detached jobs"
   icon={Activity}
   className="remote-jobs-panel"
   aside={<span className="muted mono">{formatCount(jobs.filter(j=>j.state==='running').length)} running · {formatCount(jobs.length)} total</span>}
  >
   {!statePresent&&!jobs.length?(
    <p className="empty">No remote state directory recorded locally yet.</p>
   ):!jobs.length?(
    <p className="empty">No running or recent detached jobs recorded for this workspace.</p>
   ):(
    <div className="bounded-list table-scroll">
     <table className="data-table remote-jobs-table">
      <caption className="sr-only">Running and recent detached remote jobs (redacted metadata only)</caption>
      <colgroup>
       <col className="c-job"/>
       <col className="c-scope"/>
       <col className="c-machine"/>
       <col className="c-state"/>
       <col className="c-pid"/>
       <col className="c-logs"/>
       <col className="c-times"/>
      </colgroup>
      <thead>
       <tr>
        <th scope="col">Job ID</th>
        <th scope="col">Repository / execution</th>
        <th scope="col">Machine</th>
        <th scope="col">State</th>
        <th scope="col">PID / exit</th>
        <th scope="col">Observed logs</th>
        <th scope="col">Timestamps</th>
       </tr>
      </thead>
      <tbody>
       {keyed(jobs,j=>j.jobId).map(({key,item:j})=><tr key={key}>
        <td className="mono"><Clip text={j.jobId}/></td>
        <td>
         <div className="cell-stack mono">
          <span>{j.repositoryId??'—'}{j.environment?'.'+j.environment:''}</span>
          {j.executionId&&<span className="cell-sub muted">{j.executionId}</span>}
         </div>
        </td>
        <td className="mono">{j.machineId} <span className="muted">({j.osFamily})</span></td>
        <td><Badge tone={statusTone(j.state)} dot>{j.state}</Badge></td>
        <td className="mono">
         <span>PID {j.pid}</span>
         {j.exitCode!==null&&<span className="muted"> · exit {j.exitCode}</span>}
        </td>
        <td className="mono">{formatBytes(j.logBytes)}</td>
        <td>
         <div className="cell-stack mono">
          <span>Started <time dateTime={j.createdAt} title={formatTimestamp(j.createdAt)}>{shortDate(j.createdAt)}</time></span>
          {j.stoppedAt?(
           <span className="cell-sub muted">Stopped <time dateTime={j.stoppedAt} title={formatTimestamp(j.stoppedAt)}>{shortDate(j.stoppedAt)}</time></span>
          ):j.checkedAt?(
           <span className="cell-sub muted">Checked <time dateTime={j.checkedAt} title={formatTimestamp(j.checkedAt)}>{shortDate(j.checkedAt)}</time></span>
          ):null}
         </div>
        </td>
       </tr>)}
      </tbody>
     </table>
    </div>
   )}
   <p className="panel-foot">Command arguments and log contents are omitted.</p>
  </HudPanel>

  <HudPanel
   id="remote-tunnels"
   title="SSH tunnels"
   icon={ArrowLeftRight}
   className="remote-tunnels-panel"
   aside={<span className="muted mono">{formatCount(tunnels.filter(t=>t.state==='active').length)} active · {formatCount(tunnels.length)} total</span>}
  >
   {!tunnels.length?(
    <p className="empty">No SSH port-forwarding tunnels recorded for this workspace.</p>
   ):(
    <div className="bounded-list table-scroll">
     <table className="data-table remote-tunnels-table">
      <caption className="sr-only">Tracked SSH tunnels from last-recorded local state</caption>
      <colgroup>
       <col className="c-tunnel"/>
       <col className="c-scope"/>
       <col className="c-machine"/>
       <col className="c-route"/>
       <col className="c-pid"/>
       <col className="c-state"/>
       <col className="c-opened"/>
      </colgroup>
      <thead>
       <tr>
        <th scope="col">Tunnel ID</th>
        <th scope="col">Repository</th>
        <th scope="col">Machine</th>
        <th scope="col">Forwarding</th>
        <th scope="col">Local PID</th>
        <th scope="col">State</th>
        <th scope="col">Opened</th>
       </tr>
      </thead>
      <tbody>
       {keyed(tunnels,t=>t.tunnelId).map(({key,item:t})=><tr key={key}>
        <td className="mono"><Clip text={t.tunnelId}/></td>
        <td className="mono">{t.repositoryId??'—'}</td>
        <td className="mono">{t.machineId}</td>
        <td className="mono"><Clip text={`${t.bindAddress}:${t.localPort} -> ${t.remoteHost}:${t.remotePort}`}/></td>
        <td className="mono">{t.localPid}</td>
        <td><Badge tone={statusTone(t.state)} dot>{t.state}</Badge></td>
        <td>
         <time className="mono" dateTime={t.openedAt} title={formatTimestamp(t.openedAt)}>{shortDate(t.openedAt)}</time>
        </td>
       </tr>)}
      </tbody>
     </table>
    </div>
   )}
  </HudPanel>

  <div className="remote-tables-pair">
   <HudPanel
    id="remote-temp-files"
    title="Tracked temporary files"
    icon={FileCode2}
    className="remote-temp-panel"
    aside={<span className="muted mono">{formatCount(tempFiles.length)} files{pendingCleanups.length>0?` · ${formatCount(pendingCleanups.length)} pending`:''}</span>}
   >
    {!tempFiles.length&&!pendingCleanups.length?(
     <p className="empty">No tracked temporary files or pending cleanups.</p>
    ):(
     <>
      {tempFiles.length>0&&(
       <div className="bounded-list table-scroll">
        <table className="data-table remote-temp-table">
         <caption className="sr-only">Tracked remote temporary files (state-relative paths only)</caption>
         <colgroup>
          <col className="c-file"/>
          <col className="c-kind"/>
          <col className="c-machine"/>
          <col className="c-size"/>
          <col className="c-state"/>
         </colgroup>
         <thead>
          <tr>
           <th scope="col">File</th>
           <th scope="col">Kind</th>
           <th scope="col">Machine</th>
           <th scope="col">Size</th>
           <th scope="col">State</th>
          </tr>
         </thead>
         <tbody>
          {keyed(tempFiles,t=>t.tempId).map(({key,item:t})=><tr key={key}>
           <td>
            <div className="cell-stack">
             <Clip text={t.basename} className="mono"/>
             {t.stateRelPath&&(
              <details className="remote-disclosure">
               <summary>Relative path</summary>
               <code className="cell-sub muted mono">{t.stateRelPath}</code>
              </details>
             )}
            </div>
           </td>
           <td><Chip mono>{t.kind}</Chip></td>
           <td className="mono">{t.machineId}</td>
           <td className="mono">{formatBytes(t.sizeBytes)}</td>
           <td><Badge tone={statusTone(t.state)}>{t.state}</Badge></td>
          </tr>)}
         </tbody>
        </table>
       </div>
      )}
      {pendingCleanups.length>0&&(
       <div className="remote-subpanel">
        <h3>Pending cleanup tombstones</h3>
        <ul className="remote-compact-list">
         {keyed(pendingCleanups,p=>p.tombstoneId).map(({key,item:p})=><li key={key}>
          <Chip>{formatResourceKind(p.resourceKind)}</Chip>
          <span className="mono">{p.resourceId}</span>
          <span className="muted mono">{p.machineId} · {p.attempts} {p.attempts===1?'attempt':'attempts'}</span>
          <Badge tone={p.state==='pending'?'amber':'green'}>{p.state}</Badge>
          {p.stateRelPath&&(
           <details className="remote-disclosure is-inline">
            <summary>Relative path</summary>
            <code className="muted mono">{p.stateRelPath}</code>
           </details>
          )}
         </li>)}
        </ul>
       </div>
      )}
     </>
    )}
   </HudPanel>

   <HudPanel
    id="remote-connections"
    title="ControlMaster connections"
    icon={Link2}
    className="remote-conn-panel"
    aside={<span className="muted mono">{formatCount(connections.length)} tracked</span>}
   >
    {!connections.length?(
     <p className="empty">No ControlMaster connections recorded for this workspace.</p>
    ):(
     <div className="bounded-list table-scroll">
      <table className="data-table remote-conn-table">
       <caption className="sr-only">Tracked ControlMaster connections</caption>
       <colgroup>
        <col className="c-machine"/>
        <col className="c-state"/>
        <col className="c-used"/>
       </colgroup>
       <thead>
        <tr>
         <th scope="col">Machine / alias</th>
         <th scope="col">State</th>
         <th scope="col">Last used</th>
        </tr>
       </thead>
       <tbody>
        {keyed(connections,c=>c.connId).map(({key,item:c})=><tr key={key}>
         <td>
          <div className="cell-stack mono">
           <span>{c.machineId}</span>
           <span className="cell-sub muted">{c.sshAlias}</span>
           <details className="remote-disclosure">
            <summary>Connection ID</summary>
            <code className="cell-sub muted mono">{c.connId}</code>
           </details>
          </div>
         </td>
         <td><Badge tone={statusTone(c.state)} dot>{c.state}</Badge></td>
         <td><time className="mono" dateTime={c.lastUsedAt} title={formatTimestamp(c.lastUsedAt)}>{shortDate(c.lastUsedAt)}</time></td>
        </tr>)}
       </tbody>
      </table>
     </div>
    )}
    <p className="panel-foot">Socket paths are omitted.</p>
   </HudPanel>
  </div>
 </div>;
}
