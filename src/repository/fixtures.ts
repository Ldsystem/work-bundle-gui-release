import type {Repository} from '../../shared/contracts.ts';
import type {CommitNode, Known, RepositoryItem, RepositoryObservationDraft} from './model.ts';

/** Synthetic fixtures modelled on an observed workspace; ids, SHAs and dates are invented. */

const known=<T,>(value:T):Known<T>=>({state:'known',value});
const unknown=(reason:string):Known<never>=>({state:'unknown',reason});

/** Deterministic fake 40-hex SHA for a label. */
export function fakeSha(label:string):string{
 let h=2166136261>>>0,out='';
 for(let round=0;out.length<40;round++){for(const ch of label+round){h^=ch.charCodeAt(0);h=Math.imul(h,16777619)>>>0;}out+=h.toString(16).padStart(8,'0');}
 return out.slice(0,40);
}

const WT='~/.work-bundle/worktrees/wb-398cae9a7695206857de';
const clean={staged:0,unstaged:0,untracked:0,conflicted:0};
const noUpstream=known(null);

const history:[string,string[],string,string,string[]][]=[
 ['m10',['m9'],'Record repository preflight observations','2026-10-26T03:12:00Z',['main']],
 ['m9',['m8'],'Tighten execution binding renewal','2026-10-25T14:40:00Z',[]],
 ['p3',['p2'],'Catalog: describe perspective owners','2026-10-25T09:05:00Z',['work/perspectives-catalog']],
 ['m8',['m7'],'Document lightweight stage settlement','2026-10-24T11:20:00Z',[]],
 ['p2',['p1'],'Catalog: validate perspective ids','2026-10-23T16:48:00Z',[]],
 ['m7',['m6'],'Repair archived spec supersession','2026-10-23T08:30:00Z',[]],
 ['m6',['m5','g2'],'Merge work/perspectives-guidance','2026-10-22T13:15:00Z',[]],
 ['g2',['g1'],'Guidance: perspective selection examples','2026-10-22T10:02:00Z',['work/perspectives-guidance']],
 ['m5',['m4'],'Index outline associations','2026-10-21T17:44:00Z',[]],
 ['g1',['m3'],'Guidance: add perspective selection rule','2026-10-21T09:26:00Z',[]],
 ['p1',['b'],'Catalog: add perspective catalog skeleton','2026-10-20T15:10:00Z',[]],
 ['m4',['m3'],'Stabilise orchestration index rebuild','2026-10-20T08:57:00Z',[]],
 ['m3',['m2'],'Phase boundaries for parallel tasks','2026-10-19T12:33:00Z',[]],
 ['m2',['m1'],'Execution workspace doctor wording','2026-10-18T10:18:00Z',[]],
 ['m1',['b'],'Bounded verification guidance','2026-10-17T15:41:00Z',[]],
 ['b',['b0'],'Release 2026.10 preparation','2026-10-16T09:00:00Z',[]],
 ['b0',[],'Knowledge gateway retrieval policy','2026-10-15T09:00:00Z',[]],
];
export const fixtureCommits:CommitNode[]=history.map(([id,parents,subject,date,refs])=>({id:fakeSha(id),parents:parents.map(fakeSha),subject,date,refs}));

const commit=(label:string)=>{const c=fixtureCommits.find(x=>x.id===fakeSha(label))!;return known({id:c.id,date:c.date,subject:c.subject});};

