import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

const loader = pathToFileURL(resolve(import.meta.dirname, '../src/load-dev-env.mjs')).href;
let directory: string;

afterEach(() => {
  if (directory) rmSync(directory, { recursive: true, force: true });
});

function runLoader(override?: string) {
  const env = { ...process.env };
  delete env.DATABASE_URL;
  if (override) env.DATABASE_URL = override;
  return execFileSync(
    process.execPath,
    ['--import', loader, '-e', "process.stdout.write(process.env.DATABASE_URL ?? 'missing')"],
    { cwd: directory, env, encoding: 'utf8' },
  );
}

describe('development environment', () => {
  it('loads the optional file without overriding the process environment', () => {
    directory = mkdtempSync(join(tmpdir(), 'lst-realtime-env-'));
    expect(runLoader()).toBe('missing');
    writeFileSync(join(directory, '.env.local'), 'DATABASE_URL=from-file\n');
    expect(runLoader()).toBe('from-file');
    expect(runLoader('from-process')).toBe('from-process');
  });
});
