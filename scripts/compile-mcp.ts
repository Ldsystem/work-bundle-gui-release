import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { copyFile } from 'node:fs/promises';

const root=fileURLToPath(new URL('../',import.meta.url));
// Keep native runtime dependencies external so their installed prebuild lookup remains intact.
for(const name of ['mcp','runtime-cli'])await build({entryPoints:[resolve(root,`server/${name}.ts`)],outfile:resolve(root,`lib/server/${name}.js`),bundle:true,packages:'external',platform:'node',format:'esm',target:'node24',logLevel:'warning'});
for(const name of ['windows-private-state.ps1','windows-child-job.ps1'])await copyFile(resolve(root,'server',name),resolve(root,'lib/server',name));
// Runtime-neutral public modules can be imported independently of GUI entries.
for(const name of ['browser-tool-dispatcher','live-page-bridge','socket-transport'])await build({entryPoints:[resolve(root,`libraries/${name}.ts`)],outfile:resolve(root,`lib/libraries/${name}.js`),bundle:true,packages:'external',platform:'neutral',format:'esm',target:'es2023',logLevel:'warning'});
