import type {Snapshot} from '../../../shared/contracts.ts';
import {defectIndexIncomplete,keyed,ruleIndexIncomplete} from '../../dashboard.ts';
import {formatTimestamp} from '../../format.ts';
import {initialSelection, type Selection} from '../../state.ts';
import type {ViewerTarget} from '../ReadOnlyViewer.tsx';
import {Chip} from '../viz/Badge.tsx';
import {ActivityPanel} from './ActivityPanel.tsx';
import {DefectPanel} from './DefectPanel.tsx';
import {InvocationPanel} from './InvocationPanel.tsx';
import {KpiStrip} from './KpiStrip.tsx';
import {RulePanel} from './RulePanel.tsx';
import {WorkspaceFleet} from './WorkspaceFleet.tsx';
import {localDay} from './display.ts';

export default function Dashboard({snapshot,navigate,onRead}:{snapshot:Snapshot;navigate:(p:Partial<Selection>)=>void;onRead:(target:ViewerTarget)=>void}){
 const endDay=localDay(snapshot.capturedAt);
 return <div className="dashboard">
  <div className="page-heading dash-heading"><h1>Dashboard</h1><p>Captured <time className="mono" dateTime={snapshot.capturedAt}>{formatTimestamp(snapshot.capturedAt)}</time></p></div>
  {snapshot.request&&<p className="muted">Summary observation. Details load when opened; activity ordering includes available derived index metadata.</p>}
  <KpiStrip snapshot={snapshot}/>
  <WorkspaceFleet workspaces={snapshot.workspaces} endDay={endDay} onOpen={id=>navigate({...initialSelection,view:'workspace',workspaceId:id})}/>
  <ActivityPanel workspaces={snapshot.workspaces} endDay={endDay}/>
  <InvocationPanel inv={snapshot.invocations} capturedAt={snapshot.capturedAt}/>
  <div className="dash-pair"><RulePanel rules={snapshot.rules} workspaces={snapshot.workspaces} incomplete={ruleIndexIncomplete(snapshot)} onRead={onRead}/><DefectPanel defects={snapshot.defects} incomplete={defectIndexIncomplete(snapshot)}/></div>
  <details className="disclosure">
   <summary>Supported contracts and observation diagnostics{snapshot.diagnostics.length>0&&<span className="warning"> · {snapshot.diagnostics.length} diagnostics</span>}</summary>
   <div className="disclosure-body">
    <p>Catalog: <span className="mono">{snapshot.contracts.catalog}</span></p>
    <p>Ordinary specification-v1; outline-v1 and outline-v2. Missing or unsupported inputs remain unavailable.</p>
    {snapshot.contracts.families.length>0&&<ul className="contract-families" aria-label="Workspace-anchored families">{snapshot.contracts.families.map(f=><li key={f.family}><Chip>{f.family}</Chip><span className="mono">{f.schema}</span></li>)}</ul>}
    {keyed(snapshot.diagnostics,d=>d.code+'\u0000'+d.message).map(({key,item:d})=><p className="warning" key={key}><strong className="mono">{d.code}</strong>: {d.message}</p>)}
   </div>
  </details>
 </div>;
}
