import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { installationFromModule } from './state-paths.ts';
/** The shipped manifest owns tool selection for source and compiled commands.
 * Read only when a Python operation is requested, never during GUI startup. */
export function pythonVersion():string {
 const {installationRoot}=installationFromModule(import.meta.url);
 const manifest=JSON.parse(readFileSync(join(installationRoot,'package.json'),'utf8'));
 const version=manifest.workBundleToolchain?.python;
 if(typeof version!=='string'||!/^3\.\d+$/.test(version))throw Error('TOOLCHAIN_UNAVAILABLE');
 return version;
}
