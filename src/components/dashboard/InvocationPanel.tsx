import {Activity, AlertCircle} from 'lucide-react';
import type {Invocations} from '../../../shared/contracts.ts';
import {FAILURE_LIST_LIMIT, LATENCY_BANDS, invocationSummary, keyed, latencyBand, latencyBySlowest, type LatencyBand} from '../../dashboard.ts';
import {formatTimestamp} from '../../format.ts';
import {Badge, Chip, LegendItem, type Tone} from '../viz/Badge.tsx';
import {BarList} from '../viz/BarList.tsx';
import {Clip} from '../viz/Clip.tsx';
import {HudPanel} from '../viz/HudPanel.tsx';
import {StackedBar} from '../viz/StackedBar.tsx';
import {formatCount, formatMs, seriesTone, shortDate} from './display.ts';

const bandTone:Record<LatencyBand,Tone>={fast:'green',moderate:'cyan',slow:'amber','very-slow':'red'};
const bandLabel:Record<LatencyBand,string>={fast:'Fast',moderate:'Moderate',slow:'Slow','very-slow':'Very slow'};
const formatThreshold=(ms:number)=>ms<1000?ms+' ms':ms/1000+' s';

function Window({inv}:{inv:Invocations}){
 return <span className="window mono"><span className="sr-only">Retained observation window: </span>
  <time dateTime={inv.window.from??undefined} title={formatTimestamp(inv.window.from)}>{shortDate(inv.window.from)}</time> → <time dateTime={inv.window.to??undefined} title={formatTimestamp(inv.window.to)}>{shortDate(inv.window.to)}</time>
 </span>;
}

export function InvocationPanel({inv}:{inv:Invocations}){
 const summary=invocationSummary(inv);
 const surfaceTone=new Map(summary?.surfaces.map((s,i)=>[s.surface,seriesTone(i)]));
 return <HudPanel id="invocations" title="Invocations" icon={Activity} className="invocation-panel" aside={<Window inv={inv}/>}>
  {!summary?<div className="panel-state"><Badge tone="red" dot>Unavailable</Badge><p>{inv.reason??'Invocation store unavailable.'}</p></div>:<>
   <div className="surface-share">
    <h3>Share by surface</h3>
    <StackedBar legend label="Retained invocations by surface" segments={summary.surfaces.map(s=>({key:s.surface,label:s.surface,value:s.count,tone:surfaceTone.get(s.surface)!}))}/>
   </div>
   <div className="telemetry-grid">
    <section aria-labelledby="inv-frequency"><h3 id="inv-frequency">Frequency by surface and command</h3>
     <div className="bounded-list telemetry-list"><BarList label="Invocation count by surface and command" empty="No frequency samples available."
      items={keyed(inv.frequency,f=>f.surface+'\u0000'+f.command).map(({key,item:f})=>({key,value:f.count,display:formatCount(f.count),tone:surfaceTone.get(f.surface),label:<><Chip mono>{f.surface}</Chip><Clip text={f.command}/></>}))}/></div>
    </section>
    <section aria-labelledby="inv-latency"><h3 id="inv-latency">Mean latency by command <span className="muted">· slowest first</span></h3>
     <p className="legend latency-legend" aria-hidden="true">{LATENCY_BANDS.map((b,i)=><LegendItem key={b.band} tone={bandTone[b.band]} label={bandLabel[b.band]+' '+(i===LATENCY_BANDS.length-1?'≥ '+formatThreshold(LATENCY_BANDS[i-1].below):'< '+formatThreshold(b.below))}/>)}</p>
     <div className="bounded-list telemetry-list latency-list"><BarList label="Mean latency by command, slowest first" empty="No latency samples available."
      items={keyed(latencyBySlowest(inv.latency),l=>l.command).map(({key,item:l})=>{const band=latencyBand(l.meanMs);return {key,value:l.meanMs,tone:band?bandTone[band]:'muted',
       display:<><span className={'latency-value'+(band?' tone-'+bandTone[band]:'')}>{formatMs(l.meanMs)}</span><small> · {formatCount(l.samples)} samples</small></>,
       label:<><Clip text={l.command}/>{band==='slow'||band==='very-slow'?<Badge tone={bandTone[band]}><span className="sr-only">Latency band: </span>{bandLabel[band]}</Badge>:band&&<span className="sr-only">Latency band: {bandLabel[band]}</span>}</>};})}/></div>
    </section>
    <section aria-labelledby="inv-failures"><h3 id="inv-failures">Failures <span className="muted">{summary.failures.capped?`· ${FAILURE_LIST_LIMIT} most recent`:`· ${summary.failures.listed}`}</span></h3>
     <div className="bounded-list telemetry-list failure-list" data-testid="failure-list">{inv.failures.length?<ol className="failure-rows">{keyed(inv.failures,f=>f.time+'\u0000'+f.surface+'\u0000'+f.command+'\u0000'+(f.code??'')).map(({key,item:f})=><li key={key} className="failure-row">
      <AlertCircle size={15} aria-hidden="true"/>
      <div className="grow">
       <div className="failure-top"><strong><Clip text={f.surface+' / '+f.command}/></strong><time className="mono" dateTime={f.time} title={formatTimestamp(f.time)}>{shortDate(f.time)}</time></div>
       <div className="failure-meta"><Chip mono><span className="sr-only">Error code: </span>{f.code??'Code unavailable'}</Chip><Clip text={f.message??'Diagnostic message unavailable.'}/></div>
      </div>
     </li>)}</ol>:<p className="empty">No failures in the retained observation window.</p>}</div>
    </section>
   </div>
  </>}
  <p className="panel-foot">{inv.aggregation}{summary?.failures.capped&&` Failures list only the ${FAILURE_LIST_LIMIT} most recent rows, so no failure rate is derived.`}</p>
 </HudPanel>;
}
