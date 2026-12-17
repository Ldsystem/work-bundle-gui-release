import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import DocumentMetadata, {foldMetadata} from '../src/components/DocumentMetadata.tsx';
import {refreshControl,readLivePreference} from '../src/refresh.tsx';
import {clampOffset} from '../src/components/viewerDrag.ts';
import {LiveIndicator,ScopedPresentationBadge} from '../src/App.tsx';

test('front matter shows the first two top-level rows in document order and folds the rest',()=>{
 const metadata={artifact_type:'outline',boundaries:['a'],completion:{done:true},id:'x'};
 const {shown,folded}=foldMetadata(metadata);
 assert.deepEqual(shown.map(([key])=>key),['artifact_type','boundaries']);
 assert.deepEqual(folded.map(([key])=>key),['completion','id']);
 assert.deepEqual(foldMetadata({id:'only'}),{shown:[['id','only']],folded:[]});
 assert.deepEqual(foldMetadata(null),{shown:[],folded:[]});
});

test('folded rows and the original YAML live in one collapsed disclosure; errors stay expanded',()=>{
 const html=renderToStaticMarkup(createElement(DocumentMetadata,{metadata:{a:1,b:2,c:3},raw:'a: 1\nb: 2\nc: 3'}));
 const more=html.indexOf('<details class="metadata-more">');
 assert.ok(more>html.indexOf('<dt>b</dt>'),'preview rows precede the disclosure');
 assert.ok(html.indexOf('<dt>c</dt>')>more&&html.indexOf('Original YAML')>more,'remaining rows and YAML are folded');
 assert.match(html,/<summary>Show all 3 fields<span aria-hidden="true"> ▾<\/span><\/summary>/);
 const broken=renderToStaticMarkup(createElement(DocumentMetadata,{metadata:null,raw:'a: [',error:'Front matter is not valid YAML.'}));
 assert.match(broken,/role="alert"/);assert.match(broken,/<details open="">/);assert.doesNotMatch(broken,/metadata-more/);
});

test('refresh icon is a trigger only in manual mode and spins only while a load is in flight',()=>{
 assert.deepEqual(refreshControl({live:false,inFlight:false}),{trigger:true,spinning:false,label:'Refresh now',title:'Refresh now'});
 assert.deepEqual(refreshControl({live:false,inFlight:true}),{trigger:true,spinning:true,label:'Loading…',title:'Loading…'});
 assert.deepEqual(refreshControl({live:true,inFlight:false}),{trigger:false,spinning:false,label:'Live loading is on',title:'Live loading is on'});
 assert.deepEqual(refreshControl({live:true,inFlight:true}),{trigger:false,spinning:true,label:'Loading…',title:'Live loading is on'});
});

test('event-driven Live refresh is enabled by default and respects explicit Paused override',()=>{
 assert.equal(readLivePreference({getItem:()=>null}),true);
 assert.equal(readLivePreference({getItem:()=>'true'}),true);
 assert.equal(readLivePreference({getItem:()=>'false'}),false);
 assert.equal(readLivePreference({getItem:()=>{throw new Error('storage blocked')}}),true);
});

test('dragged viewers keep their header on screen with at least 64px reachable horizontally',()=>{
 const base={left:1356,top:90,width:760,height:1200},viewport={width:2136,height:1300};
 assert.deepEqual(clampOffset({x:-700,y:60},base,viewport),{x:-700,y:60});
 assert.deepEqual(clampOffset({x:-5000,y:-5000},base,viewport),{x:64-1356-760,y:-90});
 assert.deepEqual(clampOffset({x:5000,y:5000},base,viewport),{x:2136-64-1356,y:1300-20-200-90});
});

test('dragging down and resizing reserve the viewer minimum height and bottom margin',()=>{
 const base={left:500,top:90,width:760,height:610};
 assert.equal(clampOffset({x:0,y:1000},base,{width:1280,height:720}).y,410);
 assert.equal(clampOffset({x:0,y:410},{...base,height:210},{width:1280,height:320}).y,10);
 assert.equal(clampOffset({x:0,y:410},{...base,height:70},{width:1280,height:180}).y,0,'small viewports use the available viewer height');
});

test('long front-matter strings fold individually, including nested values, while short values stay inline',()=>{
 const long='Long description '.repeat(30)+'<script>unsafe</script>';
 const html=renderToStaticMarkup(createElement(DocumentMetadata,{metadata:{purpose:long,context:{description:long},short:'Concise value'},raw:'purpose: retained original'}));
 assert.equal((html.match(/class="metadata-long-value"/g)??[]).length,2);
 assert.doesNotMatch(html,/<details class="metadata-long-value" open/);
 assert.equal((html.match(/<summary>Show full value<\/summary>/g)??[]).length,2,'each disclosure has one concise trigger with no duplicated preview');
 assert.ok(html.includes(long.replace('<script>','&lt;script&gt;').replace('</script>','&lt;/script&gt;')),'full escaped text remains available on expansion');
 assert.doesNotMatch(html,/<script>/);
 assert.match(html,/<dd><span title="Concise value">Concise value<\/span><\/dd>/);
 const boundary=renderToStaticMarkup(createElement(DocumentMetadata,{metadata:{short:'x'.repeat(240),long:'x'.repeat(241)},raw:'boundary'}));
 assert.equal((boundary.match(/class="metadata-long-value"/g)??[]).length,1);
});

test('LiveIndicator wraps its toggle button inside an inner div under badge-details so padding stays clipped when collapsed',()=>{
 const html=renderToStaticMarkup(createElement(LiveIndicator,{
  capturedAt:'2026-12-17T03:00:00Z',
  failed:false,
  live:true,
  inFlight:false,
  toggle:()=>{},
  refresh:()=>{},
 }));
 assert.match(html,/class="header-badge live-indicator is-live[^"]*"/);
 assert.match(html,/<button type="button" class="badge-icon live-refresh[^"]*"/);
 assert.match(html,/<div class="badge-details"><div><button type="button" class="live-toggle"/);
});

test('ScopedPresentationBadge renders with explicit styling decoupled from collapsible badge-details',()=>{
 const html=renderToStaticMarkup(createElement(ScopedPresentationBadge,{onSignIn:()=>{}}));
 assert.match(html,/class="scoped-presentation-badge"/);
 assert.doesNotMatch(html,/\bheader-badge\b/);
 assert.doesNotMatch(html,/\bbadge-details\b/);
 assert.match(html,/Scoped Presentation · Sign in for Full Console/);
});
