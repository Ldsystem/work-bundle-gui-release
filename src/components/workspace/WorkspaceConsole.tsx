import {useEffect, useRef} from 'react';
import {FolderOpen} from 'lucide-react';
import type {Workspace} from '../../../shared/contracts.ts';
import {initialSelection, type Selection} from '../../state.ts';
import {Clip} from '../viz/Clip.tsx';

export function WorkspaceConsole({workspaces,selection,navigate}:{workspaces:Workspace[]|undefined;selection:Selection;navigate:(p:Partial<Selection>)=>void}){
 const list=useRef<HTMLDivElement>(null);
 /* On narrow viewports the registry is a horizontal strip; keep the selected chip in view. */
 useEffect(()=>{const element=list.current,chip=element?.querySelector<HTMLElement>('.selected');if(element&&chip&&element.scrollWidth>element.clientWidth)element.scrollLeft+=chip.getBoundingClientRect().left-element.getBoundingClientRect().left-8;},[selection.workspaceId,workspaces?.length]);
 return <aside className="workspace-console" data-testid="workspace-console">
  <h2>Workspaces</h2>
  <div ref={list} className="bounded-list registry-list">{workspaces?.map(w=><button key={w.id} className={(selection.workspaceId===w.id?'selected':'')+(w.available?'':' is-unavailable')} aria-pressed={selection.workspaceId===w.id} onClick={()=>navigate({...initialSelection,view:'workspace',workspaceId:w.id})}>
   <span className="op-icon" aria-hidden="true"><FolderOpen size={16}/></span>
   <span className="workspace-menu-label"><Clip text={w.slug} className="workspace-menu-title" focusable={false}/>{!w.available&&<small className="warning">{w.reason??'Unavailable'}</small>}</span>
  </button>)}</div>
 </aside>;
}
