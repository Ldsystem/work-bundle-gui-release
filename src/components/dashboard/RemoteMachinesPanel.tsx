import {Server} from 'lucide-react';
import type {RemoteStatusSummary} from '../../../shared/contracts.ts';
import {keyed, remoteCapabilitiesList} from '../../dashboard.ts';
import {formatTimestamp} from '../../format.ts';
import {Badge, Chip} from '../viz/Badge.tsx';
import {Clip} from '../viz/Clip.tsx';
import {HudPanel} from '../viz/HudPanel.tsx';
import {formatCount, shortDate} from './display.ts';

export function RemoteMachinesPanel({remoteStatus}:{remoteStatus:RemoteStatusSummary|undefined}){
 const available=remoteStatus?.state==='available';
 const present=available&&remoteStatus.statePresent;
 const machines=present?remoteStatus.machines:[];
 const summary=remoteStatus?.summary;

 return <HudPanel
  id="remote-machines"
  title="Remote machines"
  icon={Server}
  className="remote-machines-panel"
  aside={<div className="panel-aside-line">
   <Badge tone="muted">Last-recorded local state</Badge>
   {present&&<Chip mono>{formatCount(summary?.machineCount??machines.length)} {machines.length===1?'machine':'machines'}</Chip>}
  </div>}
 >
  {!available?(
   <div className="panel-state">
    <Badge tone="muted" dot>Unavailable</Badge>
    <p>{remoteStatus?.reason??'Remote status unavailable.'}</p>
   </div>
  ):!present||machines.length===0?(
   <p className="empty">No registered remote machines recorded locally.</p>
  ):(
   <>
    <dl className="remote-rollup" aria-label="Cross-workspace remote activity">
     <div><dt>Running jobs</dt><dd className="mono">{formatCount(summary!.runningJobCount)}<small> / {formatCount(summary!.totalJobCount)} tracked</small></dd></div>
     <div><dt>Active tunnels</dt><dd className="mono">{formatCount(summary!.activeTunnelCount)}</dd></div>
     <div><dt>ControlMaster</dt><dd className="mono">{formatCount(summary!.activeConnectionCount)}</dd></div>
     <div><dt>Pending cleanups</dt><dd className={'mono'+(summary!.pendingCleanupCount>0?' tone-amber':'')}>{formatCount(summary!.pendingCleanupCount)}</dd></div>
    </dl>
    <div className="bounded-list table-scroll">
     <table className="data-table remote-machines-table">
      <caption className="sr-only">Registered remote SSH machines from last-recorded local state</caption>
      <colgroup>
       <col className="c-machine"/>
       <col className="c-platform"/>
       <col className="c-caps"/>
       <col className="c-activity"/>
       <col className="c-probed"/>
      </colgroup>
      <thead>
       <tr>
        <th scope="col">Machine</th>
        <th scope="col">Platform</th>
        <th scope="col">Capabilities</th>
        <th scope="col">Active resources</th>
        <th scope="col">Last probed</th>
       </tr>
      </thead>
      <tbody>
       {keyed(machines,m=>m.machineId).map(({key,item:m})=>{
        const caps=remoteCapabilitiesList(m.capabilities);
        return <tr key={key}>
         <td>
          <div className="cell-stack">
           <span className="remote-id-line">
            <strong className="mono"><Clip text={m.machineId}/></strong>
            <Chip mono>{m.sshAlias}</Chip>
           </span>
           {m.description&&<Clip text={m.description} className="cell-sub muted"/>}
          </div>
         </td>
         <td>
          <div className="cell-stack">
           <span className="mono">{m.osFamily}/{m.arch}</span>
           <span className="cell-sub muted mono">{m.defaultShell}</span>
          </div>
         </td>
         <td>
          {!m.probed?(
           <span className="muted">Not probed</span>
          ):caps.length>0?(
           <span className="remote-chip-list">{caps.map(cap=><Chip key={cap} mono>{cap}</Chip>)}</span>
          ):(
           <span className="muted">None recorded</span>
          )}
         </td>
         <td>
          <span className="remote-activity-counts mono">
           <span>{formatCount(m.activeJobCount)} jobs</span>
           <span> · {formatCount(m.activeTunnelCount)} tunnels</span>
           <span> · {formatCount(m.activeConnectionCount)} conn</span>
           {m.pendingCleanupCount>0&&<Badge tone="amber">{formatCount(m.pendingCleanupCount)} cleanup</Badge>}
          </span>
         </td>
         <td>
          {m.probedAt?(
           <time className="mono" dateTime={m.probedAt} title={formatTimestamp(m.probedAt)}>{shortDate(m.probedAt)}</time>
          ):(
           <span className="muted">Never</span>
          )}
         </td>
        </tr>;
       })}
      </tbody>
     </table>
    </div>
   </>
  )}
  <p className="panel-foot">Read-only view of last-recorded local remote ledger state. No SSH connections or probes are executed by the GUI.</p>
 </HudPanel>;
}
