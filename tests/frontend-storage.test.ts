import {test} from 'node:test';import assert from 'node:assert/strict';
import {createElement} from 'react';import {renderToStaticMarkup} from 'react-dom/server';
import StoragePanel,{StorageReading,formatBytes} from '../src/components/StoragePanel.tsx';
import {Overview} from '../src/components/workspace/Overview.tsx';
import {STORAGE_CATEGORIES,type StorageUsage} from '../shared/storage.ts';
import type {Workspace} from '../shared/contracts.ts';

const usage:StorageUsage={workspaceId:'wb-a',state:'available',totalBytes:1024,categories:STORAGE_CATEGORIES.map((c,i)=>({id:c.id,bytes:i===0?1024:0})),files:1,skippedEntries:0,limits:[],measuredAt:'2026-10-30T12:00:00Z'};
test('storage reserves its initial read without a redundant button and separates partial, empty and unavailable',()=>{
 const initial=renderToStaticMarkup(createElement(StoragePanel,{workspaceId:'wb-a',refresh:'first'}));
 assert.match(initial,/Measuring file sizes/);assert.doesNotMatch(initial,/Measure usage|Measure again|<button|Workspace metadata|Total file size/);
 const complete=renderToStaticMarkup(createElement(StorageReading,{usage}));assert.match(complete,/1 KiB/);assert.match(complete,/Observed file bytes by category/);assert.match(complete,/Orchestration records/);
 const partial=renderToStaticMarkup(createElement(StorageReading,{usage:{...usage,state:'partial',limits:['entry-limit'],skippedEntries:2}}));assert.match(partial,/Measured so far/);assert.match(partial,/≥ 1 KiB/);assert.match(partial,/Not observed/);assert.match(partial,/lower bounds/);
 const unavailable=renderToStaticMarkup(createElement(StorageReading,{usage:{...usage,state:'unavailable',totalBytes:null,categories:[]}}));assert.match(unavailable,/Storage unavailable/);assert.doesNotMatch(unavailable,/0 B|<strong/);
 assert.equal(formatBytes(0),'0 B');assert.equal(formatBytes(1024**3),'1 GiB');assert.equal(formatBytes(1076,true),'1 KiB','lower bounds round down, never above measured bytes');
 const rounded=renderToStaticMarkup(createElement(StorageReading,{usage:{...usage,state:'partial',totalBytes:1076,categories:[{id:'notes',bytes:1076}]}}));assert.doesNotMatch(rounded,/≥ 1\.1 KiB/);
 const stale=renderToStaticMarkup(createElement(StorageReading,{usage,stale:true}));assert.match(stale,/Refresh failed · last measured/);assert.match(stale,/1 KiB/);assert.equal((stale.match(/class="storage-stamp/g)??[]).length,1,'failure uses the reserved timestamp region');
});
test('Overview retains the detailed workspace metadata and structured configuration disclosure without raw JSON',()=>{
 const workspace={id:'wb-a',slug:'Selected workspace',available:true,metadata:{metadata_version:4,workspace:{mode:'multi-repository'},industry:'test',__digest:'hidden-digest'},repositories:[],rules:[],counts:{specifications:0,notes:0,rules:0,credentials:null},specificationCounts:null,credentials:{state:'unavailable',entries:[]},diagnostics:[]} as unknown as Workspace;
 const html=renderToStaticMarkup(createElement(Overview,{workspace,navigate:()=>undefined}));
 assert.match(html,/Workspace metadata/);
 assert.match(html,/Workspace configuration metadata/);
 assert.match(html,/Copy workspace ID/);
 assert.match(html,/multi-repository/);
 assert.doesNotMatch(html,/<pre\b/i,'WorkspaceMetadata must render structured tiles instead of raw JSON <pre>');
 assert.doesNotMatch(html,/\{&quot;|{"|__digest|hidden-digest/);
});
