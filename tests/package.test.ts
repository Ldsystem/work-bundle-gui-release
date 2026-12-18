import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFile, mkdtemp, rm, symlink, realpath } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { tmpdir } from 'node:os';
import { parse } from 'yaml';
import {gunzipSync} from 'node:zlib';

const archive = resolve('artifacts/work-bundle-gui.tar.gz');
const libraryNames = ['browser-tool-dispatcher', 'live-page-bridge', 'socket-transport'];
const libraryFiles = libraryNames.map(name => `lib/libraries/${name}.js`);
const skillReferenceFiles = [
  'lib/skills/work-bundle-gui/references/manual-pairing.md',
  'lib/skills/work-bundle-gui/references/tools-and-views.md',
  'lib/skills/work-bundle-gui/references/setup-and-runtime.md',
];
const allowedFiles = [
  'package.json', 'pnpm-lock.yaml', 'README.md', 'docs/live-page-libraries.md',
  'lib/server/index.js', 'lib/server/account.js', 'lib/server/mcp.js', 'lib/server/runtime-cli.js', 'lib/server/storage-helper.py', 'lib/server/windows_storage_helper.py', 'lib/server/windows-private-state.ps1', 'lib/server/windows-child-job.ps1',
  'lib/scripts/install-skill.js', 'lib/skills/work-bundle-gui/SKILL.md', ...skillReferenceFiles, ...libraryFiles,
  'lib/rules/work-bundle-gui-presentation.md', 'lib/rules/index.yaml',
  'hooks/antigravity/hooks.json', 'hooks/antigravity/remind-presentation.mjs', 'hooks/antigravity/README.md',
];

