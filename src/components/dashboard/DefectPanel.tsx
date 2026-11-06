import {Bug} from 'lucide-react';
import type {Defect} from '../../../shared/contracts.ts';
import {defectDistribution, keyed, sharedValue} from '../../dashboard.ts';
import {Badge, Chip, LegendItem, type Tone} from '../viz/Badge.tsx';
import {Clip} from '../viz/Clip.tsx';
import {Copyable} from '../viz/Copy.tsx';
import {HudPanel} from '../viz/HudPanel.tsx';
import {StackedBar} from '../viz/StackedBar.tsx';
import {formatCount} from './display.ts';

/** Highest declared ranks get warm tones; the severity text remains the carrier. */
const severityTone=(s:string|null):Tone=>{const v=s?.toLowerCase();return v==='p1'||v==='critical'?'red':v==='p2'||v==='high'?'amber':v==='p3'||v==='medium'?'blue':'muted';};
const declared=(s:string|null)=>s??'Not declared';

export function DefectPanel({defects,incomplete=false}:{defects:Defect[];incomplete?:boolean}){
 const d=defectDistribution(defects),scale=Math.max(1,...d.severities.map(r=>r.total)),sharedStatus=sharedValue(defects,x=>x.status);
 return <HudPanel id="defects" title="Indexed defects" icon={Bug} className="catalog-panel" aside={<Badge tone={incomplete?'muted':'amber'}>{incomplete&&!d.total?'Unavailable':formatCount(d.total)+(incomplete?' returned':' defects')}</Badge>}>
  {incomplete&&<p className="panel-foot">{defects.length?'Partial coverage: counts describe returned defects only; the index is unavailable.':'Index unavailable. No defect count can be established.'}</p>}
  <div className="distribution">
   {d.severities.map(row=><div className="dist-row" key={row.severity??'\u0000'}>
    <span className="dist-label"><Badge tone={severityTone(row.severity)}>{declared(row.severity)}</Badge></span>
    <StackedBar label={'Severity '+declared(row.severity)+' by index section'} scale={scale} segments={[{key:'active',label:'Active',value:row.active,tone:'amber'},{key:'archived',label:'Archived',value:row.archived,tone:'muted'},{key:'other',label:'Other section',value:row.other,tone:'purple'}]}/>
    <b className="mono">{row.total}</b>
   </div>)}
   {d.total>0&&<p className="legend" aria-hidden="true"><LegendItem tone="amber" label="Active" value={d.lifecycle.active}/><LegendItem tone="muted" label="Archived" value={d.lifecycle.archived}/>{d.lifecycle.other>0&&<LegendItem tone="purple" label="Other section" value={d.lifecycle.other}/>}</p>}
   {d.total>0&&<p className="dist-note">Declared status: {sharedStatus?<>{declared(sharedStatus.value)} on all <b className="mono">{formatCount(d.total)}</b> defects</>:d.statuses.map(s=>declared(s.status)+' '+s.count).join(' · ')}</p>}
  </div>
  <div className="bounded-list defects-list catalog-list" data-testid="defects-list">{!defects.length?<p className="empty">{incomplete?'Defect records unavailable.':'No defects are listed in the current index.'}</p>:keyed(defects,x=>(x.lifecycle??'')+'\u0000'+x.id).map(({key,item:x})=><div className="catalog-row" key={key}>
   <div className="catalog-severity"><Badge tone={severityTone(x.severity)}><span className="sr-only">Severity: </span>{declared(x.severity)}</Badge></div>
   <div className="catalog-main"><Copyable value={x.id} className="catalog-title" label="Copy defect ID"/>{x.deviation&&<Clip text={x.deviation} className="catalog-text"/>}</div>
   <div className="catalog-facts">
    <Chip><span className="sr-only">Index section: </span>{x.lifecycle??'Section unavailable'}</Chip>
    {!sharedStatus&&<Chip><span className="sr-only">Declared status: </span>{x.status??'Status not declared'}</Chip>}
   </div>
   {x.action&&<p className="catalog-note"><span className="muted">Action </span><Clip text={x.action}/></p>}
  </div>)}</div>
 </HudPanel>;
}
