import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';

describe('production build', () => {
  it('starts under Node without loading workspace TypeScript source', () => {
    const workspace = resolve(import.meta.dirname, '..');
    const output = mkdtempSync(join(workspace, '.build-test-'));
    try {
      const pkg: { scripts: { build: string } } = JSON.parse(readFileSync(join(workspace, 'package.json'), 'utf8'));
      const [command, ...args] = pkg.scripts.build.split(' ');
      expect(command).toBe('tsdown');
      const tsdown = join(dirname(fileURLToPath(import.meta.resolve('tsdown/package.json'))), 'dist', 'run.mjs');
      execFileSync(process.execPath, [tsdown, ...args, '--out-dir', output], { cwd: workspace });

      const entry = pathToFileURL(join(output, 'main.mjs')).href;
      const result = execFileSync(
        process.execPath,
        ['--input-type=module', '-e', 'await import(process.argv[1]); process.exit(0)', entry],
        {
          cwd: workspace,
          env: {
            ...process.env,
            DATABASE_URL: 'postgresql://test:test@127.0.0.1:1/test',
            HOST: '127.0.0.1',
            PORT: '0',
            LOG_LEVEL: 'info',
          },
          encoding: 'utf8',
          timeout: 10_000,
        },
      );
      expect(result).toContain('Server listening');
    } finally {
      rmSync(output, { recursive: true, force: true });
    }
  });
});
