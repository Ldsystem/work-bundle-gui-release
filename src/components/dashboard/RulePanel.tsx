import {useState} from 'react';
import {ShieldCheck, X} from 'lucide-react';
import type {Rule, Workspace} from '../../../shared/contracts.ts';
import {enforcementOf, isLegacyEnforcement, keyed, ruleDistribution, type Enforcement} from '../../dashboard.ts';
import type {ViewerTarget} from '../ReadOnlyViewer.tsx';
import {StructuredValue, formatFieldLabel} from '../StructuredYamlView.tsx';
import {Badge, Chip, LegendItem, type Tone} from '../viz/Badge.tsx';
import {Clip} from '../viz/Clip.tsx';
import {Copyable} from '../viz/Copy.tsx';
import {HudPanel} from '../viz/HudPanel.tsx';
import {StackedBar} from '../viz/StackedBar.tsx';
import {formatCount, observed} from './display.ts';

const enforcementTone:Record<Enforcement,Tone>={mandatory:'green',advisory:'cyan',other:'muted'};
const enforcementLabel:Record<Enforcement,string>={mandatory:'Mandatory',advisory:'Advisory',other:'Other or undeclared'};
const scopeLabel:Record<Rule['scope'],string>={toolkit:'Toolkit',global:'Global user',workspace:'Workspace'};
export interface RuleFilters {scope?:Rule['scope'];workspaceId?:string}
interface RulePanelProps {rules:Rule[];workspaces?:Pick<Workspace,'id'|'slug'|'metadata'>[];onRead:(target:ViewerTarget)=>void;title?:string;className?:string;incomplete?:boolean}

/** Local filters are shared by the Dashboard and workspace Rules catalog. */
export function RulePanel(props:RulePanelProps){
 const [filters,setFilters]=useState<RuleFilters>({});
 return <RuleCatalog {...props} filters={filters} onFiltersChange={setFilters}/>;
}

