import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import type {InteractionState} from '../shared/interaction.ts';
import {ChannelStatusBanner,InteractionStatus} from '../src/components/InteractionStatus.tsx';

const channelId='a'.repeat(32);
const baseCallbacks={
 approve:async()=>{},
 detach:async()=>{},
 takeover:async()=>{},
 leaveChannel:()=>{},
 onRequireFullSignIn:()=>{},
};

const ALL_STATES:Array<{
 id:string;
 expectedTone:string;
 state:InteractionState;
 workspaceName?:string;
 scopedPresentation?:boolean;
}>=[
 {id:'controlled',expectedTone:'controlled',state:{status:'controlled',mode:'channel',channelId,owner:'agent-1',workspaceId:'wb-alpha',expiresAt:Date.now()+60_000},workspaceName:'Workspace Alpha'},
 {id:'available',expectedTone:'available',state:{status:'available',reference:'wbgui1.ready'}},
 {id:'awaiting-approval',expectedTone:'warning',state:{status:'awaiting-approval',reference:'wbgui1.wait',prompt:{requestRef:'req-1',owner:'agent-2',workspaceId:'wb-alpha',expiresAt:Date.now()+60_000}}},
 {id:'CHANNEL_OCCUPIED',expectedTone:'warning',state:{status:'available',mode:'channel',channelId,reason:'CHANNEL_OCCUPIED'}},
 {id:'CHANNEL_TAKEN_OVER',expectedTone:'warning',state:{status:'available',mode:'channel',channelId,reason:'CHANNEL_TAKEN_OVER'}},
 {id:'CHANNEL_REVOKED',expectedTone:'error',state:{status:'unavailable',mode:'channel',channelId,reason:'CHANNEL_REVOKED'}},
 {id:'CHANNEL_ROUTE_REQUIRED',expectedTone:'error',state:{status:'unavailable',mode:'channel',channelId,reason:'CHANNEL_ROUTE_REQUIRED'}},
 {id:'CHANNEL_UNAVAILABLE',expectedTone:'error',state:{status:'unavailable',mode:'channel',channelId,reason:'CHANNEL_UNAVAILABLE'}},
 {id:'disconnected',expectedTone:'disconnected',state:{status:'disconnected'}},
 {id:'unavailable',expectedTone:'unavailable',state:{status:'unavailable'}},
];

function splitHeaderAndDialog(html:string):{header:string;dialog:string}{
 const dialogStart=html.indexOf('<dialog ');
 assert.ok(dialogStart>0,'expected rendered interaction-dialog element');
 return {header:html.slice(0,dialogStart),dialog:html.slice(dialogStart)};
}

function readAttr(tag:string,name:string):string|null{
 const match=new RegExp(`\\b${name}="([^"]*)"`).exec(tag);
 return match?match[1]:null;
}

test('InteractionStatus renders one unified header trigger with distinct icon, tone, indicator, and metadata for every connection state',()=>{
 const stateIds=new Set<string>();
 const iconClasses=new Set<string>();
 const iconSvgs=new Set<string>();
 const ariaLabels=new Set<string>();
 const titles=new Set<string>();

 for(const entry of ALL_STATES){
  const html=renderToStaticMarkup(createElement(InteractionStatus,{
   ...baseCallbacks,
   state:entry.state,
   workspaceName:entry.workspaceName,
   scopedPresentation:entry.scopedPresentation,
  }));
  const {header}=splitHeaderAndDialog(html);
  const headerButtons=header.match(/<button\b/g)??[];
  assert.equal(headerButtons.length,1,`${entry.id}: expected exactly one header button outside dialog`);

  const openTagMatch=/<button\b[^>]*>/.exec(header);
  assert.ok(openTagMatch,`${entry.id}: missing trigger opening tag`);
  const openTag=openTagMatch[0];
  assert.equal(readAttr(openTag,'type'),'button',`${entry.id}: trigger must be type="button"`);
  assert.equal(readAttr(openTag,'aria-haspopup'),'dialog',`${entry.id}: trigger must declare aria-haspopup="dialog"`);

  const className=readAttr(openTag,'class')??'';
  assert.match(className,/\bheader-badge\b/,entry.id);
  assert.match(className,/\binteraction-trigger\b/,entry.id);
  assert.match(className,new RegExp(`\\bis-${entry.expectedTone}\\b`),`${entry.id}: expected tone is-${entry.expectedTone}, got "${className}"`);

  const connState=readAttr(openTag,'data-connection-state');
  assert.equal(connState,entry.id,`${entry.id}: mismatched data-connection-state`);
  stateIds.add(connState!);

  const ariaLabel=readAttr(openTag,'aria-label')??'';
  const title=readAttr(openTag,'title')??'';
  assert.ok(ariaLabel.length>0,`${entry.id}: missing aria-label`);
  assert.ok(title.length>0,`${entry.id}: missing title`);
  ariaLabels.add(ariaLabel);
  titles.add(title);

  const labelMatch=/<span class="interaction-label">([^<]*)<\/span>/.exec(header);
  assert.ok(labelMatch&&labelMatch[1].length>0,`${entry.id}: missing interaction-label text`);
  assert.ok(ariaLabel.includes(labelMatch[1]),`${entry.id}: aria-label "${ariaLabel}" should contain visible label "${labelMatch[1]}"`);
  assert.ok(title.includes(labelMatch[1]),`${entry.id}: title "${title}" should contain visible label "${labelMatch[1]}"`);

  const detailsIndex=header.indexOf('<span class="badge-details"><span><span class="interaction-label">');
  assert.ok(detailsIndex>0,`${entry.id}: expected zero-padding wrapper span inside badge-details`);

  const iconMatch=/<span class="badge-icon">([\s\S]*?)<\/span><span class="badge-details">/.exec(header);
  assert.ok(iconMatch,`${entry.id}: missing badge-icon container before badge-details`);
  const iconSlot=iconMatch[1];
  assert.match(iconSlot,/class="interaction-status-dot"/,`${entry.id}: status indicator must stay inside badge-icon so it remains visible while collapsed`);

  const svgMatch=/<svg\b[^>]*>[\s\S]*<\/svg>/.exec(iconSlot);
  assert.ok(svgMatch,`${entry.id}: missing Lucide SVG icon`);
  assert.match(svgMatch[0],/\baria-hidden="true"/,`${entry.id}: icon SVG must be aria-hidden`);
  const lucideClass=/\blucide-([a-z0-9-]+)\b/.exec(svgMatch[0]);
  assert.ok(lucideClass,`${entry.id}: expected lucide-* icon class`);
  iconClasses.add(lucideClass[1]);
  iconSvgs.add(svgMatch[0]);
 }

 assert.equal(stateIds.size,ALL_STATES.length);
 assert.equal(iconClasses.size,ALL_STATES.length,'every connection state must map to a distinct Lucide icon class');
 assert.equal(iconSvgs.size,ALL_STATES.length,'every connection state must render a distinct Lucide SVG');
 assert.equal(ariaLabels.size,ALL_STATES.length,'every connection state must have a distinct aria-label');
 assert.equal(titles.size,ALL_STATES.length,'every connection state must have a distinct title');
});