test('archive contains compiled runtime, independent libraries, GUI rule, docs and locked dependency inputs', async () => {
  // BSD tar's listing hides AppleDouble files on macOS; inspect raw records
  // so the allowlist also observes the files Windows will actually extract.
  const tar=gunzipSync(await readFile(archive)),names:string[]=[];
  for(let offset=0;offset+512<=tar.length;){
   const header=tar.subarray(offset,offset+512);if(header.every(byte=>byte===0))break;
   const field=(start:number,length:number)=>header.subarray(start,start+length).toString('utf8').split('\0')[0];
   const name=(field(345,155)?field(345,155)+'/':'')+field(0,100),size=parseInt(field(124,12).trim()||'0',8),type=field(156,1);
   assert.ok(Number.isSafeInteger(size)&&size>=0&&offset+512+size<=tar.length,'valid package tar record');
   if(['','0','5','7'].includes(type))names.push(name.replace(/^\.\//,''));
   if(type==='x'||type==='g')assert.doesNotMatch(tar.subarray(offset+512,offset+512+size).toString('utf8'),/(?:LIBARCHIVE|SCHILY)\.xattr\./,'platform file metadata must not enter the package');
   offset+=512+Math.ceil(size/512)*512;
  }
  assert.ok(names.every(path => !/(^|\/)(\.local|credentials|node_modules|\.git|runtime)(\/|$)/.test(path)));
  const files = names.filter(path => path && !path.endsWith('/'));
  for (const path of files) assert.ok(allowedFiles.includes(path) || path.startsWith('lib/dist/'), path);
  for (const path of [...allowedFiles, 'lib/dist/index.html']) assert.ok(files.includes(path), path);
  assert.ok(files.every(path => !path.endsWith('.ts') && !path.endsWith('.tsx')));

  const target = await mkdtemp(join(tmpdir(), 'wb-extract-check-'));
  try {
    execFileSync('tar', ['-xzf', archive, '-C', target]);
    const manifest = JSON.parse(await readFile(join(target, 'package.json'), 'utf8'));
    assert.equal(manifest.engines.node, '>=24.0.0');
    assert.match(manifest.packageManager,/^pnpm@\d+\.\d+\.\d+$/);assert.equal(manifest.workBundleToolchain.python,'3.13');
    for(const name of ['windows-private-state.ps1','windows-child-job.ps1','windows_storage_helper.py'])assert.equal(await readFile(join(target,'lib/server',name),'utf8'),await readFile(resolve('server',name),'utf8'));
    for (const name of ['core', 'server', 'client']) assert.equal(manifest.dependencies[`@modelcontextprotocol/${name}`], '2.3.1');
    for (const name of ['socket.io', 'socket.io-client']) assert.ok(manifest.dependencies[name], name);
    assert.equal(manifest.scripts.start, 'node lib/server/index.js');
    assert.equal(manifest.scripts['ensure:runtime'], 'node lib/server/runtime-cli.js');
    assert.equal(manifest.dependencies['fs-native-extensions'], '1.5.1');
    for (const path of ['lib/server/index.js', 'lib/server/account.js', 'lib/server/mcp.js', 'lib/server/runtime-cli.js', ...libraryFiles]) {
      const code = await readFile(join(target, path), 'utf8');
      assert.doesNotMatch(code, /(?:from|import\()\s*["'][^"']+\.tsx?["']/);
    }
    // Native package internals must resolve from the installed dependency, not from an esbuild bundle.
    for (const path of ['lib/server/index.js', 'lib/server/mcp.js', 'lib/server/runtime-cli.js']) {
      const code = await readFile(join(target, path), 'utf8');
      assert.match(code, /["']fs-native-extensions["']/);
      assert.doesNotMatch(code, /node_modules\/fs-native-extensions\//);
    }
    assert.match(await readFile(join(target, 'lib/skills/work-bundle-gui/SKILL.md'), 'utf8'), /name: work-bundle-gui/);
    for (const refFile of ['manual-pairing.md', 'tools-and-views.md', 'setup-and-runtime.md']) {
      assert.equal(
        await readFile(join(target, 'lib/skills/work-bundle-gui/references', refFile), 'utf8'),
        await readFile(resolve('skills/work-bundle-gui/references', refFile), 'utf8'),
      );
    }
    for (const hookFile of ['hooks.json', 'remind-presentation.mjs', 'README.md']) {
      assert.equal(await readFile(join(target, 'hooks/antigravity', hookFile), 'utf8'), await readFile(resolve('hooks/antigravity', hookFile), 'utf8'));
    }
    const rule = await readFile(join(target, 'lib/rules/work-bundle-gui-presentation.md'), 'utf8');
    const ruleIndex = await readFile(join(target, 'lib/rules/index.yaml'), 'utf8');
    const frontMatter = rule.match(/^---\n([\s\S]+?)\n---\n/)?.[1];
    assert.ok(frontMatter, 'GUI rule front matter');
    const metadata = parse(frontMatter);
    assert.equal(metadata.id, 'work-bundle-gui-presentation');
    assert.equal(metadata.enforcement, 'mandatory');
    assert.equal(metadata.load, 'conditional');
    assert.deepEqual(metadata.requires, []);
    const expectedChecksum = createHash('sha256').update(rule.replace(/\r\n/g, '\n').replace(/\r/g, '\n')).digest('hex').slice(0, 12);
    assert.deepEqual(parse(ruleIndex), {rules: [{...metadata, path: 'work-bundle-gui-presentation.md', checksum: expectedChecksum}]}, 'index mirrors all rule metadata and LF checksum');

    // Reuse this checkout's prepared declared dependencies instead of an install replay.
    await symlink(resolve('node_modules'), join(target, 'node_modules'), process.platform==='win32'?'junction':'dir');
    const storageRoot=await mkdtemp(join(tmpdir(),'wb-package-storage-'));
    try{
      const measured=JSON.parse(execFileSync('uv',['run','--offline','--no-project','--python','3.13','--script',join(target,'lib/server/storage-helper.py'),await realpath(storageRoot),'20000','1500'],{encoding:'utf8',stdio:['ignore','pipe','ignore']}));
      assert.equal(measured.state,'available');assert.equal(measured.totalBytes,0,'packaged helper runs from its extracted location');
    }finally{await rm(storageRoot,{recursive:true,force:true})}
    const publicExports = ['BrowserToolDispatcher', 'LivePageBridge', 'SocketMcpTransport'];
    for (const [index, path] of libraryFiles.entries()) {
      const exported = await import(pathToFileURL(join(target, path)).href);
      assert.equal(typeof exported[publicExports[index]], 'function', `${path} public entry`);
    }
  } finally {
    await rm(target, { recursive: true, force: true });
  }
});
