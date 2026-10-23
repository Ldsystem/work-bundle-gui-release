import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {AdmittedMarkdown,AdmittedLinks} from '../src/components/ReadOnlyViewer.tsx';
import {evidenceLinks} from '../server/references.ts';
import {loadCatalog} from '../server/orchestration.ts';
import {artifact} from './fixtures.ts';
import {resolve} from 'node:path';
import {stringify} from 'yaml';
import type {ContentLink} from '../shared/contracts.ts';
import {parseMarkdownDocument} from '../src/markdown.ts';
import {formatTimestamp} from '../src/format.ts';

test('Markdown front matter is structured metadata and body keeps its own heading',()=>{
 const html=renderToStaticMarkup(createElement(AdmittedMarkdown,{content:{kind:'artifact',title:'Example',text:'---\nid: spec-one\nstatus: verified\nexecution_workspace:\n  isolation: existing\ntags: [one, two]\n---\n# Actual body\nBody text.'}}));
 assert.match(html,/<dl/);assert.match(html,/<dt>id<\/dt>/);assert.match(html,/spec-one/);assert.match(html,/<h1>Actual body<\/h1>/);assert.doesNotMatch(html,/<p>id: spec-one/);
});
test('malformed YAML remains readable, ordinary Markdown stays intact and metadata HTML is escaped',()=>{
 const source='---\r\nid: first\r\nid: duplicate\r\n---\r\n# Retained body';const document=parseMarkdownDocument(source);assert.ok(document.error);assert.equal(document.body,'# Retained body');assert.match(document.raw!,/id: duplicate/);
 assert.deepEqual(parseMarkdownDocument('# Plain\nText'),{body:'# Plain\nText',metadata:null});
 const html=renderToStaticMarkup(createElement(AdmittedMarkdown,{content:{kind:'note',title:'Example',text:'---\ntitle: "<script>danger</script>"\n---\n# Safe body'}}));assert.doesNotMatch(html,/<script>/);assert.match(html,/&lt;script&gt;/);
 const cycle=renderToStaticMarkup(createElement(AdmittedMarkdown,{content:{kind:'note',title:'Cycle',text:'---\na: &a\n  self: *a\n---\n# Body'}}));assert.match(cycle,/Original YAML/);assert.match(cycle,/<h1>Body<\/h1>/);
});
test('qualified instants follow locale and timezone, date-only values retain their calendar day',()=>{
 const value='2026-10-11T14:35:10.993383+00:00';assert.match(formatTimestamp(value,'en-GB','Asia/Shanghai'),/22:35:10/);assert.match(formatTimestamp(value,'en-GB','America/New_York'),/10:35:10/);assert.match(formatTimestamp(value,'zh-CN','Asia/Shanghai'),/2026年10月11日/);
 assert.equal(formatTimestamp('2026-10-11','en-GB','America/Los_Angeles'),'11 Oct 2026');assert.equal(formatTimestamp('2026-02-30','en-GB','UTC'),'2026-02-30');assert.equal(formatTimestamp('2026-10-11T14:35:10'),'2026-10-11T14:35:10');assert.equal(formatTimestamp('not a date'),'not a date');assert.equal(formatTimestamp(null),'Unavailable');
});

test('typed producer links render canonical evidence and follow only their supplied opaque destination',async()=>{
 const {catalog}=await loadCatalog(process.env.WB_GUI_TEST_TOOLKIT_ROOT??resolve('../work-bundle-main'));
 const targets=['one','two'].map((suffix,i)=>({...artifact('task','task-shared',{plan_id:'plan-'+suffix,phase_id:'phase-'+suffix}),path:'target/'+suffix,contentRef:String(i+1).repeat(32)}));
 const evidence=[...targets.map(t=>({type:'task',id:t.id,bindings:{plan:t.data.plan_id,phase:t.data.phase_id},relation:'validates'})),{type:'task',id:'task-shared',relation:'validates'}];
 const metadata={schema_version:2,id:'note-source',evidence},links=evidenceLinks(metadata,'wb-one',catalog,targets,[],targets.map(t=>({path:t.path,contentRef:t.contentRef})),[]);
 const content={kind:'note' as const,title:'Source',text:'---\n'+stringify(metadata)+'---\n# Source',links};
 const sourceHtml=renderToStaticMarkup(createElement(AdmittedMarkdown,{content}));assert.match(sourceHtml,/<dt>evidence<\/dt>/);assert.match(sourceHtml,/task-shared/);assert.doesNotMatch(sourceHtml,/<button/);assert.doesNotMatch(sourceHtml,/target\/one/);
 const followed:ContentLink[]=[],panel=AdmittedLinks({links,busy:false,onFollow:link=>followed.push(link)}),html=renderToStaticMarkup(panel);
 assert.match(html,/task:task-shared/);assert.match(html,/validates/);assert.match(html,/plan=plan-one/);assert.match(html,/Invalid or incomplete evidence namespace/);
 const buttons:any[]=[];const walk=(node:any)=>{if(!node||typeof node!=='object')return;if(Array.isArray(node)){node.forEach(walk);return}if(node.type==='button')buttons.push(node);walk(node.props?.children)};walk(panel);
 assert.equal(buttons.length,2,'missing namespace has no opening action');buttons[1].props.onClick();buttons[0].props.onClick();assert.deepEqual(followed.map(l=>l.contentRef),[targets[1].contentRef,targets[0].contentRef]);assert.ok(followed.every(l=>l.workspaceId==='wb-one'));
 const busyButtons:any[]=[];const busy=AdmittedLinks({links,busy:true,onFollow:()=>{throw new Error('unexpected')}});const find=(node:any)=>{if(!node||typeof node!=='object')return;if(Array.isArray(node)){node.forEach(find);return}if(node.type==='button')busyButtons.push(node);find(node.props?.children)};find(busy);assert.ok(busyButtons.every(button=>button.props.disabled));
});

test('planning content projection renders safe description Markdown with separate exact metadata',()=>{
 const html=renderToStaticMarkup(createElement(AdmittedMarkdown,{content:{kind:'artifact',title:'Agenda source',path:'agenda.agenda.yaml',text:'artifact_type: agenda\ndescription: wrong raw fallback',description:'## Literal planning description\n\n**Readable** <script>bad()</script> [blocked](javascript:alert(1))',metadata:{id:'agenda-native',status:'open',description:'## Literal planning description'}}}));
 assert.match(html,/<h2>Literal planning description<\/h2>/);
 assert.match(html,/<strong>Readable<\/strong>/);
 assert.match(html,/<dt>id<\/dt>/);assert.match(html,/agenda-native/);
 assert.doesNotMatch(html,/<script|href="javascript:/);
 assert.doesNotMatch(html.slice(html.indexOf('<article')),/wrong raw fallback/);
 assert.match(html,/Original YAML/);
});
