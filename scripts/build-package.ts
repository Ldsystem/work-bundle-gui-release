import { build } from 'esbuild';
import { mkdtemp,mkdir,readFile,writeFile,cp,readdir,lstat,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve,join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
const root=fileURLToPath(new URL('../',import.meta.url));
const skillReferenceNames=['manual-pairing.md','tools-and-views.md','setup-and-runtime.md'];
async function regularTree(dir:string){for(const name of await readdir(dir)){const path=join(dir,name),stat=await lstat(path);if(stat.isSymbolicLink()||!stat.isFile()&&!stat.isDirectory())throw new Error('PACKAGE_ASSET_UNAVAILABLE');if(stat.isDirectory())await regularTree(path)}}
export async function buildPackage(){
 // pnpm's own launch metadata avoids asking Windows to execute a .cmd shim.
 const manager=process.env.npm_execpath;
 const pnpm=(args:string[])=>execFileSync(manager&&/\.[cm]?js$/.test(manager)?process.execPath:manager??'pnpm',manager&&/\.[cm]?js$/.test(manager)?[manager,...args]:args,{cwd:root,stdio:'inherit'});
 pnpm(['exec','tsc','--noEmit']);
 pnpm(['exec','vite','build','--outDir','../lib/dist']);
 await buildRuntimeAssets();
 await packageArchive();
}
export async function buildRuntimeAssets(){
 for(const entry of ['server/index.ts','server/account.ts','scripts/install-skill.ts'])await build({entryPoints:[resolve(root,entry)],outfile:resolve(root,'lib',entry.replace(/\.ts$/,'.js')),bundle:true,packages:'external',platform:'node',format:'esm',target:'node24',logLevel:'warning'});
 await import('./compile-mcp.ts');
 for(const name of ['storage-helper.py','windows_storage_helper.py','windows-private-state.ps1','windows-child-job.ps1'])await writeFile(join(root,'lib/server',name),await readFile(join(root,'server',name)));
 await mkdir(join(root,'lib/skills/work-bundle-gui/references'),{recursive:true});
 await writeFile(join(root,'lib/skills/work-bundle-gui/SKILL.md'),await readFile(join(root,'skills/work-bundle-gui/SKILL.md')));
 for(const name of skillReferenceNames)await writeFile(join(root,'lib/skills/work-bundle-gui/references',name),await readFile(join(root,'skills/work-bundle-gui/references',name)));
 await mkdir(join(root,'lib/rules'),{recursive:true});
 for(const name of ['work-bundle-gui-presentation.md','index.yaml'])await writeFile(join(root,'lib/rules',name),await readFile(join(root,'rules',name)));
}
export async function packageArchive(){
 const stage=await mkdtemp(join(tmpdir(),'wb-gui-package-'));
 try{
  await mkdir(join(stage,'lib/server'),{recursive:true});await mkdir(join(stage,'lib/scripts'),{recursive:true});await mkdir(join(stage,'lib/skills/work-bundle-gui/references'),{recursive:true});await mkdir(join(stage,'lib/libraries'),{recursive:true});await mkdir(join(stage,'lib/rules'),{recursive:true});await mkdir(join(stage,'hooks/antigravity'),{recursive:true});await mkdir(join(stage,'docs'),{recursive:true});
  for(const path of ['package.json','pnpm-lock.yaml','README.md','docs/live-page-libraries.md','lib/server/index.js','lib/server/account.js','lib/server/mcp.js','lib/server/runtime-cli.js','lib/server/storage-helper.py','lib/server/windows_storage_helper.py','lib/server/windows-private-state.ps1','lib/server/windows-child-job.ps1','lib/scripts/install-skill.js','lib/libraries/browser-tool-dispatcher.js','lib/libraries/live-page-bridge.js','lib/libraries/socket-transport.js','lib/rules/work-bundle-gui-presentation.md','lib/rules/index.yaml','hooks/antigravity/hooks.json','hooks/antigravity/remind-presentation.mjs','hooks/antigravity/README.md'])await writeFile(join(stage,path),await readFile(join(root,path)));
  await regularTree(join(root,'lib/dist'));await cp(join(root,'lib/dist'),join(stage,'lib/dist'),{recursive:true});
  await writeFile(join(stage,'lib/skills/work-bundle-gui/SKILL.md'),await readFile(join(root,'lib/skills/work-bundle-gui/SKILL.md')));
  for(const name of skillReferenceNames)await writeFile(join(stage,'lib/skills/work-bundle-gui/references',name),await readFile(join(root,'lib/skills/work-bundle-gui/references',name)));
  await mkdir(join(root,'artifacts'),{recursive:true});execFileSync(process.platform==='darwin'?'/usr/bin/tar':'tar',[...(process.platform==='darwin'?['--no-mac-metadata','--no-xattrs']:[]),'-czf',join(root,'artifacts/work-bundle-gui.tar.gz'),'-C',stage,'.'],{env:{...process.env,COPYFILE_DISABLE:'1'}});
  console.log('PACKAGE_BUILT artifacts/work-bundle-gui.tar.gz');
 }finally{await rm(stage,{recursive:true,force:true})}
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))void buildPackage().catch(()=>{console.error('PACKAGE_BUILD_FAILED');process.exitCode=1});
