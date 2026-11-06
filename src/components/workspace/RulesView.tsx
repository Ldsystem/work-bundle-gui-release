import type {Workspace} from '../../../shared/contracts.ts';
import type {ViewerTarget} from '../ReadOnlyViewer.tsx';
import {RulePanel} from '../dashboard/RulePanel.tsx';
import {Diagnostics} from './Diagnostics.tsx';

export function RulesView({workspace,onRead}:{workspace:Workspace;onRead:(target:ViewerTarget)=>void}){
 return <div className="workspace-view">
  <div className="page-heading view-heading"><h1>Rules</h1></div>
  <RulePanel key={workspace.id} rules={workspace.rules} workspaces={[workspace]} incomplete={workspace.counts.rules===null} onRead={onRead} title="Visible rules" className="catalog-page"/>
  <Diagnostics workspace={workspace}/>
 </div>;
}
