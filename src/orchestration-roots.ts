import type {Artifact,Workspace} from '../shared/contracts.ts';

/** Compose already-admitted roots; canonical identity and duplicate handling belong to the reader. */
export function orchestrationRoots(workspace:Workspace):Artifact[]{
 return [...workspace.specifications,...workspace.artifacts.filter(a=>a.family==='task-plan')];
}
