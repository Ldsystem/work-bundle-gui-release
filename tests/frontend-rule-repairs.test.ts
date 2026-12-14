import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {RulePanel} from '../src/components/dashboard/RulePanel.tsx';
import type {Rule,Workspace} from '../shared/contracts.ts';

const rule=(id:string,scope:Rule['scope'],workspaceId?:string,enforcement='mandatory'):Rule=>({id,scope,workspaceId,path:'rules/'+id+'.md',status:null,appliesWhen:[],metadata:{enforcement,load:'always'},diagnostics:[]});
const workspaces=[{id:'wb-a',slug:'slug-a',metadata:{workspace:{name:'Alpha workspace'}}},{id:'wb-b',slug:'Beta workspace',metadata:{}}] as Workspace[];
const rules=[rule('shared','toolkit'),rule('global','global'),rule('alpha','workspace','wb-a'),rule('beta','workspace','wb-b')];
test('rule scope and readable workspace labels are separate named filter buttons',()=>{
 const props={rules,workspaces,onRead:()=>{}};
 const html=renderToStaticMarkup(createElement(RulePanel,props));
 assert.match(html,/aria-label="Filter scope: Workspace"/);
 assert.match(html,/aria-label="Filter workspace: Alpha workspace"/);
 assert.match(html,/aria-label="Filter workspace: Beta workspace"/);
 assert.doesNotMatch(html,/>wb-a<|>wb-b</);
});

import {RuleCatalog,type RuleFilters} from '../src/components/dashboard/RulePanel.tsx';
import {Copyable} from '../src/components/viz/Copy.tsx';
import {RulesView} from '../src/components/workspace/RulesView.tsx';
import Dashboard from '../src/components/dashboard/Dashboard.tsx';
import type {Snapshot} from '../shared/contracts.ts';

