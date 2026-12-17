import type {Workspace} from '../../../shared/contracts.ts';
import type {ViewerTarget} from '../ReadOnlyViewer.tsx';
import {SkillPanel} from '../dashboard/SkillPanel.tsx';
import {Diagnostics} from './Diagnostics.tsx';

export function SkillsView({workspace,onRead}:{workspace:Workspace;onRead:(target:ViewerTarget)=>void}){
 return <div className="workspace-view">
  <div className="page-heading view-heading"><h1>Skills</h1></div>
  <SkillPanel key={workspace.id} collection={workspace.skills} workspaces={[workspace]} incomplete={workspace.counts.skills===null} onRead={onRead} title="Visible skills" className="catalog-page"/>
  <Diagnostics workspace={workspace}/>
 </div>;
}
