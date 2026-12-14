import type {Tone} from '../viz/Badge.tsx';

export const formatCount=(value:number|null|undefined)=>value===null||value===undefined?'Unavailable':new Intl.NumberFormat().format(value);
export const formatMs=(value:number|null)=>value===null?'Unavailable':new Intl.NumberFormat(undefined,{maximumFractionDigits:value<10?1:0}).format(value)+' ms';
export function observed(value:unknown):string{
 if(value===null||value===undefined)return 'Unavailable';
 if(typeof value==='string'){const trimmed=value.trim();return trimmed||'Unavailable';}
 if(typeof value==='number'||typeof value==='boolean')return String(value);
 if(Array.isArray(value)){
  const scalars=value.filter(v=>typeof v==='string'||typeof v==='number'||typeof v==='boolean').map(v=>String(v).trim()).filter(Boolean);
  if(scalars.length===value.length&&scalars.length>0&&scalars.length<=3)return scalars.join(', ');
  return `${value.length} ${value.length===1?'item':'items'}`;
 }
 if(typeof value==='object'){
  const rec=value as Record<string,unknown>;
  for(const key of ['title','name','label','id','status','verdict','mode','summary'] as const){
   const candidate=rec[key];
   if(typeof candidate==='string'&&candidate.trim())return candidate.trim();
  }
  const keys=Object.keys(rec).filter(k=>!k.startsWith('__'));
  return keys.length?`${keys.length} ${keys.length===1?'field':'fields'}`:'Unavailable';
 }
 return String(value);
}

/** Compact date for dense rows: calendar dates stay as recorded, instants use the browser timezone. */
export function shortDate(value:string|null|undefined):string{
 if(!value)return 'Unavailable';
 if(/^\d{4}-\d{2}-\d{2}$/.test(value)){const d=new Date(value+'T00:00:00Z');return Number.isFinite(d.getTime())?d.toLocaleDateString(undefined,{year:'numeric',month:'short',day:'numeric',timeZone:'UTC'}):value;}
 const d=new Date(value);return Number.isFinite(d.getTime())?d.toLocaleString(undefined,{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'}):value;
}

/** The browser-local calendar day of an instant, as YYYY-MM-DD. */
export function localDay(instant:string):string{
 const d=new Date(instant);if(!Number.isFinite(d.getTime()))return '';
 return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');
}

const statusTones:[RegExp,Tone][]=[
 [/^(blocked|failed|rejected|cancell?ed|abandoned|error)$/,'red'],
 [/^(verified|accepted|completed?|done|closed|finished|passed|resolved|merged)$/,'green'],
 [/^(in[-_ ]?progress|active|open|running|started|approved|ready|current|selected)$/,'cyan'],
 [/^(draft|proposed|pending|planned|todo|queued|new|review|in[-_ ]?review)$/,'blue'],
 [/^(paused|deferred|on[-_ ]?hold|needs[-_ ]?\w+|waiting)$/,'amber'],
 [/^(superseded|archived|deprecated|retired|obsolete)$/,'purple'],
];
/** Tone for a declared status word; unknown or undeclared statuses stay muted. The word itself is always shown. */
export const statusTone=(status:string|null|undefined):Tone=>{const v=status?.trim().toLowerCase();return v?statusTones.find(([pattern])=>pattern.test(v))?.[1]??'muted':'muted';};

const cycle:Tone[]=['cyan','blue','purple','green','amber'];
export const seriesTone=(index:number)=>cycle[index%cycle.length];
