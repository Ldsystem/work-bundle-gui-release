import {Chip} from './viz/Badge.tsx';
import {Clip} from './viz/Clip.tsx';

/** Authored involvement is independent of checkout access and execution scope. */
export function ArtifactRepositories({ids,members}:{ids:unknown;members:readonly string[]}){
 if(!Array.isArray(ids))return <span className="muted repository-involvement">Repositories not declared</span>;
 if(!ids.length)return <span className="muted repository-involvement">No repositories</span>;
 return <span className="repository-involvement" aria-label="Declared repositories">{ids.map(id=><Chip key={String(id)}><Clip text={String(id)+(members.includes(id)?'':' · unavailable')}/></Chip>)}</span>;
}

export function declaredRepositoryIds(metadata:Record<string,unknown>|undefined):string[]{
 return Array.isArray(metadata?.source_repositories)?metadata.source_repositories.flatMap(row=>row&&typeof row.id==='string'?[row.id]:[]):[];
}
