/** Calendar dates retain their recorded day; qualified instants use browser locale/timezone. */
export function formatTimestamp(value:unknown,locale?:string,timeZone?:string):string {
 if(typeof value!=='string'||!value)return 'Unavailable';
 const dateOnly=/^\d{4}-\d{2}-\d{2}$/.test(value);
 const instant=/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value);
 if(!dateOnly&&!instant)return value;
 const calendar=new Date(value.slice(0,10)+'T00:00:00Z');
 if(!Number.isFinite(calendar.getTime())||calendar.toISOString().slice(0,10)!==value.slice(0,10))return value;
 if(dateOnly)return new Intl.DateTimeFormat(locale,{dateStyle:'medium',timeZone:'UTC'}).format(calendar);
 const date=new Date(value.replace(/\.(\d+)(?=Z|[+-]\d{2}:\d{2}$)/,(_,digits:string)=>'.'+digits.slice(0,3)));
 if(!Number.isFinite(date.getTime()))return value;
 return new Intl.DateTimeFormat(locale,{year:'numeric',month:'short',day:'numeric',hour:'2-digit',minute:'2-digit',second:'2-digit',timeZoneName:'short',...(timeZone?{timeZone}:{})}).format(date);
}
