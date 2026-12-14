import type {Workspace} from '../../../shared/contracts.ts';
import {observed} from '../dashboard/display.ts';
import {StructuredValue} from '../StructuredYamlView.tsx';
import {HudPanel} from '../viz/HudPanel.tsx';
import {Clip} from '../viz/Clip.tsx';
import {Copyable} from '../viz/Copy.tsx';
export function WorkspaceMetadata({workspace}:{workspace:Workspace}){
 const metadata=workspace.metadata,identity=metadata.workspace as Record<string,unknown>|undefined;
 return <HudPanel id="workspace-metadata" title="Workspace metadata"><dl className="kv-list">
  <div><dt>Name</dt><dd><Clip text={workspace.slug}/></dd></div>
  <div><dt>ID</dt><dd><Copyable value={workspace.id} className="mono" label="Copy workspace ID"/></dd></div>
  <div><dt>Mode</dt><dd><Clip text={observed(identity?.mode)}/></dd></div>
  <div><dt>Industry</dt><dd><Clip text={observed(metadata.industry)}/></dd></div>
  <div><dt>Metadata version</dt><dd><Clip text={observed(metadata.metadata_version)} className="mono"/></dd></div>
  {metadata.status!==undefined&&<div><dt>Declared status</dt><dd>{observed(metadata.status)}</dd></div>}
 </dl><details className="kv-detail"><summary>Workspace configuration metadata</summary><div className="kv-detail-body"><StructuredValue value={metadata}/></div></details></HudPanel>;
}
