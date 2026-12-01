import { describe, expect, it } from 'vitest';
import { parseAdminUrl } from './helpers/temporary-database';

describe('temporary database connection guard', () => {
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
});
