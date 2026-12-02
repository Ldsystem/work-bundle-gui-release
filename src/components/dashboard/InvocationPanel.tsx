import {useEffect, useMemo, useState} from 'react';
import {Activity, AlertCircle, RotateCcw} from 'lucide-react';
import type {Invocations} from '../../../shared/contracts.ts';
import {api} from '../../api.ts';
import {FAILURE_LIST_LIMIT, LATENCY_BANDS, invocationSummary, keyed, latencyBand, latencyBySlowest, type LatencyBand} from '../../dashboard.ts';
import {formatTimestamp} from '../../format.ts';
import {DEFAULT_RANGE, activityBars, apiRange, formatDuration, fullRange, reconcileRange, selectionFor, timeExtent, type RangeSelection} from '../../timeRange.ts';
import {Badge, Chip, LegendItem, type Tone} from '../viz/Badge.tsx';
import {BarList} from '../viz/BarList.tsx';
import {Clip} from '../viz/Clip.tsx';
import {HudPanel} from '../viz/HudPanel.tsx';
import {RangeSlider} from '../viz/RangeSlider.tsx';
import {StackedBar} from '../viz/StackedBar.tsx';
import {formatCount, formatMs, seriesTone, shortDate} from './display.ts';

const bandTone:Record<LatencyBand,Tone>={fast:'green',moderate:'cyan',slow:'amber','very-slow':'red'};
const bandLabel:Record<LatencyBand,string>={fast:'Fast',moderate:'Moderate',slow:'Slow','very-slow':'Very slow'};
const formatThreshold=(ms:number)=>ms<1000?ms+' ms':ms/1000+' s';
const RANGE_DEBOUNCE_MS=250;
const rangePoint=(ms:number)=>new Date(ms).toLocaleString(undefined,{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'});
const rangeText=(ms:number)=>new Date(ms).toLocaleString(undefined,{dateStyle:'medium',timeStyle:'short'});

function Window({inv}:{inv:Invocations}){
 return <span className="window mono"><span className="sr-only">Retained observation window: </span>
  <time dateTime={inv.window.from??undefined} title={formatTimestamp(inv.window.from)}>{shortDate(inv.window.from)}</time> → <time dateTime={inv.window.to??undefined} title={formatTimestamp(inv.window.to)}>{shortDate(inv.window.to)}</time>
 </span>;
}

/** Full window renders the snapshot; a custom range is fetched after the drag ends and refetched on each new capture. */
function LatencySection({inv,capturedAt}:{inv:Invocations;capturedAt:string}){
 const extent=useMemo(()=>timeExtent(inv.window.from,inv.window.to),[inv.window.from,inv.window.to]);
 const [selection,setSelection]=useState<RangeSelection|null>(DEFAULT_RANGE),[dragging,setDragging]=useState(false);
 const [custom,setCustom]=useState<{key:string;data:Invocations}|null>(null),[failure,setFailure]=useState<string|null>(null),[loading,setLoading]=useState(false);
 const range=extent?reconcileRange(selection,extent):null,key=range?range.from+'/'+range.to:null;
 useEffect(()=>{
  setFailure(null);
  if(!range){setCustom(null);setLoading(false);return;}
  if(dragging){setLoading(false);return;}
  const controller=new AbortController(),bounds=apiRange(range);setLoading(true);
  const timer=setTimeout(()=>{api.invocations(bounds.from,bounds.to,controller.signal).then(data=>{
   if(controller.signal.aborted)return;
   if(data.state==='unavailable')setFailure(data.reason??'Range unavailable');else{setFailure(null);setCustom({key:key!,data});}setLoading(false);
  },()=>{if(controller.signal.aborted)return;setFailure('Request failed');setLoading(false);});},RANGE_DEBOUNCE_MS);
  return ()=>{clearTimeout(timer);controller.abort();};
 },[key,dragging,capturedAt]);
 const shown=range&&custom?custom.data:inv,stale=!!range&&custom?.key!==key;
 const samples=!range?inv.overall.samples:failure||custom?.key!==key?null:custom.data.overall.samples;
 const value=range??(extent&&fullRange(extent));
 return <section aria-labelledby="inv-latency"><h3 id="inv-latency">Median latency by command <span className="muted">· slowest first</span></h3>
  <p className="legend latency-legend" aria-hidden="true">{LATENCY_BANDS.map((b,i)=><LegendItem key={b.band} tone={bandTone[b.band]} label={bandLabel[b.band]+' '+(i===LATENCY_BANDS.length-1?'≥ '+formatThreshold(LATENCY_BANDS[i-1].below):'< '+formatThreshold(b.below))}/>)}</p>
  {extent&&value&&<div className="range-selector" role="group" aria-label="Latency time range">
   <RangeSlider label="Latency range" extent={extent} value={value} bars={activityBars(inv.activity,extent,range)} format={rangeText} onDragging={setDragging} onChange={r=>setSelection(selectionFor(r,extent))}/>
   <p className="range-dates mono"><time dateTime={new Date(value.from).toISOString()}>{rangePoint(value.from)}</time> → <time dateTime={new Date(value.to).toISOString()}>{rangePoint(value.to)}</time></p>
   <div className="range-facts">
    <Chip mono><span className="sr-only">Duration: </span>{formatDuration(value.to-value.from)}</Chip>
    <span className="muted" role="status" aria-live="polite">{failure?<Clip className="warning" text={`Range not loaded: ${failure}. Showing the previous result.`}/>:samples===null?'Loading…':<><b className="mono">{formatCount(samples)}</b> timed samples</>}</span>
    <button type="button" className="icon-button range-reset" aria-label="Show full range" title={range?'Show full range':'Full range shown'} disabled={!range} onClick={()=>setSelection(null)}><RotateCcw size={14} aria-hidden="true"/></button>
   </div>
  </div>}
  <div className={'bounded-list telemetry-list latency-list'+(stale?' is-stale':'')} aria-busy={loading}><BarList label="Median latency by surface and command, slowest first" empty="No latency samples available."
   items={keyed(latencyBySlowest(shown.latency),l=>l.surface+'\u0000'+l.command).map(({key,item:l})=>{const band=latencyBand(l.medianMs);return {key,value:l.medianMs,tone:band?bandTone[band]:'muted',
    display:<><span className={'latency-value'+(band?' tone-'+bandTone[band]:'')}>{formatMs(l.medianMs)}</span><small> · {formatCount(l.samples)} samples</small></>,
    label:<><Chip mono>{l.surface}</Chip><Clip text={l.command}/>{band==='slow'||band==='very-slow'?<Badge tone={bandTone[band]}><span className="sr-only">Latency band: </span>{bandLabel[band]}</Badge>:band&&<span className="sr-only">Latency band: {bandLabel[band]}</span>}</>};})}/></div>
 </section>;
}

export function InvocationPanel({inv,capturedAt}:{inv:Invocations;capturedAt:string}){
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
    <LatencySection inv={inv} capturedAt={capturedAt}/>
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
  <p className="panel-foot">{inv.aggregation}{summary&&' The range selector scopes only the latency list; surface share, frequency and failures cover the full retained window.'}{summary?.failures.capped&&` Failures list only the ${FAILURE_LIST_LIMIT} most recent rows, so no failure rate is derived.`}</p>
 </HudPanel>;
}
