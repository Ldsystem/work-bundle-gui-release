import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFile, mkdtemp, rm, symlink, realpath } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { tmpdir } from 'node:os';
import { parse } from 'yaml';

const archive = resolve('artifacts/work-bundle-gui.tar.gz');
const libraryNames = ['browser-tool-dispatcher', 'live-page-bridge', 'socket-transport'];
const libraryFiles = libraryNames.map(name => `lib/libraries/${name}.js`);
const allowedFiles = [
  'package.json', 'pnpm-lock.yaml', 'README.md', 'docs/live-page-libraries.md',
  'lib/server/index.js', 'lib/server/account.js', 'lib/server/mcp.js', 'lib/server/runtime-cli.js', 'lib/server/storage-helper.py', 'lib/server/windows_storage_helper.py', 'lib/server/windows-private-state.ps1', 'lib/server/windows-child-job.ps1',
  'lib/scripts/install-skill.js', 'lib/skills/work-bundle-gui/SKILL.md', ...libraryFiles,
  'lib/rules/work-bundle-gui-presentation.md', 'lib/rules/index.yaml',
];

test('archive contains compiled runtime, independent libraries, GUI rule, docs and locked dependency inputs', async () => {
  const names = execFileSync('tar', ['-tzf', archive], { encoding: 'utf8' })
    .trim().split('\n').map(path => path.replace(/^\.\//, ''));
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
    const rule = await readFile(join(target, 'lib/rules/work-bundle-gui-presentation.md'), 'utf8');
    const ruleIndex = await readFile(join(target, 'lib/rules/index.yaml'), 'utf8');
    const frontMatter = rule.match(/^---\n([\s\S]+?)\n---\n/)?.[1];
    assert.ok(frontMatter, 'GUI rule front matter');
    const metadata = parse(frontMatter);
    assert.equal(metadata.id, 'work-bundle-gui-presentation');
    assert.equal(metadata.enforcement, 'must');
    assert.equal(metadata.load, 'conditional');
    assert.deepEqual(metadata.requires, []);
    assert.deepEqual(parse(ruleIndex), {rules: [{...metadata, path: 'work-bundle-gui-presentation.md'}]}, 'index mirrors all rule metadata');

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
