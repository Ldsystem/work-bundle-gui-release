import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { copyFile, mkdir, writeFile } from 'node:fs/promises';
import { buildPresentationAppDocument } from '../server/mcp-app.ts';
import { PRESENTATION_CARD_STYLES } from '../src/mcp-app/presentation-card.ts';

const root=fileURLToPath(new URL('../',import.meta.url));
// Keep native runtime dependencies external so their installed prebuild lookup remains intact.
for(const name of ['mcp','runtime-cli'])await build({entryPoints:[resolve(root,`server/${name}.ts`)],outfile:resolve(root,`lib/server/${name}.js`),bundle:true,packages:'external',platform:'node',format:'esm',target:'node24',logLevel:'warning'});
for(const name of ['windows-private-state.ps1','windows-child-job.ps1'])await copyFile(resolve(root,'server',name),resolve(root,'lib/server',name));
// Self-contained single-file SEP-1865 MCP App HTML asset (inline CSS + inline IIFE script, zero external fetches).
const appBundle=await build({entryPoints:[resolve(root,'src/mcp-app/presentation-card.ts')],bundle:true,write:false,platform:'browser',format:'iife',target:'es2022',minify:true,logLevel:'warning'});
const appScript=appBundle.outputFiles[0]?.text??'';
await mkdir(resolve(root,'lib/server'),{recursive:true});
await writeFile(resolve(root,'lib/server/mcp-app-presentation.html'),buildPresentationAppDocument(appScript,PRESENTATION_CARD_STYLES),'utf8');
// Runtime-neutral public modules can be imported independently of GUI entries.
for(const name of ['browser-tool-dispatcher','live-page-bridge','socket-transport'])await build({entryPoints:[resolve(root,`libraries/${name}.ts`)],outfile:resolve(root,`lib/libraries/${name}.js`),bundle:true,packages:'external',platform:'neutral',format:'esm',target:'es2023',logLevel:'warning'});
