import type {Workspace} from '../../../shared/contracts.ts';
import {keyed} from '../../dashboard.ts';

export function Diagnostics({workspace}:{workspace:Workspace}){
 if(!workspace.diagnostics.length)return null;
 return <details className="disclosure">
  <summary><span className="warning">{workspace.diagnostics.length} observation diagnostics</span></summary>
  <div className="disclosure-body">{keyed(workspace.diagnostics,d=>d.code+'\u0000'+d.message+'\u0000'+(d.source??'')).map(({key,item:d})=><p key={key}><strong className="mono">{d.code}</strong>: {d.message}{d.source&&<span className="mono muted"> · {d.source}</span>}</p>)}</div>
 </details>;
}
