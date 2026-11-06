import type {Tone} from '../viz/Badge.tsx';

export const formatCount=(value:number|null|undefined)=>value===null||value===undefined?'Unavailable':new Intl.NumberFormat().format(value);
export const formatMs=(value:number|null)=>value===null?'Unavailable':new Intl.NumberFormat(undefined,{maximumFractionDigits:value<10?1:0}).format(value)+' ms';
export const observed=(value:unknown)=>value===null||value===undefined?'Unavailable':typeof value==='object'?JSON.stringify(value):String(value);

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
