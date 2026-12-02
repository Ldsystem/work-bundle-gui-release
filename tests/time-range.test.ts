import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import type {Invocations} from '../shared/contracts.ts';
import {invocationRange} from '../shared/invocation-range.ts';
import {DAY,DEFAULT_RANGE,HOUR,activityBars,type TimeRange,apiRange,clampRange,formatDuration,keyDelta,moveBand,moveHandle,reconcileRange,selectionFor,snap,timeExtent} from '../src/timeRange.ts';
import {InvocationPanel} from '../src/components/dashboard/InvocationPanel.tsx';

const t=(iso:string)=>Date.parse(iso);

test('extent snaps to UTC hours up to 60 days, days beyond, and always ends after the last instant',()=>{
 const e=timeExtent('2026-10-09T11:23:17.418136+00:00','2026-10-26T03:01:39.632070+00:00')!;
 assert.deepEqual(e,{start:t('2026-10-09T11:00:00Z'),end:t('2026-10-26T04:00:00Z'),step:HOUR,page:DAY});
 assert.equal(timeExtent('2026-10-01T00:00:00Z','2026-10-02T00:00:00Z')!.end,t('2026-10-02T01:00:00Z'),'a last instant on the grid stays inside [start,end)');
 assert.deepEqual(timeExtent('2026-01-01T05:00:00Z','2026-03-15T12:00:00Z'),{start:t('2026-01-01T00:00:00Z'),end:t('2026-03-16T00:00:00Z'),step:DAY,page:7*DAY});
 assert.equal(timeExtent(null,'2026-10-01T00:00:00Z'),null);assert.equal(timeExtent('2026-10-02T00:00:00Z','2026-10-01T00:00:00Z'),null);
});

test('handles snap to whole steps, stay in the extent and keep one step apart',()=>{
 const e=timeExtent('2026-10-01T00:00:00Z','2026-10-03T00:00:00Z')!,r={from:e.start+5*HOUR,to:e.start+10*HOUR};
 assert.equal(snap(e.start+1.4*HOUR,e),e.start+HOUR);assert.equal(snap(e.start+1.6*HOUR,e),e.start+2*HOUR);assert.equal(snap(e.end+DAY,e),e.end);
 assert.deepEqual(moveHandle(r,'from',e.start+12*HOUR,e),{from:e.start+9*HOUR,to:r.to});
 assert.deepEqual(moveHandle(r,'to',e.start,e),{from:r.from,to:e.start+6*HOUR});
 assert.deepEqual(moveHandle(r,'from',-Infinity,e),{from:e.start,to:r.to});
 assert.deepEqual(moveHandle(r,'to',Infinity,e),{from:r.from,to:e.end});
 assert.deepEqual(clampRange({from:e.end,to:e.end},e),{from:e.end-HOUR,to:e.end});
});

test('band moves preserve duration in whole steps and stop at both ends',()=>{
 const e=timeExtent('2026-10-01T00:00:00Z','2026-10-03T00:00:00Z')!,r={from:e.start+5*HOUR,to:e.start+10*HOUR};
 assert.deepEqual(moveBand(r,2.6*HOUR,e),{from:e.start+8*HOUR,to:e.start+13*HOUR});
 assert.deepEqual(moveBand(r,-DAY,e),{from:e.start,to:e.start+5*HOUR});
 assert.deepEqual(moveBand(r,10*DAY,e),{from:e.end-5*HOUR,to:e.end});
 assert.deepEqual(moveBand(r,Infinity,e),{from:e.end-5*HOUR,to:e.end});
 assert.deepEqual(moveBand(r,-Infinity,e),{from:e.start,to:e.start+5*HOUR});
});

test('keyboard steps: arrows one step, page keys one page, Home/End to the limits',()=>{
 const e=timeExtent('2026-10-01T00:00:00Z','2026-10-03T00:00:00Z')!;
 assert.deepEqual(['ArrowLeft','ArrowDown','ArrowRight','ArrowUp','PageDown','PageUp','Home','End','a'].map(k=>keyDelta(k,e)),[-HOUR,-HOUR,HOUR,HOUR,-DAY,DAY,-Infinity,Infinity,null]);
 const wide=timeExtent('2026-01-01T00:00:00Z','2026-06-01T00:00:00Z')!;assert.equal(keyDelta('ArrowRight',wide),DAY);assert.equal(keyDelta('PageUp',wide),7*DAY);
});

test('selections pin the end to a growing window, clamp to a shrinking one, and collapse to full',()=>{
 const e=timeExtent('2026-10-01T00:00:00Z','2026-10-03T00:00:00Z')!,grown=timeExtent('2026-10-01T00:00:00Z','2026-10-04T06:30:00Z')!,pruned=timeExtent('2026-10-02T03:00:00Z','2026-10-03T00:00:00Z')!;
 const pinned=selectionFor({from:e.start+5*HOUR,to:e.end},e) as {range:TimeRange;pinEnd:boolean},fixed=selectionFor({from:e.start+5*HOUR,to:e.start+10*HOUR},e) as {range:TimeRange;pinEnd:boolean};
 assert.equal(pinned.pinEnd,true);assert.equal(fixed.pinEnd,false);assert.equal(selectionFor({from:e.start,to:e.end},e),null);
 assert.deepEqual(reconcileRange(pinned,grown),{from:e.start+5*HOUR,to:grown.end});
 assert.deepEqual(reconcileRange(fixed,grown),fixed.range);
 assert.deepEqual(reconcileRange(fixed,pruned),{from:pruned.start,to:pruned.start+HOUR},'a range before the new start keeps one step at the start');
 assert.equal(reconcileRange({range:{from:e.start,to:e.start+HOUR},pinEnd:true},e),null,'a pinned range that reaches the start is the full window');
 assert.equal(reconcileRange(null,e),null);
});

