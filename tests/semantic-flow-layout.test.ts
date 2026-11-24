import {test} from 'node:test';
import assert from 'node:assert/strict';
import {EDGE_LABEL_BOX, layoutSemanticFlow, roundedOrthogonalPath} from '../src/semanticFlowLayout.ts';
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
