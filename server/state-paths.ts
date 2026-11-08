import { createHash } from 'node:crypto';
import { homedir } from 'node:os';
import { basename,dirname,join,resolve } from 'node:path';
import { existsSync,realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export function installationFromModule(moduleUrl:string):{sourceRoot:string;installationRoot:string} {
 const sourceRoot=resolve(dirname(fileURLToPath(moduleUrl)),'..');
 return {sourceRoot,installationRoot:basename(sourceRoot)==='lib'?dirname(sourceRoot):sourceRoot};
}
export function windowsDataRoot():string {return join(process.env.LOCALAPPDATA??join(homedir(),'AppData','Local'),'work-bundle-gui');}
/** Existing POSIX state stays package-local. Windows private state lives in a
 * stable user namespace instead of inheriting a developer workspace's ACLs. */
export function stateRootFromModule(moduleUrl:string):string {
 const {sourceRoot,installationRoot}=installationFromModule(moduleUrl);
 if(process.platform!=='win32')return join(sourceRoot,'.local');
 return installationStateRoot(installationRoot);
}
export function installationStateRoot(installationRoot:string):string {
 if(process.platform!=='win32')return join(installationRoot,'lib/.local');
 const canonical=existsSync(installationRoot)?realpathSync(installationRoot):installationRoot;
 const key=createHash('sha256').update(canonical.toLowerCase()).digest('hex').slice(0,32);
 return join(windowsDataRoot(),'installations',key);
}
