import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

const loader = pathToFileURL(resolve(import.meta.dirname, '../../../scripts/local-env.mjs')).href;
let directory: string;

afterEach(() => {
  if (directory) rmSync(directory, { recursive: true, force: true });
});

function runLoader(scope: string, initial: Record<string, string> = {}) {
  const script = `
    const { loadLocalEnv } = await import(process.argv[1]);
    const env = JSON.parse(process.argv[4]);
    loadLocalEnv(process.argv[2], process.argv[3], env);
    process.stdout.write(JSON.stringify(env));
  `;
  return JSON.parse(
    execFileSync(
      process.execPath,
      ['--input-type=module', '-e', script, loader, scope, join(directory, '.env.local'), JSON.stringify(initial)],
      {
        encoding: 'utf8',
      },
    ),
  ) as Record<string, string>;
}

describe('centralized local environment', () => {
  it('only loads realtime keys and preserves terminal overrides', () => {
    directory = mkdtempSync(join(tmpdir(), 'lst-realtime-env-'));
    expect(runLoader('realtime')).toEqual({});
    writeFileSync(
      join(directory, '.env.local'),
      'DATABASE_URL=app\nREALTIME_PORT=4001\nAUTH_ROLE_ID_READ_ENABLED=true\nAUTH_GOOGLE_SECRET=private\nNEON_TEST_DATABASE_URL=test\n',
    );
    expect(runLoader('realtime', { DATABASE_URL: 'override', PORT: '5000' })).toEqual({
      DATABASE_URL: 'override',
      PORT: '5000',
      AUTH_ROLE_ID_READ_ENABLED: 'true',
    });
    expect(runLoader('realtime').PORT).toBe('4001');
    expect(runLoader('realtime', { REALTIME_PORT: '4100' }).PORT).toBe('4100');
  });

  it('loads web keys without exposing unrelated values', () => {
    directory = mkdtempSync(join(tmpdir(), 'lst-realtime-env-'));
    writeFileSync(
      join(directory, '.env.local'),
      'DATABASE_URL=app\nREDIS_URL=unused\nSMTP_URL=unused\nAUTH_SECRET=unused\nDEEPGRAM_API_KEY=unused\nOPENAI_API_KEY=unused\nAPP_DASHBOARD_V1_ENABLED=false\nAPP_MEETINGS_V1_ENABLED=false\nLOG_LEVEL=debug\nAUTH_GOOGLE_SECRET=private\n',
    );
    expect(runLoader('web')).toEqual({ DATABASE_URL: 'app', AUTH_GOOGLE_SECRET: 'private', LOG_LEVEL: 'debug' });
  });

  it('does not pair an externally selected database with a local direct URL', () => {
    directory = mkdtempSync(join(tmpdir(), 'lst-realtime-env-'));
    writeFileSync(join(directory, '.env.local'), 'DATABASE_URL=app\nDATABASE_URL_UNPOOLED=direct\n');
    expect(runLoader('db')).toEqual({ DATABASE_URL: 'app', DATABASE_URL_UNPOOLED: 'direct' });
    expect(runLoader('db', { DATABASE_URL: 'other' })).toEqual({ DATABASE_URL: 'other' });
    expect(runLoader('db', { DATABASE_URL: 'other', DATABASE_URL_UNPOOLED: 'other-direct' })).toEqual({
      DATABASE_URL: 'other',
      DATABASE_URL_UNPOOLED: 'other-direct',
    });
  });
});
