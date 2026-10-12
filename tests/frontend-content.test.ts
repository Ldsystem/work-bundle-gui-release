import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {AdmittedMarkdown} from '../src/components/ReadOnlyViewer.tsx';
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
