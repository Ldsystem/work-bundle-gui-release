import test from 'node:test';
import assert from 'node:assert/strict';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {WorkspaceFleet} from '../src/components/dashboard/WorkspaceFleet.tsx';
import type {Workspace} from '../shared/contracts.ts';
import {copyValue,Copyable} from '../src/components/viz/Copy.tsx';
import DocumentMetadata from '../src/components/DocumentMetadata.tsx';

test('fleet copy controls target the complete workspace, specification and commit identities',()=>{
 const id='wb-complete-workspace-identity',commit='a'.repeat(40),spec='spec-complete-identity';
 const w={id,slug:'Readable workspace',available:true,metadata:{},repositories:[],specifications:[],artifacts:[],relationships:[],unresolved:[],timelines:[],notes:[],rules:[],counts:{specifications:1,notes:0,rules:0,credentials:null},specificationCounts:{active:1,archived:0,superseded:0,total:1},latestSpec:{id:spec,title:'Latest work',artifactType:'specification',data:{date_created:'2026-10-28'}},latestCommit:{id:commit,repositoryId:'gui',subject:'Keep full identity',date:'2026-10-28T00:00:00Z'},activity:[],credentials:{state:'unavailable',reason:'No index',entries:[]},diagnostics:[]} as unknown as Workspace;
 const html=renderToStaticMarkup(createElement(WorkspaceFleet,{workspaces:[w],endDay:'2026-10-28',onOpen:()=>{}}));
 for(const value of [id,spec,commit])assert.ok(html.includes('data-copy-value="'+value+'"'),'missing copy target '+value);
 assert.ok(html.includes('Open workspace'),'copy must retain navigation');
});

test('clipboard writes the exact raw value and reports unavailable or denied access as failure',async()=>{
 const values:string[]=[],raw='member/path with spaces/完整.ts';
 await copyValue(raw,{writeText:async value=>{values.push(value)}});assert.deepEqual(values,[raw]);
 await assert.rejects(()=>copyValue(raw,undefined),/Clipboard unavailable/);
 await assert.rejects(()=>copyValue(raw,{writeText:async()=>{throw new Error('permission denied')}}),/permission denied/);
 const html=renderToStaticMarkup(createElement(Copyable,{value:'b'.repeat(40),text:'bbbbbbbb',label:'Copy full commit ID'}));
 assert.match(html,/data-copy-value="b{40}"/);assert.match(html,/aria-label="Copy full commit ID"/);assert.match(html,/role="status"/);
});

test('metadata offers copy only for explicit identity/path fields and preserves plain prose',()=>{
 const html=renderToStaticMarkup(createElement(DocumentMetadata,{metadata:{id:'note-identity',description:'human prose',source_path:'member/file.ts'},raw:'id: note-identity'}));
 assert.ok(html.includes('data-copy-value="note-identity"'));assert.ok(html.includes('data-copy-value="member/file.ts"'));
 assert.ok(!html.includes('data-copy-value="human prose"'));
});

test('explicit metadata ID/path arrays retain raw copy targets through disclosure',()=>{
 const html=renderToStaticMarkup(createElement(DocumentMetadata,{metadata:{source_ids:['REQ-one','REQ-two'],file_paths:['member/full path.ts'],descriptions:['ordinary text']},raw:'source_ids: [REQ-one, REQ-two]'}));
 for(const value of ['REQ-one','REQ-two','member/full path.ts'])assert.ok(html.includes('data-copy-value="'+value+'"'),'missing explicit array copy target '+value);
 assert.ok(!html.includes('data-copy-value="ordinary text"'));
});