type ElementNode={type:unknown;props:Record<string,any>};
function nodes(tree:unknown):ElementNode[]{
 const result:ElementNode[]=[];
 function walk(value:unknown):void{
  if(Array.isArray(value)){value.forEach(walk);return}
  if(!value||typeof value!=='object'||!('props' in value))return;
  const node=value as ElementNode;result.push(node);walk(node.props.children);walk(node.props.aside);
 }
 walk(tree);return result;
}
function harness(initial:RuleFilters={}){
 let filters=initial,currentRules=rules;
 const render=()=>RuleCatalog({rules:currentRules,workspaces,onRead:()=>{},filters,onFiltersChange:next=>{filters=next}});
 const click=(label:string)=>{const button=nodes(render()).find(n=>n.type==='button'&&(n.props['aria-label']===label||n.props.children===label));assert.ok(button,'Missing button '+label);button.props.onClick()};
 return {render,click,filters:()=>filters,setRules:(value:Rule[])=>{currentRules=value},rows:()=>nodes(render()).filter(n=>n.props.className==='catalog-row').map(row=>nodes(row).find(n=>n.type===Copyable)!.props.value),html:()=>renderToStaticMarkup(render())};
}
test('native label actions intersect scope and workspace; each header chip clears only its own field',()=>{
 const view=harness();
 view.click('Filter scope: Workspace');assert.deepEqual(view.rows(),['alpha','beta']);assert.deepEqual(view.filters(),{scope:'workspace'});
 assert.match(view.html(),/>2 rules</);assert.match(view.html(),/Workspace rules by enforcement: Mandatory 2/);
 view.click('Filter workspace: Alpha workspace');assert.deepEqual(view.rows(),['alpha']);assert.deepEqual(view.filters(),{scope:'workspace',workspaceId:'wb-a'});
 assert.match(view.html(),/>1 rules</);assert.match(view.html(),/Workspace rules by enforcement: Mandatory 1/);assert.doesNotMatch(view.html(),/Toolkit rules by enforcement: Mandatory 1/);
 view.click('Clear scope filter: Workspace');assert.deepEqual(view.rows(),['alpha']);assert.equal(view.filters().workspaceId,'wb-a');assert.equal(view.filters().scope,undefined);
 view.click('Clear workspace filter: Alpha workspace');assert.deepEqual(view.rows(),['shared','global','alpha','beta']);assert.equal(view.filters().workspaceId,undefined);
});
test('combined incompatible filters and refreshed empty results offer a working clear action',()=>{
 const view=harness({scope:'global',workspaceId:'wb-a'});assert.deepEqual(view.rows(),[]);assert.match(view.html(),/No rules match these filters/);assert.match(view.html(),/>0 rules</);
 view.click('Clear filters');assert.deepEqual(view.rows(),['shared','global','alpha','beta']);
 view.click('Filter workspace: Alpha workspace');view.setRules(rules.filter(r=>r.id!=='alpha'));assert.deepEqual(view.rows(),[]);
 view.click('Clear filters');assert.deepEqual(view.rows(),['shared','global','beta']);
});
test('workspace names remain labels while duplicate names retain distinct filtering identities',()=>{
 let chosen:RuleFilters={};
 const sameNames=workspaces.map(w=>({...w,slug:'Same workspace',metadata:{}}));
 const tree=RuleCatalog({rules,workspaces:sameNames,onRead:()=>{},filters:{},onFiltersChange:next=>{chosen=next}});
 const buttons=nodes(tree).filter(n=>n.props['aria-label']==='Filter workspace: Same workspace');assert.equal(buttons.length,2);
 buttons[1].props.onClick();assert.equal(chosen.workspaceId,'wb-b');
 const filtered=RuleCatalog({rules,workspaces:sameNames,onRead:()=>{},filters:chosen,onFiltersChange:()=>{}});
 const values=nodes(filtered).filter(n=>n.type===Copyable).map(n=>n.props.value);assert.deepEqual(values,['beta','rules/beta.md']);
});
test('copy targets retain complete rule ID and path independently of filter actions',()=>{
 const view=harness(),html=view.html();
 for(const item of rules){assert.ok(html.includes('data-copy-value="'+item.id+'"'));assert.ok(html.includes('data-copy-value="'+item.path+'"'))}
 for(const button of nodes(view.render()).filter(n=>n.type==='button'))assert.equal(nodes(button).some(n=>n.type===Copyable),false,'copy controls must never nest inside filter buttons');
});
test('Dashboard and Rules page provide the same RulePanel with observed workspace labels',()=>{
 const workspace={...workspaces[0],rules,counts:{specifications:0,notes:0,rules:4,credentials:null},diagnostics:[]} as Workspace;
 const workspacePanel=nodes(RulesView({workspace,onRead:()=>{}})).find(n=>n.type===RulePanel)!;assert.deepEqual(workspacePanel.props.workspaces,[workspace]);
 const snapshot={capturedAt:'2026-10-28T00:00:00Z',workspaces:[workspace],rules,contracts:{catalog:'test',families:[]},diagnostics:[]} as unknown as Snapshot;
 const dashboardPanel=nodes(Dashboard({snapshot,navigate:()=>{},onRead:()=>{}})).find(n=>n.type===RulePanel)!;assert.deepEqual(dashboardPanel.props.workspaces,[workspace]);
});
test('RulePanel keeps canonical mandatory/advisory clean and flags legacy must/should rows with an amber badge and migration notice',()=>{
 const cleanRules=[rule('canon-m','toolkit',undefined,'mandatory'),rule('canon-a','global',undefined,'advisory')];
 const cleanHtml=renderToStaticMarkup(createElement(RulePanel,{rules:cleanRules,workspaces,onRead:()=>{}}));
 assert.match(cleanHtml,/Mandatory/);
 assert.match(cleanHtml,/Advisory/);
 assert.doesNotMatch(cleanHtml,/badge tone-amber">Legacy</);
 assert.doesNotMatch(cleanHtml,/migrate-rules/);

 const mixedRules=[
  rule('canon-m','toolkit',undefined,'mandatory'),
  rule('legacy-m','global',undefined,'must'),
  rule('legacy-s','workspace','wb-a','should'),
 ];
 const mixedHtml=renderToStaticMarkup(createElement(RulePanel,{rules:mixedRules,workspaces,onRead:()=>{}}));
 assert.match(mixedHtml,/Toolkit rules by enforcement: Mandatory 1, Advisory 0/);
 assert.match(mixedHtml,/Global user rules by enforcement: Mandatory 1, Advisory 0/);
 assert.match(mixedHtml,/Workspace rules by enforcement: Mandatory 0, Advisory 1/);
 assert.equal((mixedHtml.match(/badge tone-amber">Legacy</g)??[]).length,2,'exactly the two unmigrated legacy rows carry an amber Legacy badge');
 assert.match(mixedHtml,/2 rules use legacy enforcement/);
 assert.match(mixedHtml,/wb\.py migrate-rules/);

 // Filtering to a canonical-only scope hides the legacy notice
 const toolkitOnly=renderToStaticMarkup(RuleCatalog({rules:mixedRules,workspaces,onRead:()=>{},filters:{scope:'toolkit'},onFiltersChange:()=>{}}));
 assert.doesNotMatch(toolkitOnly,/badge tone-amber">Legacy</);
 assert.doesNotMatch(toolkitOnly,/migrate-rules/);
 // Legacy notice sits after .rules-list so scope/workspace filter changes never shift the list vertically
 const listIdx=mixedHtml.indexOf('data-testid="rules-list"');
 const noticeIdx=mixedHtml.indexOf('wb.py migrate-rules');
 assert.ok(listIdx>=0&&noticeIdx>listIdx,'legacy footer notice must appear after rules-list');
});

test('RulePanel renders structured applicability triggers, dependency chips, and tucked rule path with zero raw JSON <pre> dumps',()=>{
 const richRule:Rule={
  id:'structured-rule',
  scope:'toolkit',
  path:'rules/structured-rule.md',
  status:null,
  appliesWhen:['an agent edits frontend views','an agent updates table layouts'],
  metadata:{enforcement:'mandatory',load:'conditional',requires:['verification-evidence-before-claim','test-value'],owner_team:'gui',__digest:'internal-digest'},
  diagnostics:[],
 };
 const html=renderToStaticMarkup(createElement(RulePanel,{rules:[richRule],workspaces,onRead:()=>{}}));
 assert.doesNotMatch(html,/<pre\b/i,'RulePanel must not emit raw JSON <pre> dumps');
 assert.doesNotMatch(html,/\{&quot;|{"|__digest|internal-digest/);
 assert.match(html,/an agent edits frontend views/);
 assert.match(html,/an agent updates table layouts/);
 assert.match(html,/Dependencies/);
 assert.match(html,/verification-evidence-before-claim/);
 assert.match(html,/Owner team/);
 // rule.path copy target lives inside <details class="catalog-detail"> body rather than primary .catalog-main
 const mainEnd=html.indexOf('</div><div class="catalog-facts">');
 const detailStart=html.indexOf('<details class="catalog-detail">');
 const pathPos=html.indexOf('data-copy-value="rules/structured-rule.md"');
 assert.ok(mainEnd>=0&&detailStart>mainEnd&&pathPos>detailStart,'rule.path must be tucked inside catalog-detail body');
});
