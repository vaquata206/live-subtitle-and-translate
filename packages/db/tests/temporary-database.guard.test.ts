import { afterEach, describe, expect, it, vi } from 'vitest';
import { getTestDatabaseProvider, parseAdminUrl, parseNeonTestBranch } from './helpers/temporary-database';

describe('temporary database connection guard', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('requires an explicit local admin database URL', () => {
    expect(() => parseAdminUrl(undefined)).toThrow('DB_TEST_ADMIN_URL');
  });

  it('rejects a non-loopback host', () => {
    expect(() => parseAdminUrl('postgresql://user:password@db.example.test:5432/test_admin')).toThrow(
      'localhost or a loopback IP address',
    );
  });

  it('rejects an admin database without the test prefix', () => {
    expect(() => parseAdminUrl('postgresql://user:password@localhost:5432/lst')).toThrow(
      'database name must start with test',
    );
  });

  it('rejects query parameters that could override the validated connection target', () => {
    expect(() => parseAdminUrl('postgresql://user:password@localhost:5432/test_admin?host=db.example.test')).toThrow(
      'cannot override connection targets',
    );
  });

  it('accepts a local database with the test prefix', () => {
    const url = parseAdminUrl('postgresql://user:password@[::1]:5432/test_admin');

    expect(url.hostname).toBe('[::1]');
    expect(url.pathname).toBe('/test_admin');
  });

  it('requires an explicit Neon test branch ID', () => {
    expect(() =>
      parseNeonTestBranch('postgresql://user:password@ep-example.neon.tech/neondb', undefined, 'br-production'),
    ).toThrow('NEON_TEST_BRANCH_ID');
  });

  it('rejects a Neon production branch ID', () => {
    expect(() =>
      parseNeonTestBranch('postgresql://user:password@ep-example.neon.tech/neondb', 'br-production', 'br-production'),
    ).toThrow('cannot be the production branch ID');
  });

  it('requires the production branch ID before using a Neon test branch', () => {
    expect(() => parseNeonTestBranch('postgresql://ep-example.neon.tech/neondb', 'br-test', undefined)).toThrow(
      'NEON_PRODUCTION_BRANCH_ID',
    );
  });

  it('rejects a pooled Neon endpoint', () => {
    expect(() =>
      parseNeonTestBranch('postgresql://user:password@ep-example-pooler.neon.tech/neondb', 'br-test', 'br-production'),
    ).toThrow('direct Neon endpoint');
  });

  it('accepts a direct Neon test branch endpoint', () => {
    const url = parseNeonTestBranch(
      'postgresql://user:password@ep-example.neon.tech/neondb',
      'br-test',
      'br-production',
    );

    expect(url.hostname).toBe('ep-example.neon.tech');
  });

  it('uses local mode unless Neon is explicit', () => {
    vi.stubEnv('DB_TEST_PROVIDER', '');
    expect(getTestDatabaseProvider()).toBe('local');
  });

  it('rejects an unsupported test database provider', () => {
    vi.stubEnv('DB_TEST_PROVIDER', 'remote');
    expect(() => getTestDatabaseProvider()).toThrow('DB_TEST_PROVIDER');
  });
});
