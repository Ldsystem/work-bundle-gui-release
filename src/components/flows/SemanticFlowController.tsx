import {useEffect,useRef,useState} from 'react';
import {ChevronRight,RefreshCw} from 'lucide-react';
import type {Artifact,Observation} from '../../../shared/contracts.ts';
import type {FlowData,FlowProjection,FlowQuery,FlowView} from '../../../shared/semantic-flows.ts';
import {encodeSelection} from '../../../shared/navigation.ts';
import type {Selection} from '../../state.ts';
import {api} from '../../api.ts';
import {FlowReadSlot,mergeFlowPage,flowDiagnosticMessage,flowGenerationInvalid} from '../../semanticFlowState.ts';
import type {ViewerTarget} from '../ReadOnlyViewer.tsx';
import {Clip} from '../viz/Clip.tsx';
import {SemanticFlow} from './SemanticFlow.tsx';
import {SemanticFlowDetail} from './SemanticFlowDetail.tsx';

interface Props {workspaceId:string;selection:Selection;navigate:(patch:Partial<Selection>)=>void;onRead:(target:ViewerTarget)=>void;refresh?:string;specification?:Artifact;embedded?:boolean;read?:(query:FlowQuery,signal:AbortSignal)=>Promise<Observation<FlowData>>}
export default function SemanticFlowController({workspaceId,selection:s,navigate,onRead,refresh='',specification,embedded=false,read=api.flow}:Props){
 const view:FlowView=specification?s.flowView:'model',sourceId=specification?.id??s.modelId;
 const scopeKey=JSON.stringify([workspaceId,sourceId,view]);
 const [models,setModels]=useState<NonNullable<FlowData['models']>>([]),[catalogState,setCatalogState]=useState<'loading'|'ready'|'unavailable'>('loading');
 const [graph,setGraph]=useState<FlowProjection|null>(null),[detailData,setDetailData]=useState<FlowData|null>(null),[taskPage,setTaskPage]=useState<FlowProjection|null>(null);
 const [busy,setBusy]=useState(false),[detailBusy,setDetailBusy]=useState(false),[taskBusy,setTaskBusy]=useState(false),[following,setFollowing]=useState(false);
 const [error,setError]=useState(''),[detailError,setDetailError]=useState(''),[taskError,setTaskError]=useState(''),[retry,setRetry]=useState(0),[highlight,setHighlight]=useState<{scope:string;nodeId:string;outputId:string}>();
 const [catalogSlot]=useState(()=>new FlowReadSlot()),[graphSlot]=useState(()=>new FlowReadSlot()),[detailSlot]=useState(()=>new FlowReadSlot()),[taskSlot]=useState(()=>new FlowReadSlot()),[followSlot]=useState(()=>new FlowReadSlot());
 const graphRef=useRef(graph);graphRef.current=graph;
 const detailRef=useRef(detailData);detailRef.current=detailData;
 const currentScope=useRef(scopeKey),currentNode=useRef(s.nodeId);currentScope.current=scopeKey;currentNode.current=s.nodeId;
 const query=(operation:FlowQuery['operation'],nodeId?:string):FlowQuery=>({workspaceId,sourceKind:specification?'specification':'semantic-model',...(sourceId?{sourceId}:{}),view,operation,...(nodeId?{nodeId}:{})});
 useEffect(()=>{graphRef.current=null;detailRef.current=null;setGraph(null);setDetailData(null);setError('');setDetailError('');return ()=>{graphSlot.cancel();detailSlot.cancel();taskSlot.cancel();followSlot.cancel()};},[scopeKey,refresh,retry]);
 useEffect(()=>{taskSlot.cancel();setTaskPage(null);setTaskError('');setTaskBusy(false);},[scopeKey,s.nodeId,refresh,retry]);
 useEffect(()=>{setHighlight(h=>h?.scope===scopeKey&&h.nodeId===s.nodeId?h:undefined);},[scopeKey,s.nodeId]);
 useEffect(()=>{setHighlight(undefined);},[refresh,retry]);
 useEffect(()=>{
  if(specification){setCatalogState('ready');return;}
  const request=catalogSlot.begin();setCatalogState('loading');
  read({workspaceId,sourceKind:'semantic-model',view:'model',operation:'list'},request.signal).then(result=>{if(!request.current())return;setModels(result.data.models??[]);setCatalogState(result.state==='unavailable'?'unavailable':'ready');}).catch(()=>{if(request.current())setCatalogState('unavailable')});return ()=>catalogSlot.cancel();
 },[workspaceId,!!specification,refresh,retry,read]);
 useEffect(()=>{
  if(!specification&&!sourceId){setBusy(false);return;}
  const request=graphSlot.begin();setBusy(true);setError('');
  read(query(s.flowParentId?'children':'roots',s.flowParentId||undefined),request.signal).then(result=>{
   if(!request.current())return;const p=result.data.projection;if(!p)throw Error();
   const selected=detailRef.current?.projection;
   if(!p.diagnostic&&selected&&selected.scope.node_id===currentNode.current&&selected.scope.workspace_id===p.scope.workspace_id&&selected.scope.source_id===p.scope.source_id&&selected.scope.view===p.scope.view&&selected.generation!==p.generation){setGraph(null);setDetailData(null);setTaskPage(null);detailSlot.cancel();taskSlot.cancel();setDetailBusy(false);setTaskBusy(false);setError('The flow has changed. Reload to read its current version.');return;}
   setGraph(p);if(p.diagnostic)setError(flowDiagnosticMessage(p));
  }).catch(()=>{if(request.current())setError('The flow could not be read. Reload this view.')}).finally(()=>{if(request.current())setBusy(false)});
  return ()=>graphSlot.cancel();
 },[scopeKey,s.flowParentId,refresh,retry,read]);
 useEffect(()=>{
  followSlot.cancel();setFollowing(false);
  if(!s.nodeId||!sourceId){detailSlot.cancel();setDetailData(null);setDetailError('');setDetailBusy(false);return;}
  const request=detailSlot.begin();setDetailBusy(true);setDetailError('');
  read(query('detail',s.nodeId),request.signal).then(result=>{
   if(!request.current())return;const p=result.data.projection;if(!p)throw Error();
   if(p.diagnostic){setDetailData(null);setDetailError(flowDiagnosticMessage(p));return;}
   if(!p.selected_detail)throw Error();
   const visible=graphRef.current;if(visible&&visible.scope.workspace_id===p.scope.workspace_id&&visible.scope.source_id===p.scope.source_id&&visible.scope.view===p.scope.view&&visible.generation!==p.generation){graphSlot.cancel();setGraph(null);setBusy(false);setError('The flow has changed. Reload to read its current version.');}
   setDetailData(result.data);
  }).catch(()=>{if(request.current()){setDetailData(null);setDetailError('Selected node details are unavailable.')}}).finally(()=>{if(request.current())setDetailBusy(false)});
  return ()=>detailSlot.cancel();
 },[scopeKey,s.nodeId,refresh,retry,read]);
 useEffect(()=>()=>catalogSlot.cancel(),[]);
 const choose=(id:string)=>{setHighlight(undefined);navigate({nodeId:id});};
 const browse=(id:string)=>navigate({flowParentId:id,nodeId:''});
 const changeView=(next:FlowView,id='')=>{if(next!=='model')navigate({flowView:next,nodeId:id,flowParentId:''});};
 const entity=(modelId:string,nodeId:string)=>navigate({operation:'flows',modelId,nodeId,flowParentId:''});
 const follow=async(selector:{referenceId:string}|{linkId:string;linkMode:'direct'|'descendant'})=>{
  if(!s.nodeId)return;const request=followSlot.begin(),scope=scopeKey,node=s.nodeId;setFollowing(true);setDetailError('');
  try{
   const result=await read({...query('linkId'in selector?'resolve-link':'reference',node),...selector},request.signal);
   if(!request.current()||currentScope.current!==scope||currentNode.current!==node)return;
   if(result.data.projection?.diagnostic){setDetailError(flowDiagnosticMessage(result.data.projection));return;}
   if(result.data.destination){const dest=result.data.destination;if(dest.outputId)setHighlight({scope:JSON.stringify([workspaceId,sourceId,dest.view]),nodeId:dest.nodeId,outputId:dest.outputId});if(dest.view==='model')navigate({nodeId:dest.nodeId,flowParentId:''});else changeView(dest.view,dest.nodeId);}
   else{const link=result.data.reference;if(!link||link.reason||!link.contentRef&&!link.recordKey)throw Error();if(link.recordKey)window.location.hash=encodeSelection({workspaceId,recordKey:link.recordKey});else onRead({ref:link.contentRef!,label:link.label,type:'artifact',scope:'workspace',workspaceId});}
  }catch{if(request.current())setDetailError('This reference is unavailable in the current workspace.');}finally{if(request.current())setFollowing(false)}
 };
 const more=async()=>{
  if(!graph?.next_cursor)return;const request=graphSlot.begin();setBusy(true);setError('');
  try{
   const result=await read({...query(graph.scope.operation,graph.scope.node_id),cursor:graph.next_cursor},request.signal);if(!request.current())return;const p=result.data.projection;if(!p)throw Error();
   if(p.diagnostic){setError(flowDiagnosticMessage(p));if(flowGenerationInvalid(p)){setGraph(null);setDetailData(null);setTaskPage(null);taskSlot.cancel();detailSlot.cancel();setTaskBusy(false);setDetailBusy(false);}return;}
   setGraph(mergeFlowPage(graph,p));
  }catch{if(request.current()){setGraph(null);setError('The flow changed or its next page is unavailable. Reload this view.');}}finally{if(request.current())setBusy(false)}
 };
 const loadTasks=async(mode:'direct'|'descendant',more=false)=>{
  const request=taskSlot.begin();setTaskBusy(true);setTaskError('');
  try{
   const result=await read({...query('task-links',s.nodeId),linkMode:mode,...(more&&taskPage?.next_cursor?{cursor:taskPage.next_cursor}:{})},request.signal);if(!request.current())return;const p=result.data.projection;if(!p)throw Error();
   if(p.diagnostic){setTaskError(flowDiagnosticMessage(p));if(flowGenerationInvalid(p))setTaskPage(null);return;}
   if(!p.task_links)throw Error();setTaskPage(more&&taskPage?mergeFlowPage(taskPage,p):p);
  }catch{if(request.current()){setTaskPage(null);setTaskError('Task links changed or could not be read. Load the selected links again.');}}finally{if(request.current())setTaskBusy(false)}
 };
 const detail=detailData?.projection;
 const activeDetail=detail?.selected_detail?.id===s.nodeId&&detail.scope.workspace_id===workspaceId&&detail.scope.source_id===sourceId&&detail.scope.view===view?detail:null;
 const activeTasks=taskPage?.scope.node_id===s.nodeId&&taskPage.scope.source_id===sourceId&&taskPage.scope.workspace_id===workspaceId&&taskPage.scope.view===view?taskPage:null;
 const activeGraph=graph&&graph.scope.workspace_id===workspaceId&&graph.scope.source_id===sourceId&&graph.scope.view===view&&graph.scope.node_id===(s.flowParentId||undefined)?graph:null;
 const parentLabel=s.flowParentId?(activeDetail?.selected_detail?.id===s.flowParentId?activeDetail.selected_detail.title:s.flowParentId):'';
 return <section className={'semantic-flow-view'+(embedded?' is-embedded':'')} aria-label={specification?'Specification flows':'Workspace business flow'}>
  <header className="flow-heading">{!embedded&&<h1>Business flow</h1>}{specification?<div className="segmented" aria-label="Specification flow view"><button aria-pressed={view==='business'} onClick={()=>changeView('business')}>Business target</button><button aria-pressed={view==='implementation'} onClick={()=>changeView('implementation')}>Implementation approach</button></div>:<label>Authored model<select aria-label="Authored semantic model" value={s.modelId} disabled={catalogState==='loading'} onChange={e=>navigate({modelId:e.target.value,nodeId:'',flowParentId:''})}><option value="">Select a model</option>{models.map(m=><option key={m.id} value={m.id}>{m.title}</option>)}</select></label>}<button className="icon-button" aria-label="Reload flow" title="Reload flow" onClick={()=>setRetry(r=>r+1)}><RefreshCw size={16}/></button></header>
  {!specification&&!sourceId?<div className="flow-empty hud-panel"><h2>{catalogState==='loading'?'Loading authored models…':catalogState==='unavailable'?'Authored models are unavailable':models.length?'Choose an authored model':'No authored model is declared'}</h2>{catalogState==='ready'&&models.length>0&&<ul className="flow-model-list">{models.map(m=><li key={m.id}><button onClick={()=>navigate({modelId:m.id,nodeId:'',flowParentId:''})}><span className="grow"><strong>{m.title}</strong>{m.summary&&<span>{m.summary}</span>}</span><ChevronRight size={18}/></button></li>)}</ul>}</div>:<>
   <nav className="flow-breadcrumbs" aria-label="Flow level"><button type="button" onClick={()=>navigate({flowParentId:'',nodeId:''})}>All {view==='model'?'responsibilities':'targets'}</button>{s.flowParentId&&<><ChevronRight size={14} aria-hidden="true"/><span className="flow-crumb-current">{parentLabel}</span><button type="button" className="link-button" onClick={()=>choose(s.flowParentId)}>Inspect</button></>}</nav>
   {activeGraph&&<div className="flow-basis"><span className={'badge tone-'+(activeGraph.basis.availability==='unavailable'?'amber':'cyan')}>{view==='model'?'Authored understanding':view==='business'?'Expected behavior':'Proposed approach'}</span><Clip text={activeGraph.basis.summary} className="flow-basis-summary"/><details className="flow-basis-details"><summary>Basis &amp; revisions</summary><div className="flow-basis-body"><p>{activeGraph.basis.summary}</p><small className="mono">{activeGraph.basis.availability}{activeGraph.basis.revision?' · '+activeGraph.basis.revision:''}</small></div></details></div>}
   {error&&<p className="flow-message warning" role="alert">{error}</p>}
   <div className="flow-workbench"><div className="flow-graph-region" aria-busy={busy}>{activeGraph&&!activeGraph.diagnostic?<SemanticFlow projection={activeGraph} selectedId={s.nodeId} busy={busy} onSelect={choose} onBrowse={browse}/>:<div className={'flow-loading'+(busy?' skeleton':'')} role="status">{busy?'Loading flow…':'Flow unavailable'}</div>}{activeGraph?.next_cursor&&!activeGraph.diagnostic&&<div className="panel-foot"><button disabled={busy} onClick={()=>void more()}>Load more</button><small className="muted">Current window: {activeGraph.nodes.length} nodes · {activeGraph.relations.length} relations</small></div>}{!s.nodeId&&activeGraph?.nodes.length?<p className="flow-selection-hint muted">Click any node in the graph to inspect its responsibility, inputs/outputs, and evidence.</p>:null}</div>
    {(s.nodeId||detailError||activeDetail)&&<div className="flow-detail-region" aria-busy={detailBusy}>{detailError&&<p className="flow-message warning" role="alert">{detailError}</p>}{activeDetail?<SemanticFlowDetail projection={activeDetail} references={detailData?.references??[]} taskPage={activeTasks} taskBusy={taskBusy} taskError={taskError} onTasks={(mode,more)=>void loadTasks(mode,more)} onTask={id=>void follow({linkId:id,linkMode:activeTasks?.task_links?.mode??'direct'})} busy={following||detailBusy} highlight={highlight} onFollow={id=>void follow({referenceId:id})} onBrowse={browse} onSelect={choose} onView={changeView} onEntity={entity} onClose={()=>choose('')}/>:s.nodeId&&detailBusy?<div className="flow-detail-placeholder skeleton" role="status">Loading node details…</div>:null}</div>}
   </div>
  </>}
 </section>;
}
