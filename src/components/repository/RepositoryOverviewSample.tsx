import {GitBranch, GitCommitHorizontal} from 'lucide-react';
import type {Repository} from '../../../shared/contracts.ts';
import {repositoryState} from '../../dashboard.ts';
import {inventorySummary} from '../../repository/derive.ts';
import type {RepositoryObservationDraft} from '../../repository/model.ts';
import {shortDate} from '../dashboard/display.ts';
import {Badge} from '../viz/Badge.tsx';
import {Clip} from '../viz/Clip.tsx';
import {HudPanel} from '../viz/HudPanel.tsx';
import {RepositoryHealth, repositoryLabel, repositoryTone} from '../workspace/repository.tsx';
import {RepositoryInventoryMetric} from './RepositoryInventoryMetric.tsx';

/**
 * Proposed Overview `Source repositories` panel: today's row facts plus the inventory metric.
 * Preview-only until stage 2 supplies live observations; production `Overview.tsx` is unchanged.
 */
export function RepositoryOverviewSample({rows}:{rows:{repository:Repository;draft:RepositoryObservationDraft}[]}){
 const repositories=rows.map(r=>r.repository);
 return <HudPanel id="repositories-proposed" title="Source repositories" icon={GitBranch} className="repo-panel" aside={<RepositoryHealth repositories={repositories}/>}>
  <ul className="bounded-list repo-list">{rows.map(({repository:r,draft})=>{const state=repositoryState(r),commit=r.latestCommit;return <li className="repo-row" key={r.id}>
   <div className="repo-id"><Clip text={r.id} className="catalog-title"/><Badge tone={repositoryTone[state]} dot><span className="sr-only">{state==='unavailable'?'Repository: ':'Working tree: '}</span>{repositoryLabel[state]}</Badge></div>
   {!r.available?<p className="warning repo-reason">{r.reason??'Reason unavailable'}</p>:<>
    <dl className="repo-facts">
     <div><dt>Branch</dt><dd><Clip text={r.branch??'Unavailable'} className="mono"/></dd></div>
     <div><dt>HEAD</dt><dd><Clip text={r.head??'Unavailable'} className="mono"/></dd></div>
    </dl>
    <p className="repo-commit"><GitCommitHorizontal size={14} aria-hidden="true"/><span className="sr-only">Latest commit: </span>{commit?<><Clip text={`${commit.subject} · ${commit.repositoryId}`}/><time className="mono" dateTime={commit.date}>{shortDate(commit.date)}</time></>:<span className="muted">Unavailable</span>}</p>
   </>}
   <RepositoryInventoryMetric summary={inventorySummary(draft)}/>
  </li>;})}</ul>
 </HudPanel>;
}
