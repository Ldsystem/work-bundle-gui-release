import {useEffect,useRef} from 'react';
import {
 BookOpen,
 FileText,
 FolderOpen,
 GitBranch,
 KeyRound,
 LayoutDashboard,
 ListTodo,
 Network,
 PanelLeftClose,
 PanelLeftOpen,
 Server,
 ShieldCheck,
} from 'lucide-react';
import type {Workspace} from '../../../shared/contracts.ts';
import {clearExploration,initialSelection,QUICK_OPERATIONS,type Operation,type Selection} from '../../state.ts';
import {Clip} from '../viz/Clip.tsx';

export const RAIL_OPERATIONS:Array<{id:Operation;label:string;icon:typeof FileText}>=[
 ...QUICK_OPERATIONS.map(id=>({
  id,
  ...({
   overview:{label:'Overview',icon:LayoutDashboard},
   specifications:{label:'Specifications',icon:FileText},
   flows:{label:'Business flow',icon:Network},
   knowledge:{label:'Knowledge base',icon:BookOpen},
   agenda:{label:'Agenda',icon:ListTodo},
   rules:{label:'Visible Rules',icon:ShieldCheck},
   credentials:{label:'Credentials',icon:KeyRound},
  } as const)[id],
 })),
 {id:'repository',label:'Repository',icon:GitBranch},
 {id:'remote',label:'Remote',icon:Server},
];

export interface WorkspaceConsoleProps {
 workspaces:Workspace[]|undefined;
 workspace?:Workspace|undefined;
 selection:Selection;
 collapsed?:boolean;
 onToggleCollapse?:()=>void;
 navigate:(p:Partial<Selection>)=>void;
}

export function WorkspaceConsole({workspaces,workspace,selection,collapsed=false,onToggleCollapse,navigate}:WorkspaceConsoleProps){
 const list=useRef<HTMLDivElement>(null);
 const activeWorkspace=workspace??workspaces?.find(w=>w.id===selection.workspaceId);
 /* On narrow viewports the registry is a horizontal strip; keep the selected chip in view. */
 useEffect(()=>{
  const element=list.current,chip=element?.querySelector<HTMLElement>('.selected');
  if(element&&chip&&element.scrollWidth>element.clientWidth){
   element.scrollLeft+=chip.getBoundingClientRect().left-element.getBoundingClientRect().left-8;
  }
 },[selection.workspaceId,workspaces?.length,collapsed]);

 return <aside className={'workspace-console'+(collapsed?' is-collapsed':'')} data-testid="workspace-console" aria-label="Workspace navigation">
  <div className="rail-head">
   {!collapsed&&<span className="rail-title">Navigation</span>}
   {onToggleCollapse&&<button
    type="button"
    className="icon-button rail-toggle"
    aria-expanded={!collapsed}
    aria-label={collapsed?'Expand navigation rail':'Collapse navigation rail'}
    title={(collapsed?'Expand':'Collapse')+' navigation rail ([)'}
    onClick={onToggleCollapse}
   >{collapsed?<PanelLeftOpen size={16} aria-hidden="true"/>:<PanelLeftClose size={16} aria-hidden="true"/>}</button>}
  </div>
  <nav className="rail-operations" aria-label="Workspace views">
   {RAIL_OPERATIONS.map(op=>{
    const Icon=op.icon;
    const active=selection.view==='workspace'&&!!activeWorkspace?.available&&selection.operation===op.id;
    return <button
     key={op.id}
     type="button"
     data-operation={op.id}
     className={'rail-nav-btn'+(active?' selected':'')}
     aria-pressed={active}
     aria-label={op.label}
     title={op.label}
     disabled={!activeWorkspace?.available}
     onClick={()=>navigate({...clearExploration,view:'workspace',operation:op.id})}
    >
     <span className="op-icon" aria-hidden="true"><Icon size={16}/></span>
     {!collapsed&&<span className="rail-label">{op.label}</span>}
    </button>;
   })}
  </nav>
  {collapsed?(
   <div className="rail-workspaces-collapsed">
    <button
     type="button"
     className="icon-button rail-ws-trigger"
     aria-label={activeWorkspace?'Switch workspace: '+activeWorkspace.slug:'Switch workspace'}
     title={activeWorkspace?'Workspace: '+activeWorkspace.slug+' (expand rail to switch)':'Expand rail to switch workspace'}
     onClick={onToggleCollapse}
    ><FolderOpen size={16} aria-hidden="true"/></button>
   </div>
  ):(
   <div className="rail-workspaces">
    <h2>Workspaces</h2>
    <div ref={list} className="bounded-list registry-list">
     {workspaces?.map(w=><button
      key={w.id}
      type="button"
      className={(selection.workspaceId===w.id?'selected':'')+(w.available?'':' is-unavailable')}
      aria-pressed={selection.workspaceId===w.id}
      onClick={()=>navigate({...initialSelection,view:'workspace',workspaceId:w.id})}
     >
      <span className="op-icon" aria-hidden="true"><FolderOpen size={15}/></span>
      <span className="workspace-menu-label">
       <Clip text={w.slug} className="workspace-menu-title" focusable={false}/>
       {!w.available&&<small className="warning">{w.reason??'Unavailable'}</small>}
      </span>
     </button>)}
    </div>
   </div>
  )}
 </aside>;
}
