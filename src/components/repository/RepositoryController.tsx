import {useEffect,useRef,useState} from 'react';
import type {CommitDetail,RepositoryBlob,RepositoryData,RepositoryInventory,RepositoryLog,RepositoryQuery,RepositorySummary,RepositoryTree} from '../../../shared/repository.ts';
import {api} from '../../api.ts';
import {RepositoryReadSlot,RepositoryInventoryPager,repositoryReadIntents,type RepositoryInventoryPage,type Selection,clearExploration} from '../../state.ts';
import {projectRepository} from '../../repository/derive.ts';
import {RepositoryView,type RepositoryControls} from './RepositoryView.tsx';

export type RepositorySummaryPage={schemaVersion:1;items:RepositorySummary[];coverage:RepositorySummary['coverage'];nextCursor:string|null};
export function useRepositoryRead<T extends RepositoryData>(query:RepositoryQuery|null,refresh:string,field:string){
 const scope=JSON.stringify(query),key=JSON.stringify([query,refresh]);const [state,setState]=useState<{key:string;scope:string;value:T|null;error:string;busy:boolean}>({key:'',scope:'',value:null,error:'',busy:false});
 useEffect(()=>{
  const slot=new RepositoryReadSlot<T>(value=>setState(old=>({key,scope,value:value??(old.scope===scope?old.value:null),error:'',busy:!!query&&!value})),()=>setState({key,scope,value:null,error:'Repository observation unavailable. Refresh to retry.',busy:false}));
  if(query)void slot.read(async signal=>{const result=await api.repository(query,signal);if(result.state==='unavailable'||!(field in result.data))throw new Error('REPOSITORY_UNAVAILABLE');return result.data as T;});else setState({key,scope,value:null,error:'',busy:false});
  return ()=>slot.dispose();
 },[key]);
 return state.key===key?state:{key,scope,value:state.scope===scope?state.value:null,error:'',busy:!!query};
}
/** Uses the existing snapshot refresh pulse; no additional timer or watcher. */
export function RepositoryController({workspaceId,repositoryIds,selection,navigate,refresh}:{workspaceId:string;repositoryIds:string[];selection:Selection;navigate:(patch:Partial<Selection>)=>void;refresh:string}){
 const repositoryId=selection.repositoryId,itemKey=selection.itemKey,commit=selection.commit,path=selection.path;
 const intents=repositoryReadIntents(selection),intent=(operation:RepositoryQuery['operation'])=>intents.find(q=>q.operation===operation);
 const inventoryScope=repositoryId+':'+refresh;
 const [inventoryPager]=useState(()=>new RepositoryInventoryPager({scope:inventoryScope,anchor:itemKey||undefined}));
 const [,renderInventoryPage]=useState(0);
 const setInventoryPage=(page:RepositoryInventoryPage)=>{inventoryPager.set(page);renderInventoryPage(value=>value+1);};
 const current=inventoryPager.current(inventoryScope,itemKey);
 const inventory=useRepositoryRead<RepositoryInventory>(repositoryId?{workspaceId,repositoryId,operation:'inventory',detail:'owners',...(current.cursor?{cursor:current.cursor}:current.anchor?{itemKey:current.anchor}:{})}:null,refresh,'producerCoverage');
 const priorItem=useRef(repositoryId+':'+itemKey);
 useEffect(()=>{const selected=repositoryId+':'+itemKey;if(priorItem.current===selected)return;priorItem.current=selected;if(itemKey&&!inventory.value?.items.some(i=>i.itemKey===itemKey))setInventoryPage({scope:inventoryScope,anchor:itemKey});},[itemKey,repositoryId,inventory.value]);
 const [logPage,setLogPage]=useState<{scope:string;cursor?:string;restart:number}>({scope:'',restart:0});
 const logScope=repositoryId+':'+itemKey+':'+refresh,logCursor=logPage.scope===logScope?logPage.cursor:undefined;
 const log=useRepositoryRead<RepositoryLog>(intent('log')?{...intent('log')!,...(logCursor?{cursor:logCursor}:{})} as RepositoryQuery:null,refresh+':'+logPage.restart,'commits');
 const [changesPage,setChangesPage]=useState<{scope:string;cursor?:string}>({scope:''});
 const commitScope=repositoryId+':'+commit+':'+refresh;
 const detail=useRepositoryRead<CommitDetail>(intent('commit')?{...intent('commit')!,...(changesPage.scope===commitScope&&changesPage.cursor?{cursor:changesPage.cursor}:{})} as RepositoryQuery:null,refresh,'changes');
 const directory=path.endsWith('/')?path.slice(0,-1):path.includes('/')?path.slice(0,path.lastIndexOf('/')):'';
 const [treePage,setTreePage]=useState<{scope:string;cursor?:string}>({scope:''});const treeScope=commitScope+':'+directory;
 const tree=useRepositoryRead<RepositoryTree>(intent('tree')?{...intent('tree')!,...(treePage.scope===treeScope&&treePage.cursor?{cursor:treePage.cursor}:{})} as RepositoryQuery:null,refresh,'entries');
 const [blobPage,setBlobPage]=useState<{scope:string;offset:number}>({scope:'',offset:0});const blobScope=commitScope+':'+path,offset=blobPage.scope===blobScope?blobPage.offset:0;
 const blob=useRepositoryRead<RepositoryBlob>(intent('blob')?{...intent('blob')!,offset} as RepositoryQuery:null,refresh,'text');
 const controls:RepositoryControls={workspaceId,selectItem:key=>navigate({itemKey:key,commit:'',path:''}),selectCommit:id=>navigate({commit:id,path:''}),selectPath:value=>navigate({path:value}),openRemote:()=>navigate({...clearExploration,operation:'remote'}),
  inventoryNext:inventory.value?.nextCursor?()=>setInventoryPage({scope:inventoryScope,cursor:inventory.value!.nextCursor!}):undefined,
  inventoryFirst:()=>setInventoryPage({scope:inventoryScope}),logNext:log.value?.nextCursor?()=>setLogPage({scope:logScope,cursor:log.value!.nextCursor!,restart:logPage.restart}):undefined,
  logFirst:()=>setLogPage({scope:logScope,restart:logPage.restart+1}),changesNext:detail.value?.nextCursor?()=>setChangesPage({scope:commitScope,cursor:detail.value!.nextCursor!}):undefined,
  treeNext:tree.value?.nextCursor?()=>setTreePage({scope:treeScope,cursor:tree.value!.nextCursor!}):undefined,
  blobNext:blob.value?.nextOffset!==null&&blob.value?.nextOffset!==undefined?()=>setBlobPage({scope:blobScope,offset:blob.value!.nextOffset!}):undefined,
  blobBack:offset?()=>setBlobPage({scope:blobScope,offset:Math.max(0,offset-65536)}):undefined,
  busy:{inventory:inventory.busy,log:log.busy,detail:detail.busy,tree:tree.busy,blob:blob.busy},errors:{inventory:inventory.error,log:log.error,detail:detail.error,tree:tree.error,blob:blob.error},
  selectedPath:path,blobOffset:offset,blobTotal:blob.value?.totalChars,parents:detail.value?.parents,inventoryPaged:!!current.cursor,logPaged:!!logCursor,
 };
 const picker=<label className="repository-picker"><span>Repository</span><select aria-label="Repository" value={repositoryId} onChange={e=>navigate({...clearExploration,operation:'repository',repositoryId:e.target.value})}><option value="">Select a repository</option>{repositoryId&&!repositoryIds.includes(repositoryId)&&<option value={repositoryId}>{repositoryId}</option>}{repositoryIds.map(id=><option key={id} value={id}>{id}</option>)}</select></label>;
 const pending=!repositoryId?<div className="hud-panel panel-state"><p>Select a repository.</p></div>:<div className="hud-panel panel-state" aria-busy={inventory.busy}>{inventory.error?<p className="warning" role="alert">{inventory.error}</p>:<p role="status">Reading repository inventory…</p>}</div>;
 return <RepositoryView draft={repositoryId&&inventory.value?projectRepository(inventory.value,{itemKey,commit,path},log.value,detail.value,tree.value,blob.value):null} title={repositoryId||'Repository'} pending={pending} controls={controls} picker={picker}/>;
}
