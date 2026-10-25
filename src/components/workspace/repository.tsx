import type {Repository} from '../../../shared/contracts.ts';
import {repositoryState, type RepositoryState} from '../../dashboard.ts';
import type {Tone} from '../viz/Badge.tsx';

export const repositoryTone:Record<RepositoryState,Tone>={clean:'green',changes:'amber',unknown:'muted',unavailable:'red'};
export const repositoryLabel:Record<RepositoryState,string>={clean:'Clean',changes:'Changes present',unknown:'Working tree state unavailable',unavailable:'Unavailable'};
const summaryLabel:Record<RepositoryState,string>={clean:'clean',changes:'with changes',unknown:'state unavailable',unavailable:'unavailable'};
const order:RepositoryState[]=['clean','changes','unknown','unavailable'];

/** Repository counts per working-tree state: dot plus count and word, zero states omitted. */
export function RepositoryHealth({repositories}:{repositories:Repository[]}){
 if(!repositories.length)return <span className="muted">No source members</span>;
 const counts=new Map<RepositoryState,number>();for(const r of repositories){const s=repositoryState(r);counts.set(s,(counts.get(s)??0)+1);}
 return <ul className="health" aria-label="Source repositories">
  {order.filter(s=>counts.get(s)).map(s=><li key={s}><i className={'dot tone-'+repositoryTone[s]} aria-hidden="true"/>{counts.get(s)} {summaryLabel[s]}</li>)}
 </ul>;
}
