import {CalendarClock, Database, KeyRound} from 'lucide-react';
import type {Workspace} from '../../../shared/contracts.ts';
import {keyed, recordColumns} from '../../dashboard.ts';
import {formatTimestamp} from '../../format.ts';
import {formatCount, observed, shortDate} from '../dashboard/display.ts';
import {Badge} from '../viz/Badge.tsx';
import {Clip} from '../viz/Clip.tsx';
import {HudPanel} from '../viz/HudPanel.tsx';
import {KpiTile} from '../viz/KpiTile.tsx';

/** The closed set of public index fields; anything else an index carries is never rendered. */
export const CREDENTIAL_FIELDS=['id','severity','operation','credential_kind'] as const;

const CREDENTIAL_COLUMN_META:Record<(typeof CREDENTIAL_FIELDS)[number],{colClass:string;label:string}>={
 id:{colClass:'c-id',label:'ID'},
 severity:{colClass:'c-severity',label:'Severity'},
 operation:{colClass:'c-operation',label:'Operation'},
 credential_kind:{colClass:'c-kind',label:'Credential kind'},
};

/** Renders only the exported public credential index; secret values are never part of this projection. */
export function CredentialsView({workspace:w}:{workspace:Workspace}){
 const index=w.credentials,available=index.state!=='unavailable',fields=recordColumns(index.entries),columns=CREDENTIAL_FIELDS.filter(c=>fields.includes(c)),withheld=fields.length-columns.length;
 return <div className="workspace-view">
  <div className="page-heading view-heading"><h1>Credentials</h1><p>Public credential-index metadata only.</p></div>
  <dl className="kpi-strip kpi-3" aria-label="Credential index summary">
   <KpiTile label="Index state" icon={Database} tone={available?'green':'red'} value={available?'Available':'Unavailable'} detail={available?undefined:index.reason}/>
   <KpiTile label="Exported entries" icon={KeyRound} tone="amber" value={formatCount(w.counts.credentials)}/>
   <KpiTile label="Generated at" icon={CalendarClock} tone="cyan" value={shortDate(index.generatedAt)} detail={index.generatedAt?formatTimestamp(index.generatedAt):undefined}/>
  </dl>
  <HudPanel id="credential-index" title="Exported credential index" icon={KeyRound} className="credential-panel" aside={available&&index.entries.length>0&&<Badge tone="muted">{formatCount(columns.length)} fields</Badge>}>
   {!available?<div className="panel-state"><Badge tone="red" dot>Unavailable</Badge><p>{index.reason}</p></div>
    :!index.entries.length?<p className="empty">The safe index contains no entries.</p>
    :<><div className="bounded-list table-scroll"><table className="data-table credentials-table">
     <caption className="sr-only">Exported credential index entries</caption>
     <colgroup>{columns.map(c=><col key={c} className={CREDENTIAL_COLUMN_META[c].colClass}/>)}</colgroup>
     <thead><tr>{columns.map(c=><th key={c} scope="col"><Clip text={CREDENTIAL_COLUMN_META[c].label}/></th>)}</tr></thead>
     <tbody>{keyed(index.entries,e=>typeof e.id==='string'?e.id:columns.map(c=>observed(e[c])).join('|')).map(({key,item:entry})=><tr key={key}>
      {columns.map(c=><td key={c}>{c in entry?<Clip text={observed(entry[c])} className={typeof entry[c]==='string'?undefined:'mono'}/>:<span className="muted">Not present</span>}</td>)}
     </tr>)}</tbody>
    </table></div>{withheld>0&&<p className="panel-foot">{withheld} additional {withheld===1?'field is':'fields are'} omitted; only {CREDENTIAL_FIELDS.map(c=>CREDENTIAL_COLUMN_META[c].label).join(', ')} are shown.</p>}</>}
  </HudPanel>
 </div>;
}