export function RuleCatalog({rules,workspaces=[],onRead,title='Indexed rules',className,incomplete=false,filters,onFiltersChange}:RulePanelProps&{filters:RuleFilters;onFiltersChange:(filters:RuleFilters)=>void}){
 const workspaceLabel=(id:string)=>{
  const workspace=workspaces.find(w=>w.id===id),metadata=workspace?.metadata.workspace;
  const name=metadata&&typeof metadata==='object'&&!Array.isArray(metadata)?(metadata as Record<string,unknown>).name:undefined;
  return typeof name==='string'&&name.trim()?name:workspace?.slug||id;
 };
 const filtered=rules.filter(rule=>(filters.scope===undefined||rule.scope===filters.scope)&&(filters.workspaceId===undefined||rule.workspaceId===filters.workspaceId));
 const active=filters.scope!==undefined||filters.workspaceId!==undefined;
 const d=ruleDistribution(filtered),scale=Math.max(1,...d.scopes.map(s=>s.counts.total));
 return <HudPanel id="rules" title={title} icon={ShieldCheck} className={'catalog-panel'+(className?' '+className:'')} aside={<div className="rule-filter-bar">
  {filters.scope!==undefined&&<button className="rule-filter-chip" aria-label={'Clear scope filter: '+scopeLabel[filters.scope]} onClick={()=>onFiltersChange({...filters,scope:undefined})}>{scopeLabel[filters.scope]}<X size={12} aria-hidden="true"/></button>}
  {filters.workspaceId!==undefined&&<button className="rule-filter-chip" aria-label={'Clear workspace filter: '+workspaceLabel(filters.workspaceId)} onClick={()=>onFiltersChange({...filters,workspaceId:undefined})}><Clip text={workspaceLabel(filters.workspaceId)} focusable={false}/><X size={12} aria-hidden="true"/></button>}
  <Badge tone={incomplete?'muted':'green'}>{incomplete&&!rules.length?'Unavailable':formatCount(d.total)+(incomplete?' returned':' rules')}</Badge>
 </div>}>
  {(!incomplete||rules.length>0)&&<div className="distribution">
   {d.scopes.map(({scope,counts})=><div className="dist-row" key={scope}>
    <span className="dist-label">{scopeLabel[scope]}</span>
    <StackedBar label={scopeLabel[scope]+' rules by enforcement'} scale={scale} segments={(['mandatory','advisory','other'] as const).map(e=>({key:e,label:enforcementLabel[e],value:counts[e],tone:enforcementTone[e]}))}/>
    <b className="mono">{counts.total}</b>
   </div>)}
   <p className="legend" aria-hidden="true"><LegendItem tone="green" label="Mandatory" value={d.enforcement.mandatory}/><LegendItem tone="cyan" label="Advisory" value={d.enforcement.advisory}/><LegendItem tone="muted" label="Other or undeclared" value={d.enforcement.other}/>{d.enforcement.legacy>0&&<LegendItem tone="amber" label="Legacy" value={d.enforcement.legacy}/>}</p>
  </div>}
  <div className="bounded-list rules-list catalog-list" data-testid="rules-list">{!filtered.length?<div className="empty"><p>{active?'No rules match these filters.':incomplete?'Rule records unavailable.':'No rules are indexed in the enabled scopes.'}</p>{active&&<button onClick={()=>onFiltersChange({})}>Clear filters</button>}</div>:keyed(filtered,r=>r.scope+'\u0000'+(r.workspaceId??'')+'\u0000'+r.id+'\u0000'+r.path).map(({key,item:rule})=>{const e=enforcementOf(rule),legacy=isLegacyEnforcement(rule);const rawRequires=rule.metadata.requires;const requires=Array.isArray(rawRequires)?rawRequires.filter((dep):dep is string=>typeof dep==='string'&&dep.trim().length>0):[];const metadataEntries=Object.entries(rule.metadata).filter(([k,v])=>k!=='requires'&&!k.startsWith('__')&&v!==undefined);return <div className="catalog-row" key={key}>
   <div className="catalog-main"><Copyable value={rule.id} className="catalog-title" textClassName="mono" label={'Copy rule ID: '+rule.id}/></div>
   <div className="catalog-facts">
    <button className="rule-filter-label" aria-label={'Filter scope: '+scopeLabel[rule.scope]} aria-pressed={filters.scope===rule.scope} onClick={()=>onFiltersChange({...filters,scope:rule.scope})}>{scopeLabel[rule.scope]}</button>
    {rule.workspaceId&&<button className="rule-filter-label rule-workspace-label" aria-label={'Filter workspace: '+workspaceLabel(rule.workspaceId)} aria-pressed={filters.workspaceId===rule.workspaceId} onClick={()=>onFiltersChange({...filters,workspaceId:rule.workspaceId})}><Clip text={workspaceLabel(rule.workspaceId)} focusable={false}/></button>}
    <Badge tone={enforcementTone[e]} dot><span className="sr-only">Enforcement: </span>{observed(rule.metadata.enforcement)}</Badge>
    {legacy&&<Badge tone="amber">Legacy</Badge>}
    <Chip mono><span className="sr-only">Load: </span>{observed(rule.metadata.load)}</Chip>
   </div>
   <div className="catalog-action">{rule.contentRef&&<button onClick={()=>onRead({ref:rule.contentRef!,label:rule.id,type:'rule',scope:rule.scope,workspaceId:rule.workspaceId})}>Read</button>}</div>
   <details className="catalog-detail">
    <summary>Applicability, dependencies and metadata</summary>
    <div className="rule-detail-body">
     <div className="rule-detail-group">
      <span className="structured-tile-label">Source path</span>
      <Copyable value={rule.path} className="file-path" label={'Copy rule path: '+rule.path}/>
     </div>
     <div className="rule-detail-group">
      <span className="structured-tile-label">Applies when</span>
      {Array.isArray(rule.appliesWhen)?(rule.appliesWhen.length>0?<ul className="structured-list">{rule.appliesWhen.map((trigger,idx)=><li key={idx}>{typeof trigger==='string'?trigger:<StructuredValue value={trigger} fieldKey="applies_when"/>}</li>)}</ul>:<span className="muted">No applicability triggers declared.</span>):rule.appliesWhen!==null&&rule.appliesWhen!==undefined&&rule.appliesWhen!==''?<StructuredValue value={rule.appliesWhen} fieldKey="applies_when"/>:<span className="muted">No applicability triggers declared.</span>}
     </div>
     {requires.length>0&&<div className="rule-detail-group">
      <span className="structured-tile-label">Dependencies</span>
      <div className="structured-chip-list">{requires.map(dep=><Chip key={dep} mono>{dep}</Chip>)}</div>
     </div>}
     {metadataEntries.length>0&&<div className="rule-detail-group">
      <span className="structured-tile-label">Metadata</span>
      <div className="structured-inline-tiles">{metadataEntries.map(([k,v])=><div key={k} className="structured-meta-tile" data-field-key={k}><span className="structured-tile-label">{formatFieldLabel(k)}</span><div className="structured-tile-value"><StructuredValue value={v} fieldKey={k}/></div></div>)}</div>
     </div>}
    </div>
   </details>
   {rule.diagnostics.map((m,i)=><p className="warning catalog-warning" key={i}>{m}</p>)}
  </div>;})}</div>
  {incomplete&&<p className="panel-foot">{rules.length?'Partial coverage: counts describe returned rules only; one or more indexes or workspaces are unavailable.':'Index unavailable. No rule count can be established.'}</p>}
  {d.enforcement.legacy>0&&<p className="panel-foot warning" role="note">{formatCount(d.enforcement.legacy)} {d.enforcement.legacy===1?'rule uses':'rules use'} legacy enforcement (<code className="mono">must</code>/<code className="mono">should</code>). Run <code className="mono">wb.py migrate-rules</code> to migrate.</p>}
 </HudPanel>;
}
