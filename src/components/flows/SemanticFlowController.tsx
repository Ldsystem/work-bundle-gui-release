import {useEffect,useRef,useState} from 'react';
import {ChevronRight,RefreshCw} from 'lucide-react';
import type {Artifact,Observation} from '../../../shared/contracts.ts';
import type {FlowData,FlowProjection,FlowQuery,FlowReference,FlowView} from '../../../shared/semantic-flows.ts';
import {encodeSelection} from '../../../shared/navigation.ts';
import type {Selection} from '../../state.ts';
import {api} from '../../api.ts';
import {FlowReadSlot,FlowTaskIndex,mergeFlowPage} from '../../semanticFlowState.ts';
import type {ViewerTarget} from '../ReadOnlyViewer.tsx';
import {SemanticFlow} from './SemanticFlow.tsx';
import {SemanticFlowDetail} from './SemanticFlowDetail.tsx';

interface Props {workspaceId:string;selection:Selection;navigate:(patch:Partial<Selection>)=>void;onRead:(target:ViewerTarget)=>void;refresh?:string;specification?:Artifact;embedded?:boolean;read?:(query:FlowQuery,signal:AbortSignal)=>Promise<Observation<FlowData>>}
export default function SemanticFlowController({workspaceId,selection:s,navigate,onRead,refresh='',specification,embedded=false,read=api.flow}:Props){
 const view:FlowView=specification?s.flowView:'model',sourceId=specification?.id??s.modelId;
 const sourceKey=JSON.stringify([workspaceId,specification?.id??'',s.modelId]),scopeKey=JSON.stringify([sourceKey,view]);
 const [models,setModels]=useState<NonNullable<FlowData['models']>>([]),[catalogState,setCatalogState]=useState<'loading'|'ready'|'unavailable'>('loading');
 const [graph,setGraph]=useState<FlowProjection|null>(null),[detail,setDetail]=useState<FlowProjection|null>(null),[references,setReferences]=useState<FlowReference[]>([]),[taskReferences,setTaskReferences]=useState<FlowReference[]>([]);
 const [busy,setBusy]=useState(false),[detailBusy,setDetailBusy]=useState(false),[following,setFollowing]=useState(false),[error,setError]=useState(''),[detailError,setDetailError]=useState(''),[retry,setRetry]=useState(0),[highlight,setHighlight]=useState<{nodeId:string;outputId:string}>();
 const [catalogSlot]=useState(()=>new FlowReadSlot()),[graphSlot]=useState(()=>new FlowReadSlot()),[detailSlot]=useState(()=>new FlowReadSlot()),[followSlot]=useState(()=>new FlowReadSlot()),[tasks]=useState(()=>new FlowTaskIndex());
 const trails=useRef(new Map<string,string>()),currentScope=useRef(scopeKey),currentNode=useRef(s.nodeId);currentScope.current=scopeKey;currentNode.current=s.nodeId;
 const query=(operation:FlowQuery['operation'],nodeId?:string):FlowQuery=>({workspaceId,sourceKind:specification?'specification':'semantic-model',...(sourceId?{sourceId}:{}),view,operation,...(nodeId?{nodeId}:{}),limit:40});
 useEffect(()=>{setGraph(null);setDetail(null);setReferences([]);setError('');setDetailError('');return ()=>{graphSlot.cancel();detailSlot.cancel();followSlot.cancel()};},[scopeKey]);
 useEffect(()=>{tasks.reset('');setTaskReferences([]);setHighlight(undefined);trails.current.clear();},[sourceKey,refresh,retry]);
 useEffect(()=>{
  if(specification){setCatalogState('ready');return;}
  const request=catalogSlot.begin();setCatalogState('loading');
  read({workspaceId,sourceKind:'semantic-model',view:'model',operation:'list'},request.signal).then(result=>{if(!request.current())return;setModels(result.data.models??[]);setCatalogState(result.state==='unavailable'?'unavailable':'ready');}).catch(()=>{if(request.current())setCatalogState('unavailable')});return ()=>catalogSlot.cancel();
 },[workspaceId,!!specification,refresh,retry,read]);
 useEffect(()=>{
  if(!specification&&!sourceId){setBusy(false);return;}
  const request=graphSlot.begin();setBusy(true);setError('');
  read(query(s.flowParentId?'children':'roots',s.flowParentId||undefined),request.signal).then(result=>{
   if(!request.current())return;const p=result.data.projection;if(!p)throw Error();setGraph(p);tasks.ingest(p);if(p.task_map)setTaskReferences(result.data.references?.filter(r=>r.role==='task')??[]);
  }).catch(()=>{if(request.current())setError('The flow could not be read. Retry this view.')}).finally(()=>{if(request.current())setBusy(false)});
  return ()=>graphSlot.cancel();
 },[scopeKey,s.flowParentId,refresh,retry,read]);
 useEffect(()=>{
  followSlot.cancel();setFollowing(false);
  if(!s.nodeId||!sourceId){detailSlot.cancel();setDetail(null);setReferences([]);setDetailBusy(false);return;}
  const request=detailSlot.begin();setDetailBusy(true);setDetailError('');
  read(query('detail',s.nodeId),request.signal).then(result=>{if(!request.current())return;const p=result.data.projection;if(!p?.selected_detail)throw Error();tasks.ingest(p);setDetail(p);setReferences(result.data.references??[]);trails.current.set(p.selected_detail.id,p.selected_detail.title);}).catch(()=>{if(request.current()){setDetail(null);setDetailError('Selected node details are unavailable.')}}).finally(()=>{if(request.current())setDetailBusy(false)});
  return ()=>detailSlot.cancel();
 },[scopeKey,s.nodeId,refresh,retry,read]);
 useEffect(()=>()=>catalogSlot.cancel(),[]);
 const choose=(id:string)=>{setHighlight(undefined);navigate({nodeId:id});};
 const browse=(id:string)=>{const node=graph?.nodes.find(n=>n.id===id)??detail?.selected_detail;if(node)trails.current.set(id,node.title);navigate({flowParentId:id,nodeId:''});};
 const changeView=(next:FlowView,id='')=>{if(next!=='model')navigate({flowView:next,nodeId:id,flowParentId:''});};
 const entity=(modelId:string,nodeId:string)=>navigate({operation:'flows',modelId,nodeId,flowParentId:''});
 const follow=async(id:string)=>{
  if(!s.nodeId)return;const request=followSlot.begin(),scope=scopeKey,node=s.nodeId;setFollowing(true);setDetailError('');
  try{const result=await read({...query('reference',s.nodeId),referenceId:id},request.signal);if(!request.current()||currentScope.current!==scope||currentNode.current!==node)return;
   if(result.data.destination){const dest=result.data.destination;if(dest.outputId)setHighlight({nodeId:dest.nodeId,outputId:dest.outputId});if(dest.view==='model')navigate({nodeId:dest.nodeId,flowParentId:''});else changeView(dest.view,dest.nodeId);}
   else{const link=result.data.reference;if(!link||link.reason||!link.contentRef&&!link.recordKey)throw Error();if(link.recordKey)window.location.hash=encodeSelection({workspaceId,recordKey:link.recordKey});else onRead({ref:link.contentRef!,label:link.label,type:'artifact',scope:'workspace',workspaceId});}
  }catch{if(request.current())setDetailError('This reference is unavailable in the current workspace.');}finally{if(request.current())setFollowing(false)}
 };
 const more=async()=>{if(!graph?.next_cursor)return;const request=graphSlot.begin();setBusy(true);setError('');try{const result=await read({...query(graph.scope.operation,graph.scope.node_id),cursor:graph.next_cursor},request.signal);if(!request.current())return;if(!result.data.projection)throw Error();const next=mergeFlowPage(graph,result.data.projection);setGraph(next);tasks.ingest(next);setTaskReferences(old=>[...new Map([...old,...result.data.references?.filter(r=>r.role==='task')??[]].map(r=>[r.id,r])).values()]);}catch{if(request.current())setError('The flow changed or its next page is unavailable. Reload this view.');}finally{if(request.current())setBusy(false)}};
 const activeDetail=detail?.selected_detail?.id===s.nodeId&&detail.scope.workspace_id===workspaceId&&detail.scope.source_id===sourceId&&detail.scope.view===view?detail:null;
 const combinedReferences=[...new Map([...taskReferences,...references].map(r=>[r.id,r])).values()];
 const activeGraph=graph&&graph.scope.workspace_id===workspaceId&&graph.scope.source_id===sourceId&&graph.scope.view===view&&graph.scope.node_id===(s.flowParentId||undefined)?graph:null;
 return <section className={'semantic-flow-view'+(embedded?' is-embedded':'')} aria-label={specification?'Specification flows':'Workspace business flow'}>
  <header className="flow-heading">{!embedded&&<h1>Business flow</h1>}{specification?<div className="segmented" aria-label="Specification flow view"><button aria-pressed={view==='business'} onClick={()=>changeView('business')}>Business target</button><button aria-pressed={view==='implementation'} onClick={()=>changeView('implementation')}>Implementation approach</button></div>:<label>Authored model<select aria-label="Authored semantic model" value={s.modelId} disabled={catalogState==='loading'} onChange={e=>navigate({modelId:e.target.value,nodeId:'',flowParentId:''})}><option value="">Select a model</option>{models.map(m=><option key={m.id} value={m.id}>{m.title}</option>)}</select></label>}<button className="icon-button" aria-label="Reload flow" onClick={()=>setRetry(r=>r+1)}><RefreshCw size={16}/></button></header>
  {!specification&&!sourceId?<div className="flow-empty hud-panel"><h2>{catalogState==='loading'?'Loading authored models…':catalogState==='unavailable'?'Authored models are unavailable':models.length?'Choose an authored model':'No authored model is declared'}</h2>{catalogState==='ready'&&models.length>0&&<ul className="flow-model-list">{models.map(m=><li key={m.id}><button onClick={()=>navigate({modelId:m.id,nodeId:'',flowParentId:''})}><span className="grow"><strong>{m.title}</strong>{m.summary&&<span>{m.summary}</span>}</span><ChevronRight size={18}/></button></li>)}</ul>}</div>:<>
   <nav className="flow-breadcrumbs" aria-label="Flow level"><button onClick={()=>navigate({flowParentId:'',nodeId:''})}>All {view==='model'?'responsibilities':'targets'}</button>{s.flowParentId&&<><ChevronRight size={14}/><span>{trails.current.get(s.flowParentId)??s.flowParentId}</span><button className="link-button" onClick={()=>choose(s.flowParentId)}>Inspect</button></>}</nav>
   {activeGraph&&<div className="flow-basis"><span className={'badge tone-'+(activeGraph.basis.availability==='unavailable'?'amber':'cyan')}>{view==='model'?'Authored understanding':view==='business'?'Expected behavior':'Proposed approach'}</span><span>{activeGraph.basis.summary}</span><small>{activeGraph.basis.availability}{activeGraph.basis.revision?' · '+activeGraph.basis.revision:''}</small></div>}
   {error&&<p className="flow-message warning" role="alert">{error}</p>}
   <div className="flow-workbench"><div className="flow-graph-region" aria-busy={busy}>{activeGraph?<SemanticFlow projection={activeGraph} selectedId={s.nodeId} busy={busy} onSelect={choose} onBrowse={browse}/>:<div className="flow-loading skeleton" role="status">Loading flow…</div>}{activeGraph?.next_cursor&&<div className="panel-foot"><button disabled={busy} onClick={()=>void more()}>Load more nodes</button></div>}</div>
    <div className="flow-detail-region" aria-busy={detailBusy}>{detailError&&<p className="flow-message warning" role="alert">{detailError}</p>}{activeDetail?<SemanticFlowDetail projection={activeDetail} references={combinedReferences} tasks={tasks.forNode(s.nodeId)} busy={following||detailBusy} highlight={highlight} onFollow={id=>void follow(id)} onBrowse={browse} onSelect={choose} onView={changeView} onEntity={entity}/>:s.nodeId&&detailBusy?<div className="flow-detail-placeholder skeleton" role="status">Loading node details…</div>:!s.nodeId&&activeGraph?.nodes.length?<p className="flow-selection-hint muted">Select a node to inspect its responsibility, evidence, and related work.</p>:null}</div>
   </div>
  </>}
 </section>;
}
