import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { mkdtemp, mkdir, writeFile, symlink, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { safeRead, noteMetadata, ContentStore } from '../server/safe-read.ts';
test('existing synthetic protected files are excluded before open/read/cache; symlink escapes are excluded',async()=>{
 const root=await mkdtemp(join(tmpdir(),'wb-safe-'));const outside=await mkdtemp(join(tmpdir(),'wb-outside-'));
 try {
  await writeFile(join(root,'source.ts'),'export const ok=1;');
  const protectedPaths=['credentials/credentials.yaml','.work-bundle/runtime/dump.md','.git/config.json','.env','.env.local','private.key','data.sqlite3'];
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