test('InteractionStatus resolves movedToAnotherTab, promptless awaiting-approval, and manual controlled variants consistently',()=>{
 const movedHtml=renderToStaticMarkup(createElement(InteractionStatus,{
  ...baseCallbacks,
  state:{status:'disconnected',mode:'channel',channelId,movedToAnotherTab:true},
 }));
 assert.match(movedHtml,/data-connection-state="CHANNEL_TAKEN_OVER"/);

 const pendingHtml=renderToStaticMarkup(createElement(InteractionStatus,{
  ...baseCallbacks,
  state:{status:'awaiting-approval'},
 }));
 assert.match(pendingHtml,/data-connection-state="awaiting-approval"/);
 assert.match(pendingHtml,/aria-label="Approval needed"/);

 const manualHtml=renderToStaticMarkup(createElement(InteractionStatus,{
  ...baseCallbacks,
  workspaceName:'Docs',
  state:{status:'controlled',mode:'manual',owner:'agent-1',expiresAt:Date.now()+60_000},
 }));
 assert.match(manualHtml,/data-connection-state="controlled"/);
 assert.match(manualHtml,/Connected · Docs/);
});

test('InteractionStatus dialog and ChannelStatusBanner retain disconnect, approval, takeover, and leave actions',()=>{
 const controlled=splitHeaderAndDialog(renderToStaticMarkup(createElement(InteractionStatus,{
  ...baseCallbacks,
  state:{status:'controlled',mode:'channel',channelId,owner:'agent-1',expiresAt:Date.now()+60_000},
 })));
 assert.doesNotMatch(controlled.header,/Disconnect agent/);
 assert.match(controlled.dialog,/Disconnect agent/);

 const awaiting=splitHeaderAndDialog(renderToStaticMarkup(createElement(InteractionStatus,{
  ...baseCallbacks,
  state:{status:'awaiting-approval',prompt:{requestRef:'req-1',owner:'agent-2',workspaceId:'wb-alpha',expiresAt:Date.now()+60_000}},
 })));
 assert.match(awaiting.dialog,/Decline/);
 assert.match(awaiting.dialog,/Allow presentation/);

 for(const reason of ['CHANNEL_OCCUPIED','CHANNEL_TAKEN_OVER'] as const){
  const state:InteractionState={status:'available',mode:'channel',channelId,reason};
  const {header,dialog}=splitHeaderAndDialog(renderToStaticMarkup(createElement(InteractionStatus,{...baseCallbacks,state})));
  const banner=renderToStaticMarkup(createElement(ChannelStatusBanner,{state,takeover:baseCallbacks.takeover,leaveChannel:baseCallbacks.leaveChannel}));
  assert.doesNotMatch(header,/Take over in this tab|Leave channel/,reason);
  assert.match(dialog,/Take over in this tab/,reason);
  assert.match(dialog,/Leave channel/,reason);
  assert.match(banner,/Take over in this tab/,reason);
  assert.match(banner,/Leave channel/,reason);
 }

 for(const reason of ['CHANNEL_REVOKED','CHANNEL_ROUTE_REQUIRED','CHANNEL_UNAVAILABLE'] as const){
  const state:InteractionState={status:'unavailable',mode:'channel',channelId,reason};
  const {header,dialog}=splitHeaderAndDialog(renderToStaticMarkup(createElement(InteractionStatus,{...baseCallbacks,state})));
  const banner=renderToStaticMarkup(createElement(ChannelStatusBanner,{state,takeover:baseCallbacks.takeover,leaveChannel:baseCallbacks.leaveChannel}));
  assert.doesNotMatch(header,/Take over in this tab|Leave channel/,reason);
  assert.match(dialog,/Leave channel/,reason);
  assert.doesNotMatch(dialog,/Take over in this tab/,reason);
  assert.match(banner,/Leave channel/,reason);
  assert.doesNotMatch(banner,/Take over in this tab/,reason);
 }
});

