import {useEffect,useRef} from 'react';
import {
 BookOpen,
 FileText,
 FolderOpen,
 GitBranch,
 KeyRound,
 LayoutDashboard,
 ListTodo,
 Lock,
 Network,
 PanelLeftClose,
 PanelLeftOpen,
 Server,
 ShieldCheck,
} from 'lucide-react';
import type {Workspace} from '../../../shared/contracts.ts';
import {isNonSensitiveView} from '../../../shared/navigation.ts';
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
 scopedPresentation?:boolean;
 scopedWorkspaceId?:string;
 onRequireFullSignIn?:()=>void;
}

export function WorkspaceConsole({
 workspaces,
 workspace,
 selection,
 collapsed=false,
 onToggleCollapse,
 navigate,
 scopedPresentation=false,
 scopedWorkspaceId,
 onRequireFullSignIn,
}:WorkspaceConsoleProps){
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
    const gated=scopedPresentation&&!isNonSensitiveView(op.id);
    const active=!gated&&selection.view==='workspace'&&!!activeWorkspace?.available&&selection.operation===op.id;
    return <button
     key={op.id}
     type="button"
     data-operation={op.id}
     data-requires-full-auth={gated?'true':undefined}
     className={'rail-nav-btn'+(active?' selected':'')+(gated?' is-gated':'')}
     aria-pressed={active}
     aria-label={gated?`${op.label} (Full Console sign-in required)`:op.label}
     title={gated?`Sign in for Full Console to view ${op.label}`:op.label}
     disabled={!gated&&!activeWorkspace?.available}
     onClick={()=>gated?onRequireFullSignIn?.():navigate({...clearExploration,view:'workspace',operation:op.id})}
    >
     <span className="op-icon" aria-hidden="true"><Icon size={16}/></span>
     {!collapsed&&<span className="rail-label">{op.label}{gated&&<Lock size={12} className="rail-lock-icon" aria-hidden="true"/>}</span>}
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
     {workspaces?.map(w=>{
      const gatedWorkspace=scopedPresentation&&!!scopedWorkspaceId&&w.id!==scopedWorkspaceId;
      return <button
       key={w.id}
       type="button"
       data-requires-full-auth={gatedWorkspace?'true':undefined}
       className={(selection.workspaceId===w.id?'selected':'')+(w.available?'':' is-unavailable')+(gatedWorkspace?' is-gated':'')}
       aria-pressed={selection.workspaceId===w.id}
       title={gatedWorkspace?'Sign in for Full Console to switch workspaces':undefined}
       onClick={()=>gatedWorkspace?onRequireFullSignIn?.():navigate({...initialSelection,view:'workspace',workspaceId:w.id})}
      >
       <span className="op-icon" aria-hidden="true"><FolderOpen size={15}/></span>
       <span className="workspace-menu-label">
        <Clip text={w.slug} className="workspace-menu-title" focusable={false}/>
        {!w.available&&<small className="warning">{w.reason??'Unavailable'}</small>}
       </span>
      </button>;
     })}
     {scopedPresentation&&onRequireFullSignIn&&<button type="button" className="rail-signin-prompt" onClick={onRequireFullSignIn}><Lock size={13} aria-hidden="true"/> Sign in for all workspaces</button>}
    </div>
   </div>
  )}
 </aside>;
}
