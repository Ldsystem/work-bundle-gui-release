import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
const root=fileURLToPath(new URL('../',import.meta.url));
await build({entryPoints:[resolve(root,'server/mcp.ts')],outfile:resolve(root,'lib/server/mcp.js'),bundle:true,packages:'external',platform:'node',format:'esm',target:'node24',logLevel:'warning'});
