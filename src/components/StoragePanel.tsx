import {useEffect,useState} from 'react';
import {HardDrive} from 'lucide-react';
import {api} from '../api.ts';
import {STORAGE_CATEGORIES,type StorageUsage} from '../../shared/storage.ts';
import {HudPanel} from './viz/HudPanel.tsx';
import {StackedBar} from './viz/StackedBar.tsx';
import type {Tone} from './viz/Badge.tsx';

const tones:Tone[]=['purple','blue','cyan','amber','muted'];
export function formatBytes(bytes:number,lowerBound=false):string {
 if(bytes===0)return '0 B';const unit=Math.min(5,Math.floor(Math.log(bytes)/Math.log(1024)));
 const value=lowerBound?Number(BigInt(bytes)*10n/BigInt(1024**unit))/10:bytes/1024**unit;
 return new Intl.NumberFormat(undefined,{maximumFractionDigits:unit?1:0}).format(value)+' '+['B','KiB','MiB','GiB','TiB','PiB'][unit];
}
function StoragePlaceholder({message}:{message:string}){return <><p className="storage-message muted">{message}</p><dl className="storage-categories storage-placeholder">{STORAGE_CATEGORIES.map(c=><div key={c.id}><dt>{c.label}</dt><dd className="muted" aria-label="Not measured">—</dd></div>)}</dl></>;}
export function StorageReading({usage,stale=false}:{usage:StorageUsage;stale?:boolean}){
 if(usage.state==='unavailable'||usage.totalBytes===null)return <StoragePlaceholder message="Storage unavailable. No total was measured."/>;
 const partial=usage.state==='partial',segments=STORAGE_CATEGORIES.map((c,i)=>({...c,key:c.id,value:usage.categories.find(row=>row.id===c.id)?.bytes??0,tone:tones[i]}));
 return <>
  <div className="storage-total"><span className="muted">{partial?'Measured so far':'Total file size'}</span><strong className="mono">{partial?'≥ ':''}{formatBytes(usage.totalBytes,partial)}</strong></div>
  <StackedBar label="Observed file bytes by category" segments={segments}/>
  <dl className="storage-categories">{segments.map(c=><div key={c.id}><dt><i className={'dot tone-'+c.tone} aria-hidden="true"/>{c.label}</dt><dd className="mono">{partial&&c.value===0?<span className="muted">Not observed</span>:(partial?'≥ ':'')+formatBytes(c.value,partial)}</dd></div>)}</dl>
  {partial&&<p className="storage-limit" role="status">Incomplete · {usage.limits.includes('entry-limit')||usage.limits.includes('time-limit')?'Scan limit reached. ':''}{usage.limits.includes('depth-limit')?'Depth limit reached. ':''}{usage.skippedEntries>0?`${usage.skippedEntries} entries excluded or unreadable. `:''}Totals are lower bounds.</p>}
  <p className={'storage-stamp '+(stale?'storage-limit':'muted')} role={stale?'status':undefined}>{stale?'Refresh failed · last measured ':'Measured '}<time dateTime={usage.measuredAt}>{new Date(usage.measuredAt).toLocaleTimeString(undefined,{hourCycle:'h23'})}</time></p>
 </>;
}
/** Initial selected-workspace read, then the shell's observation generation;
 * never create a separate polling loop or per-panel refresh control. */
export default function StoragePanel({workspaceId,refresh}:{workspaceId?:string;refresh:string}){
 const [usage,setUsage]=useState<StorageUsage|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState(false);
 useEffect(()=>{
  if(!workspaceId){setBusy(false);return}
  let controller:AbortController|undefined,finished=false,disposed=false;
  const load=()=>{
   if(disposed||finished||document.hidden)return;
   controller=new AbortController();const active=controller;setBusy(true);setError(false);
   void api.storage(workspaceId,active.signal).then(value=>{if(active.signal.aborted)return;if(value.workspaceId!==workspaceId)throw Error();setUsage(value);}).catch(()=>{if(!active.signal.aborted)setError(true)}).finally(()=>{if(!active.signal.aborted){finished=true;setBusy(false)}});
  };
  const visibility=()=>{if(document.hidden){controller?.abort();setBusy(false)}else if(!finished)load()};
  document.addEventListener('visibilitychange',visibility);load();
  return ()=>{disposed=true;controller?.abort();document.removeEventListener('visibilitychange',visibility)};
 },[workspaceId,refresh]);
 return <HudPanel id="control-plane-storage" title="Control-plane storage" icon={HardDrive} className="storage-panel">
  <div className="storage-reading" aria-busy={busy}>
   {!workspaceId?<StoragePlaceholder message="Select an accessible workspace."/>:usage?<StorageReading usage={usage} stale={error}/>:<StoragePlaceholder message={error?'Storage unavailable. Use Refresh now to retry.':'Measuring file sizes…'}/>}
   {busy&&usage&&<p className="storage-refresh muted" role="status">Measuring…</p>}
  </div>
  <details className="storage-scope"><summary>Measurement scope</summary><p>Logical file sizes in this workspace’s .work-bundle only. Sources, free disk space and filesystem overhead are outside this total. No file contents are read.</p><p>Runtime &amp; generated includes runtime, caches, logs, artifacts and knowledge/orchestration indexes. Git storage is retained separately; Other files includes rules, configuration and remaining knowledge files. Categories do not overlap.</p><p>Links, special entries, mounted filesystems and protected directories are excluded. Reads stop after 20,000 entries, 64 levels or 1.5 seconds between filesystem operations. A changing tree is an observation, not an atomic snapshot.</p></details>
 </HudPanel>;
}
