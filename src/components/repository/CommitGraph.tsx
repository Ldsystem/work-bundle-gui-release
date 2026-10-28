import {GitCommitHorizontal} from 'lucide-react';
import {displayRef, laneLayout, shortSha, type LaneRow} from '../../repository/derive.ts';
import type {CommitNode} from '../../repository/model.ts';
import {shortDate} from '../dashboard/display.ts';
import {Clip} from '../viz/Clip.tsx';
import {Copyable,CopyButton} from '../viz/Copy.tsx';
import {rowClick} from './rowClick.ts';

const LANE=14,ROW=34,MID=ROW/2;
const x=(lane:number)=>LANE/2+3+lane*LANE;

function RowEdges({row,width}:{row:LaneRow;width:number}){
 const segments:{key:string;d:string;lane:number}[]=[];
 row.before.forEach((v,j)=>{
  if(!v)return;
  if(v===row.id)segments.push({key:'in'+j,d:`M${x(j)} 0 L${x(row.lane)} ${MID}`,lane:j});
  else{const k=row.after.indexOf(v);if(k>=0)segments.push({key:'pass'+j,d:`M${x(j)} 0 C${x(j)} ${MID} ${x(k)} ${MID} ${x(k)} ${ROW}`,lane:k});}
 });
 row.parents.forEach((p,i)=>{const k=row.after.indexOf(p);if(k>=0)segments.push({key:'out'+i,d:`M${x(row.lane)} ${MID} C${x(row.lane)} ${ROW} ${x(k)} ${MID} ${x(k)} ${ROW}`,lane:k});});
 return <svg className="lane-cell" width={x(width-1)+LANE/2+3} height={ROW} viewBox={`0 0 ${x(width-1)+LANE/2+3} ${ROW}`} aria-hidden="true">
  {segments.map(s=><path key={s.key} d={s.d} className={'lane-edge lane-'+(s.lane%5)}/>)}
  <circle cx={x(row.lane)} cy={MID} r={row.parents.length>1?4.5:4} className={'lane-node lane-'+(row.lane%5)+(row.parents.length>1?' is-merge':'')}/>
 </svg>;
}

/** Bounded lane graph of recent commits, newest first; with `onSelect` the whole row selects its commit. */
export function CommitGraph({commits,selected,limit=100,onSelect,defaultBranch='main'}:{commits:CommitNode[];selected:string;limit?:number;onSelect?:(id:string)=>void;defaultBranch?:string}){
 const shown=commits.slice(0,limit),{rows,width}=laneLayout(shown);
 if(!shown.length)return <p className="empty">No commits observed.</p>;
 return <ol className={'commit-graph'+(onSelect?' is-selectable':'')} aria-label="Recent commits, newest first">
  {rows.map((row,i)=>{const c=shown[i],isSelected=c.id===selected,refs=c.refs.map(raw=>({raw,label:displayRef(raw)})).filter(r=>r.label!=='HEAD');return <li key={c.id} className={'commit-row'+(isSelected?' is-selected':'')} aria-current={isSelected||undefined} onClick={onSelect&&rowClick(()=>onSelect(c.id))}>
   <RowEdges row={row} width={width}/>
   <span className="copyable commit-identity">{onSelect?<button className="commit-sha mono" aria-pressed={isSelected} onClick={()=>onSelect(c.id)}>{shortSha(c.id)}<span className="sr-only">: {c.subject}</span></button>:<span className="commit-sha mono">{shortSha(c.id)}</span>}<CopyButton value={c.id} label="Copy commit ID"/></span>
   <span className="commit-subject"><Clip text={c.subject}/>{refs.slice(0,1).map(r=><Copyable key={r.raw} value={r.raw} text={r.label} className="commit-ref" textClassName={'ref-chip mono'+(r.label===defaultBranch?' is-default':'')} label="Copy ref"/>)}{refs.length>1&&<span className="chip mono">+{refs.length-1}<span className="sr-only"> more refs: {refs.slice(1).map(r=>r.label).join(', ')}</span></span>}</span>
   <time className="commit-date mono" dateTime={c.date}>{shortDate(c.date)}</time>
   {isSelected&&<span className="sr-only">Selected commit</span>}
  </li>;})}
  {commits.length>limit&&<li className="commit-more muted"><GitCommitHorizontal size={14} aria-hidden="true"/>{commits.length-limit} older commits not shown</li>}
 </ol>;
}
