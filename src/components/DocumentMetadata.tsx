import {useState} from 'react';
import {formatTimestamp} from '../format.ts';
import {Copyable} from './viz/Copy.tsx';
function LongValue({value}:{value:string}){
 const [expanded,setExpanded]=useState(false);
 return <details className="metadata-long-value" onToggle={event=>setExpanded(event.currentTarget.open)}>
  <summary>{expanded?'Show less':'Show full value'}</summary>
  <div className="metadata-value-full">{value}</div>
 </details>;
}
function Value({value,field,depth=0,ancestors=[]}:{value:unknown;field?:string;depth?:number;ancestors?:unknown[]}){
 if(value===null)return <span className="muted">null</span>;
 if(typeof value==='string'&&value&&field&&/^(?:id|path|[a-z_]+_ids?|[a-z_]+_paths?|commit|commit_id|head|from_commit|to_commit)$/.test(field))return <Copyable value={value} label={'Copy '+field.replaceAll('_',' ')}/>;
 if(typeof value==='string'&&value.length>240)return <LongValue value={value}/>;
 if(typeof value!=='object')return <span title={typeof value==='string'?value:undefined}>{typeof value==='string'?(value?formatTimestamp(value):'""'):String(value)}</span>;
 if(depth>8||ancestors.includes(value))return <span className="muted">See original YAML for this nested value.</span>;
 const next=[...ancestors,value];
 if(Array.isArray(value))return value.length?<details><summary>{value.length} entries</summary><ul>{value.map((entry,i)=><li key={i}><Value value={entry} field={field} depth={depth+1} ancestors={next}/></li>)}</ul></details>:<span className="muted">[]</span>;
 const rows=Object.entries(value as Record<string,unknown>);
 return rows.length?<details><summary>{rows.length} fields</summary><Fields rows={rows} depth={depth+1} ancestors={next}/></details>:<span className="muted">{'{}'}</span>;
}
function Fields({rows,depth,ancestors}:{rows:[string,unknown][];depth:number;ancestors:unknown[]}){
 return <dl>{rows.map(([key,entry])=><div key={key}><dt>{key}</dt><dd><Value value={entry} field={key} depth={depth} ancestors={ancestors}/></dd></div>)}</dl>;
}

export const METADATA_PREVIEW_ROWS=2;
/** Top-level front-matter rows in document order: the first `preview` stay visible, the rest fold. */
export function foldMetadata(metadata:Record<string,unknown>|null,preview=METADATA_PREVIEW_ROWS):{shown:[string,unknown][];folded:[string,unknown][]}{
 const rows=Object.entries(metadata??{});
 return {shown:rows.slice(0,preview),folded:rows.slice(preview)};
}

/**
 * Front matter above a document: two preview rows, then one disclosure holding the remaining rows and the
 * original YAML. Malformed front matter shows the alert with the disclosure open. Callers key this
 * component by document so the expansion resets when another document opens.
 */
export default function DocumentMetadata({metadata,raw,error}:{metadata:Record<string,unknown>|null;raw?:string;error?:string}){
 const [expanded,setExpanded]=useState(false);
 if(raw===undefined)return null;
 const yaml=(open?:boolean)=><details open={open}><summary>Original YAML</summary><pre>{raw}</pre></details>;
 if(error)return <section className="document-metadata is-expanded" aria-label="Document metadata"><h4>Document metadata</h4><p role="alert" className="warning">{error}</p>{yaml(true)}</section>;
 const {shown,folded}=foldMetadata(metadata),root=[metadata];
 const label=expanded?'Show fewer':folded.length?`Show all ${shown.length+folded.length} fields`:'Show original YAML';
 return <section className={'document-metadata'+(expanded?' is-expanded':'')} aria-label="Document metadata"><h4>Document metadata</h4>
  {shown.length?<Fields rows={shown} depth={1} ancestors={root}/>:<p className="muted">No fields.</p>}
  <details className="metadata-more" onToggle={event=>setExpanded(event.currentTarget.open)}><summary>{label}<span aria-hidden="true">{expanded?' ▴':' ▾'}</span></summary>
   {folded.length>0&&<Fields rows={folded} depth={1} ancestors={root}/>}
   {yaml()}
  </details>
 </section>;
}