test('the default selection is a rolling last day that keeps its duration as the window grows',()=>{
 const e=timeExtent('2026-10-01T00:00:00Z','2026-10-03T00:00:00Z')!,grown=timeExtent('2026-10-01T00:00:00Z','2026-10-04T06:30:00Z')!,short=timeExtent('2026-10-01T00:00:00Z','2026-10-01T10:00:00Z')!;
 assert.deepEqual(DEFAULT_RANGE,{recent:DAY});
 assert.deepEqual(reconcileRange(DEFAULT_RANGE,e),{from:e.end-DAY,to:e.end});
 assert.deepEqual(reconcileRange(DEFAULT_RANGE,grown),{from:grown.end-DAY,to:grown.end});
 assert.equal(reconcileRange(DEFAULT_RANGE,short),null,'a window shorter than a day shows in full');
});

test('API bounds are inclusive producer instants one millisecond before the half-open end',()=>{
 const bounds=apiRange({from:t('2026-10-01T05:00:00Z'),to:t('2026-10-01T10:00:00Z')});
 assert.deepEqual(bounds,{from:'2026-10-01T05:00:00.000Z',to:'2026-10-01T09:59:59.999Z'});assert.deepEqual(invocationRange(bounds.from,bounds.to),bounds);
 assert.deepEqual([formatDuration(12*DAY+4*HOUR),formatDuration(4*HOUR),formatDuration(3*DAY),formatDuration(0)],['12 d 4 h','4 h','3 d','0 h']);
});

test('activity bars place UTC days inside the extent and mark days overlapping the selection',()=>{
 const e=timeExtent('2026-10-01T12:00:00Z','2026-10-03T11:00:00Z')!;
 const bars=activityBars([{date:'2026-10-01',count:2},{date:'2026-10-02',count:4},{date:'2026-10-03',count:1},{date:'2026-09-01',count:9},{date:'bad',count:3},{date:'2026-10-02',count:0}],e,{from:t('2026-10-02T00:00:00Z'),to:t('2026-10-02T06:00:00Z')});
 assert.deepEqual(bars.map(b=>[b.date,b.height,b.selected]),[['2026-10-01',.5,false],['2026-10-02',1,true],['2026-10-03',.25,false]]);
 assert.equal(bars[0].left,0);assert.equal(bars[0].width,12/48);assert.ok(Math.abs(bars[2].left+bars[2].width-1)<1e-12);
 assert.ok(activityBars([{date:'2026-10-02',count:4}],e,null).every(b=>b.selected));
});

test('latency panel ranks by median, keys and displays (surface, command), exposes three labelled sliders, opens on the last day with an icon reset',()=>{
 const inv:Invocations={state:'available',window:{from:'2026-10-01T00:00:00Z',to:'2026-10-02T12:00:00Z'},range:null,activity:[{date:'2026-10-01',count:2},{date:'2026-10-02',count:1}],overall:{samples:4,medianMs:30},
  frequency:[{surface:'wb',command:'fast',count:2},{surface:'remote',command:'slow',count:1},{surface:'wb',command:'guide',count:1},{surface:'remote',command:'guide',count:1}],latency:[{surface:'wb',command:'fast',samples:2,medianMs:20},{surface:'remote',command:'slow',samples:1,medianMs:12000},{surface:'wb',command:'guide',samples:1,medianMs:40},{surface:'remote',command:'guide',samples:1,medianMs:120}],failures:[],aggregation:'Global retained-row observation.'};
 const html=renderToStaticMarkup(createElement(InvocationPanel,{inv,capturedAt:'2026-10-02T12:00:00Z'}));
 const latency=html.slice(html.indexOf('id="inv-latency"'),html.indexOf('id="inv-failures"'));
 assert.match(latency,/Median latency by command/);assert.ok(latency.indexOf('>slow<')>0&&latency.indexOf('>slow<')<latency.indexOf('>fast<'),'slowest median first');assert.match(latency,/12,000 ms|12000 ms/);
 assert.match(latency,/>remote</);assert.match(latency,/>wb</);
 assert.equal((latency.match(/>guide</g)??[]).length,2,'same command on wb and remote renders as two distinct surface-qualified rows');
 assert.equal(html.match(/role="slider"/g)?.length,3);
 for(const label of ['Latency range: start','Latency range: end','Latency range: selected window'])assert.match(html,new RegExp('aria-label="'+label+'"'));
 const reset=/<button[^>]*class="icon-button range-reset"[^>]*>/.exec(html)?.[0]??'';
 assert.match(reset,/aria-label="Show full range"/);assert.match(reset,/title="Show full range"/);assert.doesNotMatch(reset,/disabled/);assert.doesNotMatch(html,/>Full range</);
 assert.match(html,/<span class="sr-only">Duration: <\/span>1 d</);assert.match(html,/scopes only the latency list/);
});
