import {test} from 'node:test';
import assert from 'node:assert/strict';
import {EDGE_LABEL_BOX, attachFlowBranches, layoutSemanticFlow, roundedOrthogonalPath} from '../src/semanticFlowLayout.ts';
import type {FlowBranchItem} from '../src/specFlowModel.ts';
import {semanticExample} from './fixtures/semantic-flows.ts';
import type {FlowProjection} from '../shared/semantic-flows.ts';

test('visible cyclic slice retains declared direction, conditions, self-loops and external endpoint identity',async()=>{
 const fixture=structuredClone(semanticExample.projections.model_children) as FlowProjection;
 fixture.relations.push({id:'return',source_id:'entity-validator',target_id:'entity-dispatch',kind:'flow',condition:'Retry'}, {id:'again',source_id:'entity-validator',target_id:'entity-validator',kind:'flow',label:'Recheck'});
 const before=JSON.stringify(fixture),layout=await layoutSemanticFlow(fixture);
 assert.equal(JSON.stringify(fixture),before,'layout cannot write geometry into source meaning');
 assert.equal(layout.nodes.length,3);assert.equal(layout.edges.length,3);
 const boundary=layout.nodes.find(n=>n.node.id==='entity-dispatch')!;assert.equal(boundary.node.boundary,true);
 for(const node of layout.nodes){assert.ok(Number.isFinite(node.x)&&Number.isFinite(node.y));assert.ok(node.x>=0&&node.y>=0);assert.ok(node.x+node.width<=layout.width+.01);}
 for(let i=0;i<layout.nodes.length;i++)for(const b of layout.nodes.slice(i+1)){const a=layout.nodes[i];assert.ok(a.x+a.width<=b.x||b.x+b.width<=a.x||a.y+a.height<=b.y||b.y+b.height<=a.y,'node boxes must not overlap');}
 for(const edge of layout.edges){assert.deepEqual(edge.relation,fixture.relations.find(r=>r.id===edge.relation.id));assert.ok(edge.paths.length&&edge.paths.every(path=>path.length>=2));}
});
test('layout refuses a missing endpoint instead of inventing a semantic entity',async()=>{
 await assert.rejects(()=>layoutSemanticFlow({nodes:[],relations:[{id:'bad',source_id:'a',target_id:'b',kind:'uses'}]}),/FLOW_LAYOUT_UNAVAILABLE/);
});
test('linear multi-step chain wraps into compact serpentine rows with centered edge labels',async()=>{
 const nodes=Array.from({length:7},(_,i)=>({id:`n${i}`,title:`Node ${i}`,summary:`Summary ${i}`,repository_ids:[]}));
 const relations=Array.from({length:6},(_,i)=>({id:`r${i}`,source_id:`n${i}`,target_id:`n${i+1}`,kind:'flow' as const,label:i===0?'executes':'next'}));
 const attrs=new Map([['n1',{badges:[{key:'req',label:'2 reqs',tone:'blue' as const}]}],['n3',{badges:[{key:'dec',label:'1 dec',tone:'purple' as const}]}]]);
 const layout=await layoutSemanticFlow({nodes,relations},attrs);
 assert.equal(layout.nodes.length,7);
 assert.equal(layout.edges.length,6);
 assert.ok(layout.width<1200,`expected compact wrapped width < 1200, got ${layout.width}`);
 const rowTops=new Set(layout.nodes.map(n=>{const rowCenter=n.y+n.height/2;return Math.round(rowCenter);}));
 assert.equal(rowTops.size,3);
 for(let i=0;i<layout.nodes.length;i++)for(const b of layout.nodes.slice(i+1)){const a=layout.nodes[i];assert.ok(a.x+a.width<=b.x||b.x+b.width<=a.x||a.y+a.height<=b.y||b.y+b.height<=a.y,'wrapped node boxes must not overlap');}
 for(const edge of layout.edges){
  assert.equal(edge.paths.length,1);
  assert.equal(edge.paths[0].length,2);
  assert.ok(edge.label);
  const [p0,p1]=edge.paths[0];
  assert.ok(Math.abs(edge.label!.x+EDGE_LABEL_BOX.width/2-(p0.x+p1.x)/2)<0.01);
  assert.ok(Math.abs(edge.label!.y+EDGE_LABEL_BOX.height/2-(p0.y+p1.y)/2)<0.01);
 }
});
test('roundedOrthogonalPath emits straight 2-point segments and quadratic corners for multi-bend orthogonal lines',()=>{
 assert.equal(roundedOrthogonalPath([]),'');
 assert.equal(roundedOrthogonalPath([{x:10,y:20}]),'M 10,20');
 assert.equal(roundedOrthogonalPath([{x:0,y:0},{x:80,y:0}]),'M 0,0 L 80,0');
 const bent=roundedOrthogonalPath([{x:0,y:0},{x:50,y:0},{x:50,y:40},{x:100,y:40}],10);
 assert.match(bent,/^M 0,0 L 40,0 Q 50,0 50,10 L 50,30 Q 50,40 60,40 L 100,40$/);
});
test('attachFlowBranches returns empty branches on empty map and anchors multi-parent columns without overlap',async()=>{
 const baseNodes=Array.from({length:3},(_,i)=>({id:`s${i}`,title:`Stage ${i}`,summary:`Summary ${i}`,repository_ids:[]}));
 const baseRels=Array.from({length:2},(_,i)=>({id:`e${i}`,source_id:`s${i}`,target_id:`s${i+1}`,kind:'flow' as const,label:'next'}));
 const baseLayout=await layoutSemanticFlow({nodes:baseNodes,relations:baseRels});
 const empty=attachFlowBranches(baseLayout,new Map());
 assert.equal(empty.branches.length,0);
 assert.equal(empty.branchEdges.length,0);

 const branchMap=new Map<string,FlowBranchItem[]>([
  ['s0',[
   {id:'s0::reqs::0',parentNodeId:'s0',badgeKey:'reqs',tone:'blue',kindLabel:'Requirement',code:'REQ-1',title:'Enforce idempotency',summary:''},
   {id:'s0::decs::0',parentNodeId:'s0',badgeKey:'decs',tone:'purple',kindLabel:'Decision',code:'DEC-1',title:'Use Redis lock',summary:'Avoid duplicate dispatches during retries'},
  ]],
  ['s2',[
   {id:'s2::auth::0',parentNodeId:'s2',badgeKey:'auth',tone:'cyan',kindLabel:'Authority',code:'AUTH-1',title:'Must validate schema before persistence',summary:'src/schema.ts'},
  ]],
 ]);
 const withBranches=attachFlowBranches(baseLayout,branchMap);
 assert.equal(withBranches.branches.length,3);
 assert.equal(withBranches.branchEdges.length,3);
 const allBoxes=[...withBranches.nodes,...withBranches.branches];
 for(const branch of withBranches.branches){
  const parent=withBranches.nodes.find(n=>n.node.id===branch.item.parentNodeId)!;
  assert.ok(branch.x>parent.x&&branch.x+branch.width<=parent.x+parent.width);
  assert.ok(branch.y>parent.y+parent.height);
 }
 for(let i=0;i<allBoxes.length;i++)for(const b of allBoxes.slice(i+1)){const a=allBoxes[i];assert.ok(a.x+a.width<=b.x||b.x+b.width<=a.x||a.y+a.height<=b.y||b.y+b.height<=a.y,'primary and branch boxes must not overlap');}
});
test('attachFlowBranches shifts lower serpentine rows, detours around expanded turn-source branches, and expands active card height',async()=>{
 const nodes=Array.from({length:7},(_,i)=>({id:`n${i}`,title:`Node ${i}`,summary:`Summary ${i}`,repository_ids:[]}));
 const relations=Array.from({length:6},(_,i)=>({id:`r${i}`,source_id:`n${i}`,target_id:`n${i+1}`,kind:'flow' as const,label:i===2?'turn':'next'}));
 const layout=await layoutSemanticFlow({nodes,relations});
 const longTitle='A'.repeat(160);
 const longSummary='B'.repeat(140);
 const branchMap=new Map<string,FlowBranchItem[]>([
  ['n2',[
   {id:'n2::reqs::0',parentNodeId:'n2',badgeKey:'reqs',tone:'blue',kindLabel:'Requirement',code:'REQ-2',title:longTitle,summary:longSummary},
   {id:'n2::gaps::0',parentNodeId:'n2',badgeKey:'gaps',tone:'amber',kindLabel:'Behavior gap',code:'GAP-1',title:'Handle timeout path',summary:''},
  ]],
 ]);
 const collapsed=attachFlowBranches(layout,branchMap);
 const expanded=attachFlowBranches(layout,branchMap,'n2::reqs::0');
 const n2=expanded.nodes.find(n=>n.node.id==='n2')!;
 const n3=expanded.nodes.find(n=>n.node.id==='n3')!;
 const baseN3=layout.nodes.find(n=>n.node.id==='n3')!;
 assert.ok(n3.y>baseN3.y,'row 1 nodes should shift downward below row 0 branches');
 const bCollapsed=collapsed.branches.find(b=>b.item.id==='n2::reqs::0')!;
 const bExpanded=expanded.branches.find(b=>b.item.id==='n2::reqs::0')!;
 assert.ok(bExpanded.expanded);
 assert.ok(bExpanded.height>bCollapsed.height);
 const turnEdge=expanded.edges.find(e=>e.relation.id==='r2')!;
 assert.ok(turnEdge.paths[0].length===5,'turn edge from n2 with branches detours around right side of n2');
 assert.ok(turnEdge.paths[0][1].x>n2.x+n2.width);
 const allBoxes=[...expanded.nodes,...expanded.branches];
 for(let i=0;i<allBoxes.length;i++)for(const b of allBoxes.slice(i+1)){const a=allBoxes[i];assert.ok(a.x+a.width<=b.x||b.x+b.width<=a.x||a.y+a.height<=b.y||b.y+b.height<=a.y,'expanded serpentine boxes must not overlap');}
});
