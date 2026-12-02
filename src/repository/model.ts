import type {RemoteExecutionMarker} from '../../shared/contracts.ts';
import type {RepositoryInventory,RepositoryItem as LiveRepositoryItem,OwnerReference} from '../../shared/repository.ts';
/**
 * GUI-local draft view model for repository observation (stage 1).
 * A presentation proposal for the stage-2 contract owners, not a shared contract: nothing under
 * `shared/` or `server/` produces or consumes it yet, and only fixtures populate it.
 */

export type CheckoutKind='member-checkout'|'execution-worktree'|'linked-worktree'|'branch-only'|'unknown';
export type Known<T>={state:'known';value:T}|{state:'unknown';reason:string};

export interface WorkingTreeCounts{staged:number;unstaged:number;untracked:number;conflicted:number}

/** One orchestration ownership chain. Sourced only from structured records, never inferred from names or prose. */
export interface OwnerChain{
 outlineId?:string;specificationId?:string;planId?:string;phaseId?:string;taskId?:string;
 executorResultId?:string;acceptedResultId?:string;acceptedAt?:string;
 source:'execution-binding'|'toolkit-reader'|'none';
 references?:OwnerReference[];acceptedEntries?:{reference:OwnerReference;acceptedAt?:string;recordedDate?:string}[];historical?:boolean;association?:import('../../shared/repository.ts').RepositoryAssociation;
}

export type Acceptance='accepted-result'|'no-accepted-result'|'not-attributed'|'not-applicable'|'unavailable';
export type ItemOwner='work-bundle'|'harness'|'user'|'unknown';

export interface RuntimeRecord{lifecycle:string;cleanupPolicy:string;createdAt:string;bindingState?:string;baseCommit?:string;executionId?:string}

export interface RepositoryItem{
 /** Stable: repository id plus branch ref, or worktree path for a detached checkout. */
 key:string;
 live?:LiveRepositoryItem;
 kind:CheckoutKind;
 /** `null` value = detached HEAD. */
 branch:Known<string|null>;
 /** Home-relative display path when checked out. */
 path?:string;
 head:Known<string>;
 workingTree:Known<WorkingTreeCounts>|{state:'not-checked-out'};
 owner:ItemOwner;
 /** A branch may carry several tasks; an empty known list means it carries none. */
 attribution:Known<OwnerChain[]>;
 acceptance:Acceptance;
 integration:Known<{containedInDefault:boolean;ahead:number;behind:number}>;
 /** Known `null` = the branch has no upstream. */
 upstream:Known<{ref:string;ahead:number;behind:number}|null>;
 runtime?:RuntimeRecord;
 drift:{field:string;recorded:string;live:string}[];
 lastCommit:Known<{id:string;date:string;subject:string}>;
}

export interface MandatoryBranch{name:string;role:'default'|'release';roles?:('default'|'release')[];exists:Known<boolean>;checkedOutAt?:string;upstream:RepositoryItem['upstream']}

export interface CommitNode{id:string;parents:string[];subject:string;date:string;refs:string[]}
export interface ChangedFile{path:string;status:'A'|'M'|'D'|'R'}
export interface TreeEntry{path:string;type:'tree'|'blob'|'unavailable'}

export interface RepositoryObservationDraft{
 repositoryId:string;
 inventory?:RepositoryInventory;
 /** Display form: userinfo is always stripped before it reaches the view. */
 remote?:string;
 remoteExecution?:RemoteExecutionMarker;
 defaultBranch:string;
 available:Known<true>;
 member:{branch:Known<string|null>;head:Known<string>;workingTree:Known<WorkingTreeCounts>};
 mandatory:MandatoryBranch[];
 releaseConvention:string;
 items:RepositoryItem[];
 retiredRecords:Known<number>;
 observedAt:string;
 /** Item shown in the detail panel and commit browser. */
 selectedKey:string;
 commits:CommitNode[];
 selectedCommit:string;
 selectedCommitFiles:ChangedFile[];
 tree:TreeEntry[];
 preview:{path:string;text:string};
}
