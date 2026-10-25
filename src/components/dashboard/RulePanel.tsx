import {ShieldCheck} from 'lucide-react';
import type {Rule} from '../../../shared/contracts.ts';
import {enforcementOf, keyed, ruleDistribution, type Enforcement} from '../../dashboard.ts';
import type {ViewerTarget} from '../ReadOnlyViewer.tsx';
import {Badge, Chip, LegendItem, type Tone} from '../viz/Badge.tsx';
import {Clip} from '../viz/Clip.tsx';
import {HudPanel} from '../viz/HudPanel.tsx';
import {StackedBar} from '../viz/StackedBar.tsx';
import {formatCount, observed} from './display.ts';

const enforcementTone:Record<Enforcement,Tone>={must:'green',should:'cyan',other:'muted'};
const scopeLabel:Record<Rule['scope'],string>={toolkit:'Toolkit',global:'Global user',workspace:'Workspace'};

/** Rule distribution and catalog; the Dashboard and the workspace Rules page share this single list implementation. */
export function RulePanel({rules,onRead,title='Indexed rules',className,incomplete=false}:{rules:Rule[];onRead:(target:ViewerTarget)=>void;title?:string;className?:string;incomplete?:boolean}){
 const d=ruleDistribution(rules),scale=Math.max(1,...d.scopes.map(s=>s.counts.total));
 return <HudPanel id="rules" title={title} icon={ShieldCheck} className={'catalog-panel'+(className?' '+className:'')} aside={<Badge tone={incomplete?'muted':'green'}>{incomplete&&!d.total?'Unavailable':formatCount(d.total)+(incomplete?' returned':' rules')}</Badge>}>
  {incomplete&&<p className="panel-foot">{rules.length?'Partial coverage: counts describe returned rules only; one or more indexes or workspaces are unavailable.':'Index unavailable. No rule count can be established.'}</p>}
  {(!incomplete||rules.length>0)&&<div className="distribution">
   {d.scopes.map(({scope,counts})=><div className="dist-row" key={scope}>
    <span className="dist-label">{scopeLabel[scope]}</span>
    <StackedBar label={scopeLabel[scope]+' rules by enforcement'} scale={scale} segments={(['must','should','other'] as const).map(e=>({key:e,label:e==='other'?'Other or undeclared':e,value:counts[e],tone:enforcementTone[e]}))}/>
    <b className="mono">{counts.total}</b>
   </div>)}
   <p className="legend" aria-hidden="true"><LegendItem tone="green" label="Must" value={d.enforcement.must}/><LegendItem tone="cyan" label="Should" value={d.enforcement.should}/><LegendItem tone="muted" label="Other or undeclared" value={d.enforcement.other}/></p>
  </div>}
  <div className="bounded-list rules-list catalog-list" data-testid="rules-list">{!rules.length?<p className="empty">{incomplete?'Rule records unavailable.':'No rules are indexed in the enabled scopes.'}</p>:keyed(rules,r=>r.scope+'\u0000'+(r.workspaceId??'')+'\u0000'+r.id+'\u0000'+r.path).map(({key,item:rule})=>{const e=enforcementOf(rule);return <div className="catalog-row" key={key}>
   <div className="catalog-main"><Clip text={rule.id} className="catalog-title"/><Clip text={rule.path} className="file-path"/></div>
   <div className="catalog-facts">
    <Chip><span className="sr-only">Scope: </span>{rule.scope}{rule.workspaceId&&<> · <span className="mono">{rule.workspaceId}</span></>}</Chip>
    <Badge tone={enforcementTone[e]} dot><span className="sr-only">Enforcement: </span>{observed(rule.metadata.enforcement)}</Badge>
    <Chip mono><span className="sr-only">Load: </span>{observed(rule.metadata.load)}</Chip>
   </div>
   <div className="catalog-action">{rule.contentRef&&<button onClick={()=>onRead({ref:rule.contentRef!,label:rule.id,type:'rule',scope:rule.scope,workspaceId:rule.workspaceId})}>Read</button>}</div>
   <details className="catalog-detail"><summary>Applicability, dependencies and metadata</summary><pre>{JSON.stringify({applies_when:rule.appliesWhen,metadata:rule.metadata},null,2)}</pre></details>
   {rule.diagnostics.map((m,i)=><p className="warning catalog-warning" key={i}>{m}</p>)}
  </div>;})}</div>
 </HudPanel>;
}
