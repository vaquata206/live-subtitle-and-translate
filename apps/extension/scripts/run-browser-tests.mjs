import { spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const extensionDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const rootDir = resolve(extensionDir, '..', '..');
const pnpm = process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm';

const build = spawnSync(pnpm, ['--filter', '@lst/extension', 'build'], {
  cwd: rootDir,
  env: { ...process.env, VITE_WEB_APP_URL: 'http://127.0.0.1:4174' },
  stdio: 'inherit',
  shell: process.platform === 'win32',
});
if (build.status !== 0) process.exit(build.status ?? 1);

const test = spawnSync(
  pnpm,
  [
    '--dir',
    'apps/web',
    'exec',
    'playwright',
    'test',
    'extension-share.spec.ts',
    '--config',
    'playwright.extension.config.ts',
  ],
  { cwd: rootDir, stdio: 'inherit', shell: process.platform === 'win32' },
);
process.exit(test.status ?? 1);
