import {GitBranch} from 'lucide-react';
import type {RepositoryCounts} from '../../../shared/repository.ts';
import {inventoryMetricParts,liveMetricParts,type InventorySummary} from '../../repository/derive.ts';
export function RepositoryInventoryMetric({summary,counts,loading=false}:{summary?:InventorySummary;counts?:RepositoryCounts;loading?:boolean}){
 const parts:{key:string;text:string;unknown?:boolean}[]=counts?liveMetricParts(counts):summary?inventoryMetricParts(summary):[];
 return <p className="repo-inventory"><GitBranch size={14} aria-hidden="true"/><span className="sr-only">Branches and worktrees: </span>
 {!counts&&!summary?.available?<span className="muted">{loading?'Reading inventory…':'Inventory unavailable'}</span>:!parts.length?<span className="muted">No branches or checkouts</span>:<span className="repo-inventory-parts">{parts.map(p=><span key={p.key} className={'inv-'+p.key+(p.unknown?' is-unknown':'')}>{p.text}</span>)}</span>}</p>;
}
