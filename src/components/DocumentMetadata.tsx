import {formatTimestamp} from '../format.ts';
function Value({value,depth=0,ancestors=[]}:{value:unknown;depth?:number;ancestors?:unknown[]}){
 if(value===null)return <span className="muted">null</span>;
 if(typeof value!=='object')return <span title={typeof value==='string'?value:undefined}>{typeof value==='string'?(value?formatTimestamp(value):'""'):String(value)}</span>;
 if(depth>8||ancestors.includes(value))return <span className="muted">See original YAML for this nested value.</span>;
 const next=[...ancestors,value];
 if(Array.isArray(value))return value.length?<details><summary>{value.length} entries</summary><ul>{value.map((entry,i)=><li key={i}><Value value={entry} depth={depth+1} ancestors={next}/></li>)}</ul></details>:<span className="muted">[]</span>;
 const rows=Object.entries(value as Record<string,unknown>);
 const fields=<dl>{rows.map(([key,entry])=><div key={key}><dt>{key}</dt><dd><Value value={entry} depth={depth+1} ancestors={next}/></dd></div>)}</dl>;
 return depth===0?fields:rows.length?<details><summary>{rows.length} fields</summary>{fields}</details>:<span className="muted">{'{}'}</span>;
}
export default function DocumentMetadata({metadata,raw,error}:{metadata:Record<string,unknown>|null;raw?:string;error?:string}){
 if(raw===undefined)return null;
 return <section className="document-metadata" aria-label="Document metadata"><h4>Document metadata</h4>{error?<p role="alert" className="warning">{error}</p>:<Value value={metadata??{}}/>}<details open={error?true:undefined}><summary>Original YAML</summary><pre>{raw}</pre></details></section>;
}
