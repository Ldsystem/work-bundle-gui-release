import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import type { Diagnostic, Note } from '../../shared/contracts.ts';
import { buildKnowledgeLayout, type KnowledgeMode, type Point3, type Selection } from '../state.ts';
import ReadOnlyViewer from './ReadOnlyViewer.tsx';
import { AlertTriangle, BookOpen, Focus, RotateCcw } from 'lucide-react';
import { useColorScheme } from '../theme.ts';
import { Badge } from './viz/Badge.tsx';
import { Clip } from './viz/Clip.tsx';
import {Copyable} from './viz/Copy.tsx';
import { statusTone } from './dashboard/display.ts';

interface SceneHandle { focus:(id:string)=>void; reset:()=>void; render:()=>void }
interface Pose { tag:string; position:THREE.Vector3; target:THREE.Vector3 }
const point=(p:Point3)=>new THREE.Vector3(p.x,p.y,p.z);
const hasTag=(note:Note,tag:string)=>(note.tags.length?note.tags:['Untagged']).includes(tag);
const labelPixelsPerWorldUnit=24;
const sceneTokens={ground:['--scene-ground','#0b141e'],sky:['--scene-sky','#e7faff'],key:['--scene-key-light','#ffffff'],horizon:['--scene-horizon','#192b47'],note:['--scene-note','#79d8df'],noteSelected:['--scene-note-selected','#ffcb77'],noteSelectedGlow:['--scene-note-selected-glow','#231805'],tag:['--scene-tag','#a9b2f0'],tagFocused:['--scene-tag-focused','#d3c5ff'],tagFocusedGlow:['--scene-tag-focused-glow','#181326'],edge:['--scene-edge','#57728a'],edgeRelated:['--scene-edge-related','#f5c376'],grid:['--scene-grid','#263c52'],gridCenter:['--scene-grid-center','#536278']} as const;
export type ScenePalette=Record<keyof typeof sceneTokens,string>;
/** Scene colours come from design tokens; WebGL needs plain hex or rgb(), so anything else keeps the dark fallback. */
export function scenePalette(read:(token:string)=>string):ScenePalette {
 return Object.fromEntries(Object.entries(sceneTokens).map(([key,[token,fallback]])=>{const value=read(token).trim();return [key,/^(#[0-9a-f]{3}|#[0-9a-f]{6}|rgb\([\d.,\s%]+\))$/i.test(value)?value:fallback];})) as ScenePalette;
}
export function createSceneControls(camera:THREE.PerspectiveCamera,element:HTMLElement):OrbitControls {
 const controls=new OrbitControls(camera,element);controls.enableDamping=false;controls.minDistance=3;controls.maxDistance=650;controls.screenSpacePanning=true;controls.mouseButtons.MIDDLE=THREE.MOUSE.PAN;return controls;
}
export interface BillboardProjection {x:number;y:number;scale:number;left:number;top:number;width:number;height:number;visible:boolean;transform:string}
export function projectSceneLabel(position:THREE.Vector3,camera:THREE.PerspectiveCamera,viewport:{width:number;height:number},size:{width:number;height:number}):BillboardProjection|null {
 const view=position.clone().applyMatrix4(camera.matrixWorldInverse),depth=-view.z;
 const projectionY=camera.projectionMatrix.elements[5],p=position.clone().project(camera);
 if(depth<=0||p.z<=-1||p.z>=1||![depth,p.x,p.y,p.z,projectionY,viewport.width,viewport.height,size.width,size.height].every(Number.isFinite)||projectionY<=0||viewport.width<=0||viewport.height<=0||size.width<=0||size.height<=0)return null;
 // Each unscaled CSS pixel represents a fixed fraction of a world unit.
 // Camera-space depth (rather than radial distance) governs perspective size.
 const scale=viewport.height*projectionY/(2*depth*labelPixelsPerWorldUnit),width=size.width*scale,height=size.height*scale,x=(p.x+1)*viewport.width/2,y=(-p.y+1)*viewport.height/2,left=x-width/2,top=y-height*1.4;
 if(![scale,width,height,x,y,left,top].every(Number.isFinite))return null;
 return {x,y,scale,left,top,width,height,visible:left>12&&left+width<viewport.width-12&&top>12&&top+height<viewport.height-18,transform:'translate(-50%, -100%) scale('+scale+')'};
}
export function sceneLabelsOverlap(a:BillboardProjection,b:BillboardProjection):boolean {return a.left<b.left+b.width+10&&a.left+a.width+10>b.left&&a.top<b.top+b.height+7&&a.top+a.height+7>b.top;}

export default function KnowledgeScene({notes,noteId,mode,focusedTag,diagnostics,navigate}:{notes:Note[];noteId:string;mode:KnowledgeMode;focusedTag:string;diagnostics:Diagnostic[];navigate:(patch:Partial<Selection>)=>void}){
 const host=useRef<HTMLDivElement>(null),popup=useRef<HTMLDivElement>(null),handle=useRef<SceneHandle|null>(null);
 const selectedRef=useRef(noteId);selectedRef.current=noteId;
 const poses=useRef(new Map<string,Pose>());
 const [error,setError]=useState(''),[ready,setReady]=useState(false);
 const scheme=useColorScheme();
 const selected=notes.find(n=>n.id===noteId);
 const tag=mode==='tags'?(focusedTag||selected?.tags[0]||(selected?'Untagged':'')):'';
 const layout=useMemo(()=>buildKnowledgeLayout(notes,mode,tag),[notes,mode,tag]);
 const referenceDiagnostics=diagnostics.filter(d=>d.code==='NOTE_REFERENCE_UNAVAILABLE'||d.code==='NOTE_REFERENCE_DIAGNOSTICS_LIMIT');
 const openNote=(id:string)=>{const note=notes.find(n=>n.id===id);if(!note)return;navigate({noteId:id,...(mode==='tags'&&!hasTag(note,tag)?{knowledgeTag:note.tags[0]??'Untagged'}:{})});host.current?.scrollIntoView({block:'start',behavior:'auto'});handle.current?.focus(id);};
 const focusTag=(name:string)=>navigate({knowledgeTag:name,noteId:selected&&name&&hasTag(selected,name)?noteId:''});
 const changeMode=(next:KnowledgeMode)=>navigate({knowledgeView:next,...(next==='tags'&&selected&&!hasTag(selected,focusedTag)?{knowledgeTag:selected.tags[0]??'Untagged'}:{})});
 const actions=useRef({openNote,focusTag});actions.current={openNote,focusTag};

 useEffect(()=>{
  const element=host.current;if(!element||!notes.length)return;setReady(false);setError('');let renderer:THREE.WebGLRenderer;
  try{renderer=new THREE.WebGLRenderer({antialias:true,alpha:true});}catch{setError('3D rendering unavailable. Enable WebGL to navigate the knowledge scene.');return;}
  renderer.setPixelRatio(Math.min(window.devicePixelRatio,2));renderer.outputColorSpace=THREE.SRGBColorSpace;
  const palette=scenePalette(token=>getComputedStyle(element).getPropertyValue(token));
  const surface=document.createElement('div');surface.style.position='absolute';surface.style.inset='0';element.prepend(surface);
  renderer.domElement.setAttribute('aria-label',mode==='notes'?'Three.js related notes scene':'Three.js weighted tags scene');renderer.domElement.dataset.testid='three-scene';surface.append(renderer.domElement);
  const scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera(48,1,.1,2000);
  const controls=createSceneControls(camera,surface);
  scene.add(new THREE.HemisphereLight(palette.sky,palette.horizon,1.6));const light=new THREE.DirectionalLight(palette.key,2.4);light.position.set(35,70,45);scene.add(light);
  const positions=new Map(layout.notes.map(n=>[n.id,point(n.position)]));const groups=new Map(layout.tags.map(t=>[t.id,point(t.position)]));
  const nodes:THREE.Mesh[]=[];const disposables:{dispose:()=>void}[]=[];
  const labels:{element:HTMLButtonElement;position:THREE.Vector3;id:string;kind:'note'|'tag';size:{width:number;height:number}}[]=[];
  const edges:{source:string;target:string;material:THREE.LineBasicMaterial}[]=[];
  const sphere=new THREE.SphereGeometry(.65,20,16),noteSphere=mode==='notes'?new THREE.SphereGeometry(1,20,16):sphere;disposables.push(sphere);if(noteSphere!==sphere)disposables.push(noteSphere);
  const noteMaterial=new THREE.MeshStandardMaterial({color:palette.note,roughness:.35,metalness:.18});
  const selectedMaterial=new THREE.MeshStandardMaterial({color:palette.noteSelected,roughness:.3,metalness:.22,emissive:palette.noteSelectedGlow});
  const tagMaterial=new THREE.MeshStandardMaterial({color:palette.tag,roughness:.4,metalness:.2});
  const focusedTagMaterial=new THREE.MeshStandardMaterial({color:palette.tagFocused,roughness:.3,metalness:.25,emissive:palette.tagFocusedGlow});
  disposables.push(noteMaterial,selectedMaterial,tagMaterial,focusedTagMaterial);
  const label=(id:string,title:string,p:THREE.Vector3,kind:'note'|'tag')=>{
   const button=document.createElement('button');button.className='scene-label '+kind+'-label';button.textContent=title;
   button.setAttribute('aria-label',kind==='tag'?'Focus tag '+title:'Open note '+title);button.dataset.kind=kind;button.dataset.nodeId=id;
   button.dataset.x=String(p.x);button.dataset.y=String(p.y);button.dataset.z=String(p.z);
   button.onpointerdown=e=>{if(e.button===0)e.stopPropagation();};
   button.onclick=()=>kind==='tag'?actions.current.focusTag(id):actions.current.openNote(id);
   surface.append(button);const bounds=button.getBoundingClientRect();button.style.transformOrigin='50% 100%';labels.push({element:button,position:p,id,kind,size:{width:bounds.width,height:bounds.height}});return button;
  };
  for(const group of layout.tags.filter(group=>!tag||group.id===tag)){const p=groups.get(group.id)!;const mesh=new THREE.Mesh(sphere,tagMaterial);mesh.position.copy(p);mesh.scale.setScalar(group.radius/.65);mesh.userData={kind:'tag',id:group.id};scene.add(mesh);nodes.push(mesh);const button=label(group.id,group.id+' · '+group.count,p,'tag');button.dataset.count=String(group.count);button.dataset.radius=String(group.radius);button.dataset.spread=String(group.spread);}
  for(const node of layout.notes){const p=positions.get(node.id)!,note=notes.find(n=>n.id===node.id)!;const mesh=new THREE.Mesh(noteSphere,noteMaterial);mesh.position.copy(p);mesh.userData={kind:'note',id:node.id};scene.add(mesh);nodes.push(mesh);label(node.id,note.title,p,'note');}
  const line=(a:THREE.Vector3,b:THREE.Vector3,related:boolean,source='',target='')=>{
   const geometry=new THREE.BufferGeometry().setFromPoints([a,b]);const material=new THREE.LineBasicMaterial({color:related?palette.edgeRelated:palette.edge,transparent:true,opacity:related?.6:.3});scene.add(new THREE.Line(geometry,material));disposables.push(geometry,material);
   if(related){edges.push({source,target,material});const direction=b.clone().sub(a);if(direction.length()>.01){direction.normalize();const cone=new THREE.ConeGeometry(.25,.85,8),arrowMaterial=new THREE.MeshBasicMaterial({color:palette.edgeRelated});const arrow=new THREE.Mesh(cone,arrowMaterial);arrow.position.copy(b).addScaledVector(direction,-1.5);arrow.quaternion.setFromUnitVectors(new THREE.Vector3(0,1,0),direction);scene.add(arrow);disposables.push(cone,arrowMaterial);}}
  };
  if(mode==='notes')for(const edge of layout.edges)line(positions.get(edge.source)!,positions.get(edge.target)!,true,edge.source,edge.target);
  else if(tag&&groups.has(tag))for(const node of layout.notes)line(groups.get(tag)!,positions.get(node.id)!,false);
  const groupPoints=tag?[groups.get(tag)].filter((p):p is THREE.Vector3=>!!p):[...groups.values()];const all=[...positions.values(),...groupPoints];const box=new THREE.Box3().setFromPoints(all);const center=box.isEmpty()?new THREE.Vector3():box.getCenter(new THREE.Vector3());const size=box.isEmpty()?10:Math.max(12,box.getSize(new THREE.Vector3()).length()/2);
  const floor=new THREE.GridHelper(Math.max(100,size*3),20,palette.gridCenter,palette.grid);floor.position.y=(box.isEmpty()?-8:box.min.y-7);const floorMaterials=Array.isArray(floor.material)?floor.material:[floor.material];floorMaterials.forEach(m=>{m.transparent=true;m.opacity=.24;});scene.add(floor);disposables.push(floor.geometry,...floorMaterials);
  scene.fog=new THREE.Fog(palette.ground,Math.max(70,size*2),Math.max(220,size*5));
  const fit=()=>{const focused=layout.tags.find(t=>t.id===tag);const target=focused?point(focused.position):center;const radius=focused?Math.max(8,focused.spread*1.5):size;const aspect=element.clientWidth/Math.max(1,element.clientHeight);const distance=radius/(Math.tan(48*Math.PI/360)*Math.min(1,aspect))*1.15;controls.target.copy(target);camera.position.copy(target).add(new THREE.Vector3(distance*.3,distance*.52,distance));controls.update();};
  const saved=poses.current.get(mode+':'+tag);if(saved&&saved.tag===tag){camera.position.copy(saved.position);controls.target.copy(saved.target);controls.update();}else fit();
  const render=()=>{
   camera.updateMatrixWorld();
   const rect=element.getBoundingClientRect();const neighbors=new Set(layout.edges.filter(e=>e.source===selectedRef.current||e.target===selectedRef.current).flatMap(e=>[e.source,e.target]));
   const ranked=labels.map(item=>{const p=item.position.clone().project(camera);const priority=item.id===selectedRef.current||(item.kind==='tag'&&item.id===tag)?0:neighbors.has(item.id)?1:2;return {item,p,priority};}).sort((a,b)=>a.priority-b.priority||(a.p.x*a.p.x+a.p.y*a.p.y)-(b.p.x*b.p.x+b.p.y*b.p.y));
   const occupied:BillboardProjection[]=[];let shown=0;for(const {item,priority} of ranked){const projection=projectSceneLabel(item.position,camera,rect,item.size);if(!projection){item.element.style.display='none';continue;}const overlap=occupied.some(o=>sceneLabelsOverlap(o,projection));const show=projection.visible&&(priority===0||shown<(mode==='notes'?10:8)&&!overlap);item.element.style.left=projection.x+'px';item.element.style.top=(projection.y-projection.height*.4)+'px';item.element.style.transform=projection.transform;item.element.style.display=show?'':'none';if(show){occupied.push(projection);shown++;}}
   for(const node of nodes)node.material=node.userData.kind==='note'?(node.userData.id===selectedRef.current?selectedMaterial:noteMaterial):(node.userData.id===tag?focusedTagMaterial:tagMaterial);
   for(const edge of edges)edge.material.opacity=selectedRef.current?(edge.source===selectedRef.current||edge.target===selectedRef.current?1:.18):.6;
   const p=positions.get(selectedRef.current);if(p&&popup.current){const v=p.clone().project(camera),width=popup.current.offsetWidth||460;const height=Math.max(0,Math.min(rect.top+rect.height-12,window.innerHeight-20)-Math.max(20,rect.top+12));popup.current.style.height=height+'px';const x=Math.max(12,Math.min(rect.width-width-12,(v.x+1)*rect.width/2+18));const minY=Math.max(12,20-rect.top),maxY=Math.min(rect.height-height-12,window.innerHeight-20-rect.top-height);popup.current.style.left=x+'px';popup.current.style.top=Math.max(minY,Math.min(maxY,(-v.y+1)*rect.height/2-40))+'px';popup.current.dataset.anchor=selectedRef.current;}
   renderer.render(scene,camera);
  };
  const focus=(id:string)=>{const p=positions.get(id);if(!p)return;controls.target.copy(p);camera.position.copy(p).add(new THREE.Vector3(3,6,12));controls.update();render();};
  handle.current={focus,reset:()=>{fit();render();},render};
  const resize=()=>{renderer.setSize(element.clientWidth,element.clientHeight);camera.aspect=element.clientWidth/Math.max(1,element.clientHeight);camera.updateProjectionMatrix();render();};const observer=new ResizeObserver(resize);observer.observe(element);window.addEventListener('resize',resize);controls.addEventListener('change',render);
  let down:{x:number;y:number;pointerId:number}|null=null;const pointerDown=(e:PointerEvent)=>{if(e.button===1)e.preventDefault();down=e.button===0?{x:e.clientX,y:e.clientY,pointerId:e.pointerId}:null;};const pointerCancel=()=>{down=null;};const pointerUp=(e:PointerEvent)=>{if(e.button!==0)return;const start=down;down=null;if(!start||start.pointerId!==e.pointerId||Math.hypot(e.clientX-start.x,e.clientY-start.y)>5)return;const rect=renderer.domElement.getBoundingClientRect();const ray=new THREE.Raycaster();ray.setFromCamera(new THREE.Vector2((e.clientX-rect.left)/rect.width*2-1,-(e.clientY-rect.top)/rect.height*2+1),camera);const hit=ray.intersectObjects(nodes)[0]?.object;if(!hit)return;if(hit.userData.kind==='tag')actions.current.focusTag(hit.userData.id);else actions.current.openNote(hit.userData.id);};
  surface.addEventListener('pointerdown',pointerDown);surface.addEventListener('pointerup',pointerUp);surface.addEventListener('pointercancel',pointerCancel);resize();setReady(true);
  // No animation loop: geometry and camera render only after real input, selection or resize.
  return ()=>{poses.current.set(mode+':'+tag,{tag,position:camera.position.clone(),target:controls.target.clone()});observer.disconnect();window.removeEventListener('resize',resize);controls.removeEventListener('change',render);controls.dispose();surface.removeEventListener('pointerdown',pointerDown);surface.removeEventListener('pointerup',pointerUp);surface.removeEventListener('pointercancel',pointerCancel);labels.forEach(l=>l.element.remove());disposables.forEach(d=>d.dispose());renderer.dispose();surface.remove();handle.current=null;};
 },[layout,mode,tag,scheme]);
 useEffect(()=>{handle.current?.render();},[noteId]);
 const visibleNotes=mode==='tags'&&tag?notes.filter(n=>hasTag(n,tag)):notes;
 const anchored=!!selected&&layout.notes.some(n=>n.id===selected.id);
 return <section className="workspace-view knowledge-view" aria-labelledby="knowledge-title">
  <div className="page-heading view-heading knowledge-heading"><div><h1 id="knowledge-title">Knowledge base</h1><p><b className="mono">{notes.length}</b> canonical notes</p></div><button onClick={()=>handle.current?.reset()}><RotateCcw size={15} aria-hidden="true"/> Reset camera</button></div>
  {!notes.length?<div className="hud-panel panel-state"><p>No curated notes are available in this workspace.</p></div>:<div className="hud-panel knowledge-panel">
   <div className="panel-head scene-head">
    <div className="segmented knowledge-view-controls" role="group" aria-label="Knowledge scene views"><button aria-pressed={mode==='notes'} onClick={()=>changeMode('notes')}>Notes</button><button aria-pressed={mode==='tags'} onClick={()=>changeMode('tags')}>Tags</button></div>
    <p className="scene-hint">{mode==='notes'?'Arrows follow declared note links.':'Larger tags have more notes.'}</p>
    <div className="panel-aside"><Badge tone="cyan">{layout.notes.length} notes</Badge>{mode==='notes'?<Badge tone="amber">{layout.edges.length} links</Badge>:<Badge tone="purple">{layout.tags.length} tags</Badge>}</div>
   </div>
   <div className="scene-toolbar">{mode==='tags'&&<label>Focus tag<select value={tag} onChange={e=>focusTag(e.target.value)}><option value="">All tags</option>{tag&&!layout.tags.some(t=>t.id===tag)&&<option value={tag}>Unavailable tag: {tag}</option>}{layout.tags.map(t=><option key={t.id} value={t.id}>{t.id} · {t.count} {t.count===1?'note':'notes'}</option>)}</select></label>}<span className="scene-gestures">Left drag to orbit · middle drag to pan · wheel to zoom.</span>{selected&&<button onClick={()=>{if(anchored)handle.current?.focus(selected.id);else openNote(selected.id);}}><Focus size={16} aria-hidden="true"/> Focus selected note</button>}</div>
   {mode==='tags'&&tag&&!layout.tags.some(t=>t.id===tag)&&<p className="warning">Selected tag unavailable in current notes.</p>}
   <div ref={host} className="knowledge-scene" data-testid="knowledge-scene" data-view={mode} data-focus-tag={tag} data-note-count={layout.notes.length} data-edge-count={layout.edges.length} aria-label={'Navigable Three.js '+(mode==='notes'?'related notes':'tag')+' scene'} aria-busy={!ready&&!error}>
    {error&&<p role="alert" className="scene-error">{error}</p>}
    {anchored&&selected&&<div ref={popup} className="scene-popup" data-testid="scene-anchor">{selected.contentRef?<ReadOnlyViewer scene target={{ref:selected.contentRef,label:selected.title,type:'knowledge-note',scope:'workspace'}} onClose={()=>navigate({noteId:''})}/>:<div className="hud-panel scene-unavailable"><p>{selected.title}: content unavailable.</p><button onClick={()=>navigate({noteId:''})}>Close</button></div>}</div>}
   </div>
  </div>}
  {notes.length>0&&mode==='notes'&&(referenceDiagnostics.length>0||layout.unresolved.length>0)&&<details className="disclosure knowledge-reference-diagnostics"><summary><AlertTriangle size={14} aria-hidden="true"/>Unavailable note reference notices ({referenceDiagnostics.length+layout.unresolved.length})</summary><div className="disclosure-body bounded-list">{referenceDiagnostics.map((d,i)=><p key={i}>{d.message}{d.source&&<small className="mono"> · {d.source}</small>}</p>)}{layout.unresolved.map((r,i)=><p key={'layout'+i}><span className="mono">{r.source}</span>: declared Related Notes target unavailable.</p>)}</div></details>}
  {notes.length>0&&<details className="disclosure scene-note-directory" open><summary><BookOpen size={14} aria-hidden="true"/>Navigate {visibleNotes.length} notes{mode==='tags'&&tag?' in '+tag:''}</summary><div className="bounded-list note-directory">{visibleNotes.map(note=><div key={note.id} className="note-row"><button aria-pressed={noteId===note.id} onClick={()=>openNote(note.id)} className="note-open"><Clip text={note.title} className="note-title" focusable={false}/></button><Copyable value={note.id} className="record-id" label="Copy note ID"/><span className="note-meta"><Clip text={mode==='notes'?note.relations.filter(r=>r.type==='related_notes').length+' declared Related Notes':note.tags.join(', ')||'Untagged'} focusable={false}/><Badge tone={statusTone(note.status??null)} dot>{note.status??'status not declared'}</Badge></span></div>)}</div></details>}
 </section>;
}
