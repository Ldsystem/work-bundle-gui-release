import {mkdtempSync,realpathSync} from 'node:fs';
import {homedir,tmpdir} from 'node:os';
import {join} from 'node:path';
import {windowsPrivateState} from '../server/windows-private-state.ts';

/** Disposable tests never join the real GUI's default state. Canonicalize the
 * POSIX temp root so symlinked temp paths (such as macOS /var -> /private/var)
 * satisfy strict ancestor checks, and create a protected parent on Windows. */
export function privateFixtureDirectory(prefix:string):string {
 if(!/^[-A-Za-z0-9]+$/.test(prefix))throw Error('INVALID_FIXTURE_PREFIX');
 if(process.platform!=='win32')return mkdtempSync(join(realpathSync(tmpdir()),prefix));
 const parent=join(homedir(),'.work-bundle-gui-test-fixtures');
 windowsPrivateState(parent,true);
 return mkdtempSync(join(parent,prefix));
}
