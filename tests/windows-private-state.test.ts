import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync,mkdtempSync,writeFileSync,rmSync,linkSync,symlinkSync,lstatSync,readFileSync } from 'node:fs';
import { join } from 'node:path';
import { windowsDataRoot } from '../server/state-paths.ts';
import { windowsPrivateState } from '../server/windows-private-state.ts';

// These are real Windows ACL/reparse tests. A POSIX mock cannot qualify them.
test('native Windows private state creates a closed directory, preserves public fixtures and refuses hardlinks/reparse points',{skip:process.platform!=='win32'},()=>{
 const parent=join(windowsDataRoot(),'tests');windowsPrivateState(parent,true);
 const root=mkdtempSync(join(parent,'private-'));
 try{
  const privateRoot=join(root,'state');windowsPrivateState(privateRoot,true);
  const file=join(privateRoot,'fixture.json');writeFileSync(file,'PUBLIC SYNTHETIC FIXTURE');
  windowsPrivateState(privateRoot,false,['fixture.json']);
  linkSync(file,join(root,'outside-link'));
  assert.throws(()=>windowsPrivateState(privateRoot,false,['fixture.json']),/UNSAFE_PRIVATE_STATE/);
  rmSync(join(root,'outside-link'));
  const target=join(root,'target');mkdirSync(target);
  const reparse=join(root,'reparse');symlinkSync(target,reparse,'junction');
  assert.throws(()=>windowsPrivateState(reparse,true),/UNSAFE_PRIVATE_STATE/);
  assert.equal(lstatSync(reparse).isSymbolicLink(),true);
  assert.equal(readFileSync(file,'utf8'),'PUBLIC SYNTHETIC FIXTURE');
 }finally{rmSync(root,{recursive:true,force:true})}
});

test('native Windows private state refuses an existing broadly readable leaf without repairing it',{skip:process.platform!=='win32'},async()=>{
 const {execFileSync}=await import('node:child_process');
 const parent=join(windowsDataRoot(),'tests');windowsPrivateState(parent,true);const root=mkdtempSync(join(parent,'acl-'));
 try{
  // Change only this owned empty fixture, never a user/configuration ancestor.
  const script="$p=$env:WB_GUI_ACL_FIXTURE;$a=[IO.Directory]::GetAccessControl($p);$r=[Security.AccessControl.FileSystemAccessRule]::new([Security.Principal.SecurityIdentifier]::new('S-1-1-0'),[Security.AccessControl.FileSystemRights]::Read,[Security.AccessControl.AccessControlType]::Allow);[void]$a.AddAccessRule($r);[IO.Directory]::SetAccessControl($p,$a)";
  execFileSync(join(process.env.SystemRoot!,'System32/WindowsPowerShell/v1.0/powershell.exe'),['-NoLogo','-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(script,'utf16le').toString('base64')],{env:{...process.env,WB_GUI_ACL_FIXTURE:root},stdio:'ignore',timeout:2000});
  assert.throws(()=>windowsPrivateState(root,true),/UNSAFE_PRIVATE_STATE/);
  assert.throws(()=>windowsPrivateState(root,false),/UNSAFE_PRIVATE_STATE/);
 }finally{rmSync(root,{recursive:true,force:true})}
});
