import type {ReactNode} from 'react';
import type {LucideIcon} from 'lucide-react';

/** Frosted console panel with a title row; `aside` holds window/state badges aligned right. */
export function HudPanel({title,icon:Icon,aside,children,className,id}:{title:string;icon?:LucideIcon;aside?:ReactNode;children:ReactNode;className?:string;id?:string}){
 const headingId=id?id+'-title':undefined;
 return <section className={'hud-panel'+(className?' '+className:'')} aria-labelledby={headingId}>
  <header className="panel-head"><h2 className="ptitle" id={headingId}>{Icon&&<Icon size={18} aria-hidden="true"/>}{title}</h2>{aside&&<div className="panel-aside">{aside}</div>}</header>
  {children}
 </section>;
}
