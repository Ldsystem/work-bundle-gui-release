import {test} from 'node:test';
import assert from 'node:assert/strict';
import {layoutSemanticFlow} from '../src/semanticFlowLayout.ts';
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
