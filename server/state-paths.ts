import { createHash } from 'node:crypto';
import { homedir } from 'node:os';
import { basename,dirname,join,resolve } from 'node:path';
import { existsSync,realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export function installationFromModule(moduleUrl:string):{sourceRoot:string;installationRoot:string} {
 const sourceRoot=resolve(dirname(fileURLToPath(moduleUrl)),'..');
 return {sourceRoot,installationRoot:basename(sourceRoot)==='lib'?dirname(sourceRoot):sourceRoot};
}
export function windowsDataRoot():string {return join(homedir(),'.work-bundle-gui');}
export function userDataRoot():string {
 if(process.platform==='win32')return windowsDataRoot();
 if(process.platform==='darwin')return join(homedir(),'Library','Application Support','work-bundle-gui');
 return join(homedir(),'.local','state','work-bundle-gui');
}
/** Private account, session, and presentation state lives outside the replaceable
 * installation directory under the OS user's private application data root,
 * keyed by the canonical installation root across macOS, Linux, and Windows. */
export function stateRootFromModule(moduleUrl:string):string {
 const {installationRoot}=installationFromModule(moduleUrl);
 return installationStateRoot(installationRoot);
}
export function installationStateRoot(installationRoot:string):string {
 const resolved=resolve(installationRoot);
 const canonical=existsSync(resolved)?realpathSync(resolved):resolved;
 const basis=process.platform==='win32'?canonical.toLowerCase():canonical;
 const key=createHash('sha256').update(basis).digest('hex').slice(0,32);
 return join(userDataRoot(),'installations',key);
}