const items:RepositoryItem[]=[
 {key:'work-bundle-main:main',kind:'member-checkout',branch:known('main'),path:'work-bundle-workspace/work-bundle-main',head:known(fakeSha('m10')),workingTree:known(clean),owner:'user',
  attribution:known([]),acceptance:'not-applicable',integration:known({containedInDefault:true,ahead:0,behind:0}),upstream:known({ref:'origin/main',ahead:33,behind:0}),drift:[],lastCommit:commit('m10')},
 {key:'work-bundle-main:work/perspectives-catalog',kind:'execution-worktree',branch:known('work/perspectives-catalog'),path:`${WT}/perspectives-catalog-20261015/work-bundle-main`,head:known(fakeSha('p3')),workingTree:known(clean),owner:'work-bundle',
  attribution:known([{outlineId:'outline-perspectives',specificationId:'spec-perspectives-20261015',planId:'plan-perspectives-20261015',phaseId:'phase-perspectives-catalog',taskId:'task-perspective-catalog',executorResultId:'result-perspective-catalog',acceptedResultId:'accepted-perspective-catalog',acceptedAt:'2026-10-25T10:30:00Z',source:'execution-binding'}]),
  acceptance:'accepted-result',integration:known({containedInDefault:false,ahead:3,behind:12}),upstream:noUpstream,
  runtime:{lifecycle:'active',cleanupPolicy:'after_integration',createdAt:'2026-10-20T14:58:00Z',bindingState:'released',baseCommit:fakeSha('b'),executionId:'perspectives-catalog-20261015'},drift:[],lastCommit:commit('p3')},
 {key:'work-bundle-main:codex/wor96-bound-replay',kind:'execution-worktree',branch:known('codex/wor96-bound-replay'),path:`${WT}/wor96-bound-replay-20260903/work-bundle-main`,head:known(fakeSha('wor96')),workingTree:known({staged:0,unstaged:24,untracked:4,conflicted:0}),owner:'work-bundle',
  attribution:unknown('No execution binding names this checkout'),acceptance:'not-attributed',integration:unknown('Ancestry not observed'),upstream:noUpstream,
  runtime:{lifecycle:'active',cleanupPolicy:'manual',createdAt:'2026-09-03T07:40:00Z',executionId:'wor96-bound-replay-20260903'},drift:[],lastCommit:known({id:fakeSha('wor96'),date:'2026-09-03T11:02:00Z',subject:'Replay bounded wait fixtures'})},
 {key:'work-bundle-main:feat/gui-latency-median-range',kind:'execution-worktree',branch:known('feat/gui-latency-median-range'),path:`${WT}/gui-visual-refresh-20261025/work-bundle-main`,head:known(fakeSha('latency')),workingTree:known(clean),owner:'work-bundle',
  attribution:unknown('No execution binding names this checkout'),acceptance:'not-attributed',integration:unknown('Ancestry not observed'),upstream:noUpstream,
  runtime:{lifecycle:'active',cleanupPolicy:'manual',createdAt:'2026-10-25T02:10:00Z',executionId:'gui-visual-refresh-20261025'},
  drift:[{field:'Branch',recorded:'feat/gui-visual-refresh-dashboard',live:'feat/gui-latency-median-range'}],lastCommit:known({id:fakeSha('latency'),date:'2026-10-26T02:47:00Z',subject:'Median latency ranking with a time-range selector'})},
 {key:'work-bundle-main:detached:harness-review',kind:'linked-worktree',branch:known(null),path:'~/.cursor/worktrees/review-4f4b/work-bundle-main',head:known(fakeSha('m8')),workingTree:known(clean),owner:'harness',
  attribution:unknown('Harness checkout without a WorkBundle record'),acceptance:'not-attributed',integration:unknown('Detached HEAD'),upstream:noUpstream,drift:[],lastCommit:commit('m8')},
 {key:'work-bundle-main:work/contract-repairs-core',kind:'branch-only',branch:known('work/contract-repairs-core'),head:known(fakeSha('core')),workingTree:{state:'not-checked-out'},owner:'unknown',
  attribution:known([{specificationId:'spec-20261025-001',planId:'plan-20261025-001',taskId:'task-20261025-001',acceptedResultId:'accepted-20261025-001',acceptedAt:'2026-10-26T01:15:00Z',source:'toolkit-reader'},{specificationId:'spec-20261025-001',planId:'plan-20261025-001',taskId:'task-20261025-002',acceptedResultId:'accepted-20261025-002',source:'toolkit-reader'}]),
  acceptance:'accepted-result',integration:unknown('Ancestry not observed'),upstream:noUpstream,drift:[],lastCommit:known({id:fakeSha('core'),date:'2026-10-26T00:52:00Z',subject:'Contract repairs: core lifecycle'})},
 {key:'work-bundle-main:work/perspectives-guidance',kind:'branch-only',branch:known('work/perspectives-guidance'),head:known(fakeSha('g2')),workingTree:{state:'not-checked-out'},owner:'unknown',
  attribution:known([{specificationId:'spec-perspectives-20261015',planId:'plan-perspectives-20261015',taskId:'task-perspective-guidance',source:'toolkit-reader'}]),
  acceptance:'no-accepted-result',integration:known({containedInDefault:true,ahead:0,behind:7}),upstream:known({ref:'origin/work/perspectives-guidance',ahead:0,behind:0}),drift:[],lastCommit:commit('g2')},
];

