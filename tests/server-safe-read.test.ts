import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { mkdtemp, mkdir, writeFile, symlink, link, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { safeRead, noteMetadata, ContentStore } from '../server/safe-read.ts';
test('existing synthetic protected files are excluded before open/read/cache; symlink escapes are excluded',async()=>{
 const root=await mkdtemp(join(tmpdir(),'wb-safe-'));const outside=await mkdtemp(join(tmpdir(),'wb-outside-'));
 try {
  await writeFile(join(root,'source.ts'),'export const ok=1;');
  const protectedPaths=['credentials/credentials.yaml','.work-bundle/runtime/dump.md','.git/config.json','.ssh/id_rsa.txt','.gnupg/pubring.txt','.env','.env.local','private.key','data.sqlite3'];
  for(const p of protectedPaths){await mkdir(join(root,p,'..'),{recursive:true});await writeFile(join(root,p),'SYNTHETIC_PROTECTED_CANARY');}
  await writeFile(join(outside,'outside.ts'),'SYNTHETIC_OUTSIDE_CANARY');await symlink(join(outside,'outside.ts'),join(root,'escape.ts'));await symlink(outside,join(root,'external'));
  const original=fs.openSync;let opened=0;fs.openSync=((...args:any[])=>{opened++;return (original as any)(...args)}) as typeof fs.openSync;syncBuiltinESMExports();
  try {const store=new ContentStore();for(const rel of [...protectedPaths,'../outside.md','/etc/passwd','escape.ts','external/outside.ts']){await assert.rejects(()=>safeRead(root,rel));assert.equal(store.register(root,rel,'project-file','Synthetic'),undefined)}assert.equal(opened,0,'all denied before content file open');}
  finally{fs.openSync=original;syncBuiltinESMExports()}
  assert.equal(await safeRead(root,'source.ts'),'export const ok=1;');
 }finally{await rm(root,{recursive:true,force:true});await rm(outside,{recursive:true,force:true})}
});
test('confidential note stops at metadata boundary; allowed UTF8 metadata and body remain exact',async()=>{
 const root=await mkdtemp(join(tmpdir(),'wb-note-'));try{
  const header='---\nid: secret\ntitle: 中文标题\nsensitivity: confidential\n---\n';await writeFile(join(root,'private.md'),header+'SYNTHETIC_BODY_CANARY');
  const original=fs.readSync;let bytes=0;fs.readSync=((...args:any[])=>{const n=(original as any)(...args);bytes+=n;return n}) as typeof fs.readSync;syncBuiltinESMExports();
  try{await assert.rejects(()=>safeRead(root,'private.md','note'));assert.equal(bytes,Buffer.byteLength(header),'no confidential body bytes read');bytes=0;assert.throws(()=>noteMetadata(root,'private.md'));assert.equal(bytes,Buffer.byteLength(header));}
  finally{fs.readSync=original;syncBuiltinESMExports()}
  const text='---\nid: normal\ntitle: 中文标题\nsensitivity: normal\n---\n正文 🌱';await writeFile(join(root,'allowed.md'),text);assert.equal(noteMetadata(root,'allowed.md').title,'中文标题');assert.equal(await safeRead(root,'allowed.md','note'),text);
 }finally{await rm(root,{recursive:true,force:true})}
});
test('repeated metadata reads are bounded while changed files and CRLF content retain the metadata gate',async()=>{
 const root=await mkdtemp(join(tmpdir(),'wb-note-buffer-'));try{
  const header='---\r\nid: buffered\r\ntitle: 中文 🌱\r\nsummary: '+ 'x'.repeat(8000)+'\r\nsensitivity: normal\r\n---\r\n';
  const text=header+'Exact body 🌱\r\n';await writeFile(join(root,'note.md'),text);
  assert.equal(noteMetadata(root,'note.md').title,'中文 🌱');
  const original=fs.readSync;let calls=0,bytes=0;fs.readSync=((...args:any[])=>{calls++;const n=(original as any)(...args);bytes+=n;return n}) as typeof fs.readSync;syncBuiltinESMExports();
  try{
   for(let i=0;i<3;i++)assert.equal(noteMetadata(root,'note.md').title,'中文 🌱');
   assert.ok(calls<32,'unchanged metadata must not perform one read syscall per byte on every observation');
   assert.equal(await safeRead(root,'note.md','note'),text,'buffered metadata must not duplicate or drop body bytes');
   const changed='---\nid: buffered\nsensitivity: confidential\n---\n';await writeFile(join(root,'note.md'),changed+'NEVER_READ_BODY');bytes=0;
   assert.throws(()=>noteMetadata(root,'note.md'));assert.equal(bytes,Buffer.byteLength(changed),'a changed boundary cannot reuse the old length or read confidential body bytes');
  }finally{fs.readSync=original;syncBuiltinESMExports();}
 }finally{await rm(root,{recursive:true,force:true});}
});
test('multiply-linked synthetic aliases are excluded before open, read or content registration',async()=>{
 const root=await realpath(await mkdtemp(join(tmpdir(),'wb-safe-hardlink-')));
 try{
  await mkdir(join(root,'credentials'));await writeFile(join(root,'credentials/synthetic.txt'),'SYNTHETIC_PROTECTED_FIXTURE');await link(join(root,'credentials/synthetic.txt'),join(root,'alias.txt'));
  assert.ok(fs.statSync(join(root,'alias.txt')).nlink>1);
  const originalOpen=fs.openSync,originalRead=fs.readSync;let opens=0,reads=0;
  fs.openSync=((...args:any[])=>{opens++;return (originalOpen as any)(...args)}) as typeof fs.openSync;
  fs.readSync=((...args:any[])=>{reads++;return (originalRead as any)(...args)}) as typeof fs.readSync;syncBuiltinESMExports();
  try{await assert.rejects(()=>safeRead(root,'alias.txt'));const store=new ContentStore();assert.equal(store.register(root,'alias.txt','project-file','Synthetic'),undefined);const ref=store.declare(root,'alias.txt','project-file','Synthetic')!;await assert.rejects(()=>store.get(ref));assert.equal(opens,0);assert.equal(reads,0);}
  finally{fs.openSync=originalOpen;fs.readSync=originalRead;syncBuiltinESMExports()}
 }finally{await rm(root,{recursive:true,force:true})}
});
test('opened descriptors reject link-count or size changes before reading and always close',async()=>{
 for(const change of ['hardlink','oversized'] as const){
  const root=await realpath(await mkdtemp(join(tmpdir(),'wb-safe-descriptor-'))),target=join(root,'source.txt');
  try{
   await writeFile(target,'Synthetic regular source');await mkdir(join(root,'credentials'));
   const originalOpen=fs.openSync,originalRead=fs.readSync;let fd:number|undefined,reads=0,changed=false;
   fs.openSync=((path:any,...args:any[])=>{if(path===target&&!changed){changed=true;if(change==='hardlink')fs.linkSync(target,join(root,'credentials/alias.txt'));else fs.appendFileSync(target,Buffer.alloc(2*1024*1024));}const opened=(originalOpen as any)(path,...args);if(path===target)fd=opened;return opened}) as typeof fs.openSync;
   fs.readSync=((...args:any[])=>{reads++;return (originalRead as any)(...args)}) as typeof fs.readSync;syncBuiltinESMExports();
   try{await assert.rejects(()=>safeRead(root,'source.txt'));assert.equal(reads,0,'descriptor guard rejects before body bytes');assert.notEqual(fd,undefined);assert.throws(()=>fs.fstatSync(fd!),{code:'EBADF'});}
   finally{fs.openSync=originalOpen;fs.readSync=originalRead;syncBuiltinESMExports()}
  }finally{await rm(root,{recursive:true,force:true})}
 }
});
test('a regular-to-FIFO race fails promptly without reading or blocking the application',{skip:process.platform==='win32'},async()=>{
 const root=await realpath(await mkdtemp(join(tmpdir(),'wb-safe-fifo-'))),target=join(root,'raced.txt');await writeFile(target,'Synthetic regular source');
 // Keep a blocking-open regression inside a disposable process. Its watchdog
 // bounds RED as well as GREEN, rather than risking the test application's loop.
 const script=`import fs from 'node:fs';import {execFileSync} from 'node:child_process';import {syncBuiltinESMExports} from 'node:module';import {safeRead} from ${JSON.stringify(new URL('../server/safe-read.ts',import.meta.url).href)};const root=${JSON.stringify(root)},target=${JSON.stringify(target)},open=fs.openSync,read=fs.readSync;let swapped=false,reads=0,fd;fs.openSync=function(path,...args){if(path===target&&!swapped){swapped=true;fs.unlinkSync(target);execFileSync('mkfifo',[target],{stdio:'ignore'});process.stdout.write('READY\\n')}const result=open.call(this,path,...args);if(path===target)fd=result;return result};fs.readSync=function(...args){reads++;return read.call(this,...args)};syncBuiltinESMExports();let closed=false;try{await safeRead(root,'raced.txt')}catch(error){closed=error?.code==='CONTENT_UNAVAILABLE'||error?.code==='CONTENT_EXCLUDED'}let descriptorClosed=false;try{fs.fstatSync(fd)}catch(error){descriptorClosed=error?.code==='EBADF'}process.stdout.write(JSON.stringify({closed,reads,descriptorClosed})+'\\n');`;
 let watchdog=false,ready=false,result:{closed:boolean;reads:number;descriptorClosed:boolean}|undefined;
 try{
  const child=spawn(process.execPath,['--import','tsx','--input-type=module','-e',script],{cwd:process.cwd(),stdio:['ignore','pipe','ignore']});let output='',boundary:ReturnType<typeof setTimeout>|undefined;
  const kill=()=>{watchdog=true;child.kill('SIGKILL')},deadline=setTimeout(kill,3000);
  child.stdout.on('data',chunk=>{output+=chunk.toString();if(!ready&&output.includes('READY\n')){ready=true;boundary=setTimeout(kill,500)}});
  try{await new Promise<void>((done,reject)=>{child.once('error',reject);child.once('close',()=>done())});for(const line of output.split('\n'))if(line.startsWith('{'))result=JSON.parse(line);}
  finally{clearTimeout(deadline);if(boundary)clearTimeout(boundary);child.kill('SIGKILL')}
  assert.equal(ready,true);assert.equal(watchdog,false,'FIFO admission must not require killing a blocked process');assert.deepEqual(result,{closed:true,reads:0,descriptorClosed:true});
 }finally{await rm(root,{recursive:true,force:true})}
});
