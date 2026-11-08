import {mkdtempSync} from 'node:fs';
import {homedir,tmpdir} from 'node:os';
import {join} from 'node:path';
import {windowsPrivateState} from '../server/windows-private-state.ts';

/** Disposable tests never join the real GUI's default state. Windows' normal
 * Temp/AppData ancestry can be writable by other principals, so create a
 * separate protected fixture parent with the same native creation boundary. */
export function privateFixtureDirectory(prefix:string):string {
 if(!/^[-A-Za-z0-9]+$/.test(prefix))throw Error('INVALID_FIXTURE_PREFIX');
 if(process.platform!=='win32')return mkdtempSync(join(tmpdir(),prefix));
 const parent=join(homedir(),'.work-bundle-gui-test-fixtures');
 windowsPrivateState(parent,true);
 return mkdtempSync(join(parent,prefix));
}