export const primaryDraft:RepositoryObservationDraft={
 repositoryId:'work-bundle-main',remote:'github.com/Ldsystem/work-bundle',defaultBranch:'main',available:known(true),
 member:{branch:known('main'),head:known(fakeSha('m10')),workingTree:known(clean)},
 mandatory:[{name:'main',role:'default',exists:known(true),checkedOutAt:'work-bundle-workspace/work-bundle-main',upstream:known({ref:'origin/main',ahead:33,behind:0})}],
 releaseConvention:'release/*',items,retiredRecords:known(34),observedAt:'2026-10-26T04:05:00Z',
 selectedKey:'work-bundle-main:work/perspectives-catalog',commits:fixtureCommits,selectedCommit:fakeSha('p3'),
 selectedCommitFiles:[{path:'references/perspectives/catalog.yaml',status:'M'},{path:'references/perspectives/owners.md',status:'A'},{path:'tests/test_perspective_catalog.py',status:'M'},{path:'docs/perspectives-draft.md',status:'D'}],
 tree:[
  {path:'references',type:'tree'},{path:'references/perspectives',type:'tree'},{path:'references/perspectives/catalog.yaml',type:'blob'},{path:'references/perspectives/owners.md',type:'blob'},
  {path:'scripts',type:'tree'},{path:'scripts/perspectives.py',type:'blob'},{path:'tests',type:'tree'},{path:'tests/test_perspective_catalog.py',type:'blob'},{path:'README.md',type:'blob'},
 ],
 preview:{path:'references/perspectives/catalog.yaml',text:`schema_version: 1
perspectives:
  - id: development-design/architecture
    owner: workspace
    summary: Component boundaries, sources of truth and decisions.
  - id: development-design/workflow
    owner: workspace
    summary: Process flow, control flow and state lifecycles.
  - id: implementation/implemented-features
    owner: repository
    summary: Behaviour delivered and validated in source.
`},
};

/** Release-convention variant: one local branch matches `release/*`, listed both as mandatory and as a branch-only item. */
const releaseUpstream=known({ref:'origin/release/2026.10',ahead:0,behind:2});
export const releaseDraft:RepositoryObservationDraft={
 ...primaryDraft,
 mandatory:[...primaryDraft.mandatory,{name:'release/2026.10',role:'release',exists:known(true),upstream:releaseUpstream}],
 items:[...items,{key:'work-bundle-main:release/2026.10',kind:'branch-only',branch:known('release/2026.10'),head:known(fakeSha('rel1')),workingTree:{state:'not-checked-out'},owner:'unknown',
  attribution:known([]),acceptance:'not-applicable',integration:known({containedInDefault:false,ahead:1,behind:9}),upstream:releaseUpstream,drift:[],lastCommit:known({id:fakeSha('rel1'),date:'2026-10-24T09:00:00Z',subject:'Release 2026.10: pin toolkit runtime'})}],
};

export const unavailableDraft:RepositoryObservationDraft={
 ...primaryDraft,repositoryId:'personal-agent-practices',remote:undefined,available:unknown('Device binding missing'),
 member:{branch:unknown('Device binding missing'),head:unknown('Device binding missing'),workingTree:unknown('Device binding missing')},
 mandatory:[],items:[],retiredRecords:unknown('Device binding missing'),commits:[],selectedCommitFiles:[],tree:[],
};

export const unknownRetiredDraft:RepositoryObservationDraft={...primaryDraft,retiredRecords:unknown('Runtime records not readable')};

const guiDraft:RepositoryObservationDraft={
 ...primaryDraft,repositoryId:'work-bundle-gui',remote:'github.com/Ldsystem/work-bundle-gui',
 items:[{...items[0],key:'work-bundle-gui:main',workingTree:known({staged:0,unstaged:3,untracked:0,conflicted:0})},{...items[3],key:'work-bundle-gui:feat/gui-latency-median-range',path:`${WT}/gui-visual-refresh-20261025/work-bundle-gui`}],
 retiredRecords:known(0),
};

/** Overview sample: current `Repository` rows paired with the draft that would feed their metric. */
export const overviewSample:{repository:Repository;draft:RepositoryObservationDraft}[]=[
 {repository:{id:'work-bundle-main',available:true,branch:'main',head:fakeSha('m10'),dirty:false,latestCommit:{id:fakeSha('m10'),date:'2026-10-26T03:12:00Z',subject:'Record repository preflight observations',repositoryId:'work-bundle-main'}},draft:primaryDraft},
 {repository:{id:'work-bundle-gui',available:true,branch:'main',head:fakeSha('latency'),dirty:true,latestCommit:{id:fakeSha('latency'),date:'2026-10-26T02:47:00Z',subject:'Median latency ranking with a time-range selector',repositoryId:'work-bundle-gui'}},draft:guiDraft},
 {repository:{id:'personal-agent-practices',available:false,reason:'Device binding missing'},draft:unavailableDraft},
];
