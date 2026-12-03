import { cp, mkdir, mkdtemp, rm, readFile, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { homedir } from 'node:os';
import { execFileSync } from 'node:child_process';

// Existing release builder mutates client/.next and client/out. Run it from a
// bounded source snapshot instead, preserving interactive Next dev sessions.
const parent = resolve(homedir(), '.cache/pi-web-build');
await mkdir(parent, { recursive: true });
const snapshot = await mkdtemp(join(parent, 'source-'));
const output = resolve(process.env.PI_WEB_BUILD_DIR ?? 'hosted-dist/pi-web');
try {
  const files = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' }).split('\0').filter(Boolean);
  for (const file of files) {
    if (!/^(pi-web\/client\/|hosted\/|src\/|webapp\/src\/|licenses\/|scripts\/|package.json$|pi-web\/LICENSE$)/.test(file)) continue;
    if (/node_modules|(^|\/)\.env($|\.)/.test(file)) continue;
    await mkdir(resolve(snapshot, file, '..'), { recursive: true });
    await cp(resolve(file), resolve(snapshot, file));
  }
  const { symlink } = await import('node:fs/promises');
  await symlink(resolve('node_modules'), resolve(snapshot, 'node_modules'), 'dir');
  await symlink(resolve('pi-web/client/node_modules'), resolve(snapshot, 'pi-web/client/node_modules'), 'dir');
  const packagePath = resolve(snapshot, 'pi-web/client/package.json');
  const clientPackage = JSON.parse(await readFile(packagePath, 'utf8'));
  clientPackage.scripts.build = 'next build --webpack';
  await writeFile(packagePath, JSON.stringify(clientPackage));
  const branch = execFileSync('git', ['branch', '--show-current'], { encoding: 'utf8' }).trim();
  const sha = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  execFileSync(process.execPath, ['scripts/build-pi-web.mjs'], { cwd: snapshot, stdio: 'inherit',
    env: { ...process.env, GITHUB_REF_NAME: branch, GIT_DIR: resolve(execFileSync('git', ['rev-parse', '--git-dir'], { encoding: 'utf8' }).trim()) } });
  await mkdir(output, { recursive: true });
  await rm(output, { recursive: true, force: true });
  await cp(resolve(snapshot, 'hosted-dist/pi-web'), output, { recursive: true });
  console.log(`Built isolated Pi Web source ${sha} into ${output}`);
} finally { await rm(snapshot, { recursive: true, force: true }); }
