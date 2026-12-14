import {Activity, BookOpen, Bug, FileText, FolderKanban, ShieldCheck} from 'lucide-react';
import type {Snapshot} from '../../../shared/contracts.ts';
import {defectDistribution, defectIndexIncomplete, fleetSummary, invocationSummary, ruleDistribution, ruleIndexIncomplete} from '../../dashboard.ts';
import {Badge} from '../viz/Badge.tsx';
import {KpiTile} from '../viz/KpiTile.tsx';
import {Ring} from '../viz/Ring.tsx';
import {StackedBar} from '../viz/StackedBar.tsx';
import {formatCount, formatMs} from './display.ts';

export function KpiStrip({snapshot}:{snapshot:Snapshot}){
 const fleet=fleetSummary(snapshot.workspaces),rules=ruleDistribution(snapshot.rules),defects=defectDistribution(snapshot.defects),inv=invocationSummary(snapshot.invocations);
 const specs=fleet.specifications;
 const known=fleet.workspaces.total-fleet.notes.missing;
 const rulesPartial=ruleIndexIncomplete(snapshot),defectsPartial=defectIndexIncomplete(snapshot);
 return <dl className="kpi-strip" aria-label="Summary">
  <KpiTile label="Workspaces" icon={FolderKanban} tone="cyan"
   value={<>{fleet.workspaces.available}<span className="kpi-of">/{fleet.workspaces.total}</span></>}
   detail="available"
   visual={<Ring value={fleet.workspaces.available} total={fleet.workspaces.total} label={`${fleet.workspaces.available} of ${fleet.workspaces.total} workspaces available`}/>}/>
  <KpiTile label="Active specifications" icon={FileText} tone="blue"
   value={formatCount(specs?.active)}
   detail={specs?`${formatCount(specs.total)} total${specs.missing?` · ${specs.missing} workspace${specs.missing>1?'s':''} unavailable`:''}`:'No workspace counts available'}
   visual={specs&&<StackedBar thin label="Specification lifecycle" segments={[{key:'active',label:'Active',value:specs.active,tone:'cyan'},{key:'archived',label:'Archived',value:specs.archived,tone:'blue'},{key:'superseded',label:'Superseded',value:specs.superseded,tone:'purple'}]}/>}/>
  <KpiTile label="Curated notes" icon={BookOpen} tone="purple"
   value={formatCount(fleet.notes.value)}
   detail={fleet.notes.value===null?'No note index available':fleet.notes.missing?`${fleet.notes.missing} workspace${fleet.notes.missing>1?'s':''} unavailable`:`across ${known} workspace${known===1?'':'s'}`}/>
  <KpiTile label="Indexed rules" icon={ShieldCheck} tone="green"
   value={rulesPartial&&!rules.total?null:formatCount(rules.total)}
   detail={rulesPartial?(rules.total?'Partial coverage · returned rules':'Index unavailable'):`${rules.enforcement.mandatory} mandatory · ${rules.enforcement.advisory} advisory · ${rules.enforcement.other} other${rules.enforcement.legacy?` · ${rules.enforcement.legacy} legacy`:''}`}
   visual={(!rulesPartial||rules.total>0)&&<StackedBar thin label={rulesPartial?'Returned rule enforcement':'Rule enforcement'} segments={[{key:'mandatory',label:'Mandatory',value:rules.enforcement.mandatory,tone:'green'},{key:'advisory',label:'Advisory',value:rules.enforcement.advisory,tone:'cyan'},{key:'other',label:'Other or undeclared',value:rules.enforcement.other,tone:'muted'}]}/>}/>
  <KpiTile label="Indexed defects" icon={Bug} tone="amber"
   value={defectsPartial&&!defects.total?null:formatCount(defects.total)}
   detail={defectsPartial?(defects.total?'Partial coverage · returned defects':'Index unavailable'):`${defects.lifecycle.active} active · ${defects.lifecycle.archived} archived${defects.lifecycle.other?` · ${defects.lifecycle.other} other`:''}`}
   visual={(!defectsPartial||defects.total>0)&&<StackedBar thin label={defectsPartial?'Returned defect index sections':'Defect index sections'} segments={[{key:'active',label:'Active',value:defects.lifecycle.active,tone:'amber'},{key:'archived',label:'Archived',value:defects.lifecycle.archived,tone:'muted'},{key:'other',label:'Other',value:defects.lifecycle.other,tone:'purple'}]}/>}/>
  <KpiTile label="Invocations" icon={Activity} tone="cyan"
   value={inv?formatCount(inv.samples):null}
   detail={inv?<>samples · median {formatMs(inv.medianMs)}<span className="kpi-fact"><Badge tone={inv.failures.listed?'red':'muted'} dot>Failures listed: <b className="mono">{inv.failures.capped?inv.failures.listed+'+':inv.failures.listed}</b></Badge></span></>:snapshot.invocations.reason??'Invocation store unavailable'}/>
 </dl>;
}
