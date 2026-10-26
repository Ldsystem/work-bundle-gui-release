import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {acceptanceFact, ageText, branchText, chainLinks, integrationFact, inventoryMetricParts, inventoryMetricText, inventorySummary, laneLayout, upstreamFact, workingTreeFact} from '../src/repository/derive.ts';
import {fakeSha, fixtureCommits, overviewSample, primaryDraft, releaseDraft, unavailableDraft, unknownRetiredDraft} from '../src/repository/fixtures.ts';
import type {RepositoryItem} from '../src/repository/model.ts';

const item=(branch:string)=>{const found=primaryDraft.items.find(i=>i.key==='work-bundle-main:'+branch);assert.ok(found,branch);return found;};

test('the primary fixture summarises to the specification counts',()=>{
 assert.deepEqual(inventorySummary(primaryDraft),{available:true,checkouts:5,branches:6,owned:3,withChanges:1,accepted:2,unattributed:3,drift:1,integrated:1,retired:34});
});

test('the Overview metric names checkouts, branches, changes and unattributed items, omitting zeros',()=>{
 assert.equal(inventoryMetricText(inventorySummary(primaryDraft)),'5 checkouts · 6 branches · 1 with changes · 3 unattributed');
 const clean={available:true as const,checkouts:1,branches:1,owned:0,withChanges:0,accepted:0,unattributed:0,drift:0,integrated:0,retired:0};
 assert.deepEqual(inventoryMetricParts(clean).map(p=>p.text),['1 checkout','1 branch']);
 assert.equal(inventoryMetricText({...clean,checkouts:0,branches:0}),'No branches or checkouts');
 assert.equal(inventoryMetricText(inventorySummary(unavailableDraft)),'Inventory unavailable');
 assert.deepEqual(inventoryMetricParts(inventorySummary(unavailableDraft)),[]);
});

test('an unknown retired count stays unknown instead of becoming zero',()=>{
 const summary=inventorySummary(unknownRetiredDraft);
 assert.ok(summary.available);assert.equal(summary.retired,null);
});

test('fact labels and tones follow the specification tone map',()=>{
 assert.deepEqual(acceptanceFact(item('work/perspectives-catalog')),{label:'Accepted result recorded',tone:'blue'});
 assert.deepEqual(acceptanceFact(item('work/perspectives-guidance')),{label:'No accepted result',tone:'outline'});
 assert.deepEqual(acceptanceFact(item('codex/wor96-bound-replay')),{label:'Unattributed',tone:'muted'});
 assert.deepEqual(acceptanceFact(item('main')),{label:'Not applicable',tone:'muted'});
 assert.deepEqual(workingTreeFact(item('codex/wor96-bound-replay')),{label:'24 unstaged · 4 untracked',tone:'amber'});
 assert.deepEqual(workingTreeFact(item('work/perspectives-catalog')),{label:'Clean',tone:'green'});
 assert.deepEqual(workingTreeFact(item('work/contract-repairs-core')),{label:'Not checked out',tone:'muted'});
 assert.deepEqual(integrationFact(item('main'),'main'),{label:'Is default branch',tone:'cyan'});
 assert.deepEqual(integrationFact(item('work/perspectives-guidance'),'main'),{label:'Integrated into main',tone:'cyan'});
 assert.deepEqual(integrationFact(item('work/perspectives-catalog'),'main'),{label:'Ahead 3 · Behind 12 of main',tone:'outline'});
 assert.deepEqual(integrationFact(item('codex/wor96-bound-replay'),'main'),{label:'Unknown',tone:'muted'});
 assert.deepEqual(upstreamFact(item('work/perspectives-guidance')).tone,'outline');
 assert.match(upstreamFact(item('main')).label,/as of last fetch$/);
 assert.deepEqual(upstreamFact({upstream:{state:'known',value:null}}),{label:'No upstream',tone:'muted'});
 const unavailable={...item('main'),acceptance:'unavailable',workingTree:{state:'unknown',reason:'git failed'}} satisfies RepositoryItem;
 assert.equal(acceptanceFact(unavailable).tone,'red');
 assert.deepEqual(workingTreeFact(unavailable),{label:'Working tree unavailable',tone:'muted'});
});

test('a detached checkout is labelled, never given an invented branch',()=>{
 const detached=primaryDraft.items.find(i=>i.kind==='linked-worktree');
 assert.ok(detached);assert.equal(branchText(detached),'Detached HEAD');
});

test('ownership chains list known links in order and skip absent ones',()=>{
 assert.deepEqual(chainLinks({specificationId:'spec-a',taskId:'TASK-1',acceptedResultId:'acc-1',source:'execution-binding'}).map(l=>l.kind),['Specification','Task','Accepted result']);
 const chains=(branch:string)=>{const a=item(branch).attribution;return a.state==='known'?a.value.length:-1;};
 assert.equal(chains('work/perspectives-catalog'),1);
 assert.equal(chains('work/contract-repairs-core'),2);
 assert.equal(chains('codex/wor96-bound-replay'),-1);
});

test('ages are relative to the observation instant',()=>{
 assert.equal(ageText('2026-10-26T09:30:00Z','2026-10-26T10:00:00Z'),'30 min ago');
 assert.equal(ageText('2026-10-25T10:00:00Z','2026-10-26T10:00:00Z'),'24 h ago');
 assert.equal(ageText('2026-10-20T10:00:00Z','2026-10-26T10:00:00Z'),'6 d ago');
 assert.equal(ageText('not a date','2026-10-26T10:00:00Z'),'Age unavailable');
});

test('the lane layout is deterministic and keeps first parents on their lane',()=>{
 const a=laneLayout(fixtureCommits),b=laneLayout(fixtureCommits.map(c=>({...c})));
 assert.deepEqual(a,b);
 assert.equal(a.rows.length,fixtureCommits.length);
 const lane=(label:string)=>a.rows.find(r=>r.id===fakeSha(label))?.lane;
 assert.equal(lane('m10'),0);
 for(const label of ['m9','m8','m7','m6','m5','m4','m3','m2','m1'])assert.equal(lane(label),0,label);
 assert.notEqual(lane('p3'),0);assert.notEqual(lane('g2'),0);
 assert.ok(a.width>=2&&a.width<=5,'bounded width');
 const last=a.rows.at(-1);assert.ok(last);assert.deepEqual(last.after,[]);
});

test('fixture variants cover a release branch and the overview sample rows',()=>{
 assert.ok(releaseDraft.mandatory.some(m=>m.role==='release'));
 const release=inventorySummary(releaseDraft);
 assert.ok(release.available);assert.equal(release.branches,7);assert.equal(release.checkouts,5);
 assert.ok(releaseDraft.items.some(i=>i.kind==='branch-only'&&i.branch.state==='known'&&i.branch.value==='release/2026.10'));
 assert.ok(primaryDraft.mandatory.every(m=>m.role==='default'));
 assert.equal(overviewSample.length,3);
 assert.ok(primaryDraft.items.some(i=>i.key===primaryDraft.selectedKey));
 assert.ok(primaryDraft.commits.some(c=>c.id===primaryDraft.selectedCommit));
});

test('the repository preview is mounted only in development builds',()=>{
 const main=readFileSync(new URL('../src/main.tsx',import.meta.url),'utf8');
 assert.match(main,/import\.meta\.env\.DEV&&location\.hash\.startsWith\('#\/preview\/repository'\)\)import\('\.\/preview\/RepositoryPreview\.tsx'\)/);
 const app=readFileSync(new URL('../src/App.tsx',import.meta.url),'utf8');
 assert.ok(!app.includes('fixtures'),'production App does not import development fixtures');
});
