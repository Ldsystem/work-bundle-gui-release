import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import DocumentMetadata, {foldMetadata} from '../src/components/DocumentMetadata.tsx';
import {refreshControl} from '../src/refresh.tsx';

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
