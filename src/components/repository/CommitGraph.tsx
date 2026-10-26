import {GitCommitHorizontal} from 'lucide-react';
import {laneLayout, shortSha, type LaneRow} from '../../repository/derive.ts';
import type {CommitNode} from '../../repository/model.ts';
import {shortDate} from '../dashboard/display.ts';
import {Clip} from '../viz/Clip.tsx';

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

/** Bounded lane graph of recent commits, newest first; the selected commit is marked, not navigable. */
export function CommitGraph({commits,selected,limit=100,onSelect}:{commits:CommitNode[];selected:string;limit?:number;onSelect?:(id:string)=>void}){
 const shown=commits.slice(0,limit),{rows,width}=laneLayout(shown);
 if(!shown.length)return <p className="empty">No commits observed.</p>;
 return <ol className="commit-graph" aria-label="Recent commits, newest first">
  {rows.map((row,i)=>{const c=shown[i];const isSelected=c.id===selected;return <li key={c.id} className={'commit-row'+(isSelected?' is-selected':'')} aria-current={isSelected||undefined}>
   <RowEdges row={row} width={width}/>
   {onSelect?<button className="commit-sha mono" aria-pressed={isSelected} onClick={()=>onSelect(c.id)}>{shortSha(c.id)}</button>:<span className="commit-sha mono">{shortSha(c.id)}</span>}
   <span className="commit-subject"><Clip text={c.subject}/>{c.refs.map(r=><span key={r} className={'chip ref-chip'+(r==='main'?' is-default':'')}>{r}</span>)}</span>
   <time className="commit-date mono" dateTime={c.date}>{shortDate(c.date)}</time>
   {isSelected&&<span className="sr-only">Selected commit</span>}
  </li>;})}
  {commits.length>limit&&<li className="commit-more muted"><GitCommitHorizontal size={14} aria-hidden="true"/>{commits.length-limit} older commits not shown</li>}
 </ol>;
}