test('styles.css defines symmetric 32x32 collapsible header badges, hover/focus expansion, reduced motion, and scoped badge styling',()=>{
 const css=readFileSync(resolve('src/styles.css'),'utf8');
 const ruleBody=(selectorPattern:string):string=>{
  const match=new RegExp(`^${selectorPattern}\\s*\\{([^}]*)\\}`,'m').exec(css);
  assert.ok(match,`expected top-level CSS rule matching ${selectorPattern}`);
  return match[1];
 };

 const headerBadge=ruleBody('\\.header-badge');
 assert.match(headerBadge,/gap:\s*0\b/);
 assert.match(headerBadge,/padding:\s*0\b/);
 assert.match(headerBadge,/border-radius:\s*var\(--radius-pill\)/);
 assert.match(headerBadge,/height:\s*32px\b/);

 const badgeIcon=ruleBody('\\.header-badge\\s+\\.badge-icon');
 assert.match(badgeIcon,/width:\s*30px\b/);
 assert.match(badgeIcon,/height:\s*30px\b/);
 assert.match(badgeIcon,/flex:\s*0 0 30px\b/);
 assert.match(badgeIcon,/padding:\s*0\b/);

 const badgeDetails=ruleBody('\\.badge-details');
 assert.match(badgeDetails,/display:\s*grid\b/);
 assert.match(badgeDetails,/grid-template-columns:\s*0fr\b/);
 assert.match(badgeDetails,/opacity:\s*0\b/);
 assert.match(badgeDetails,/transition:[^;]*grid-template-columns/);
 assert.match(badgeDetails,/transition:[^;]*opacity/);

 const badgeDetailsChild=ruleBody('\\.badge-details\\s*>\\s*\\*');
 assert.match(badgeDetailsChild,/min-width:\s*0\b/);
 assert.match(badgeDetailsChild,/overflow:\s*hidden\b/);

 assert.match(css,/\.header-badge:has\(:focus-visible\)\s*\.badge-details[^{]*\{[^}]*grid-template-columns:\s*1fr[^}]*opacity:\s*1/);
 assert.match(css,/\.header-badge:focus-visible\s*\.badge-details[^{]*\{[^}]*grid-template-columns:\s*1fr[^}]*opacity:\s*1/);
 assert.match(css,/@media\s*\(\s*hover:\s*hover\s*\)\s*\{[^}]*\.header-badge:hover\s*\.badge-details\s*\{[^}]*grid-template-columns:\s*1fr[^}]*opacity:\s*1/);
 assert.match(css,/@media\s*\(\s*hover:\s*none\s*\)\s*\{[^}]*\.header-badge:focus-within\s*\.badge-details\s*\{[^}]*grid-template-columns:\s*1fr[^}]*opacity:\s*1/);
 assert.match(css,/@media\s*\(\s*prefers-reduced-motion:\s*reduce\s*\)\s*\{[^}]*\.badge-details[^{]*\{[^}]*transition:\s*none/);

 const trigger=ruleBody('\\.interaction-trigger');
 assert.match(trigger,/padding:\s*0\s*(?:;|$)/);
 assert.match(trigger,/height:\s*32px\b/);
 assert.match(trigger,/border:\s*1px solid\b/);

 for(const tone of ['controlled','available','warning','error','disconnected','unavailable']){
  const body=ruleBody(`\\.interaction-trigger\\.is-${tone}`);
  assert.doesNotMatch(body,/\bpadding(?:-inline|-left|-right)?:/,`is-${tone} must not add horizontal padding`);
  assert.doesNotMatch(body,/\b(?:width|height):/,`is-${tone} must not alter collapsed 32x32 geometry`);
 }

 const dot=ruleBody('\\.interaction-status-dot');
 assert.match(dot,/position:\s*absolute\b/);

 const scoped=ruleBody('\\.scoped-presentation-badge');
 assert.match(scoped,/display:\s*inline-flex\b/);
 assert.match(scoped,/height:\s*32px\b/);
 assert.match(scoped,/border-radius:\s*var\(--radius-pill\)/);
 assert.match(scoped,/white-space:\s*nowrap\b/);
});
