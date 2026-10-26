import {GitBranch} from 'lucide-react';
import {inventoryMetricParts, type InventorySummary} from '../../repository/derive.ts';

/** Compact branch/worktree inventory for a Source repositories row. */
export function RepositoryInventoryMetric({summary}:{summary:InventorySummary}){
 const parts=inventoryMetricParts(summary);
 return <p className="repo-inventory">
  <GitBranch size={14} aria-hidden="true"/><span className="sr-only">Branches and worktrees: </span>
  {!summary.available?<span className="muted">Inventory unavailable</span>
   :!parts.length?<span className="muted">No branches or checkouts</span>
   :<span className="repo-inventory-parts">{parts.map(p=><span key={p.key} className={'inv-'+p.key}>{p.text}</span>)}</span>}
 </p>;
}
