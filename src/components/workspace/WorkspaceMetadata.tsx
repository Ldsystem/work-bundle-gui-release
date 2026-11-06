import type {Workspace} from '../../../shared/contracts.ts';
import {HudPanel} from '../viz/HudPanel.tsx';
import {Clip} from '../viz/Clip.tsx';
import {Copyable} from '../viz/Copy.tsx';
const observed=(v:unknown)=>v===null||v===undefined?'Unavailable':typeof v==='object'?JSON.stringify(v):String(v);
export function WorkspaceMetadata({workspace}:{workspace:Workspace}){
 const metadata=workspace.metadata,identity=metadata.workspace as Record<string,unknown>|undefined;
 return <HudPanel id="workspace-metadata" title="Workspace metadata"><dl className="kv-list">
  <div><dt>Name</dt><dd><Clip text={workspace.slug}/></dd></div>
  <div><dt>ID</dt><dd><Copyable value={workspace.id} className="mono" label="Copy workspace ID"/></dd></div>
  <div><dt>Mode</dt><dd><Clip text={observed(identity?.mode)}/></dd></div>
  <div><dt>Industry</dt><dd><Clip text={observed(metadata.industry)}/></dd></div>
  <div><dt>Metadata version</dt><dd><Clip text={observed(metadata.metadata_version)} className="mono"/></dd></div>
  <div><dt>Declared status</dt><dd>{metadata.status===undefined?'Status is not declared.':observed(metadata.status)}</dd></div>
 </dl><details className="kv-detail"><summary>Safe project.yaml metadata</summary><pre>{JSON.stringify(metadata,null,2)}</pre></details></HudPanel>;
}
