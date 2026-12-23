import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { isIP } from 'node:net';
import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import postgres from 'postgres';

export type TemporaryDatabase = {
  url: string;
  cleanup: () => Promise<void>;
};

export type TestDatabaseProvider = 'local' | 'neon';

function isLoopbackHost(hostname: string): boolean {
  const normalized = hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (normalized === 'localhost' || normalized === '::1') return true;
  if (isIP(normalized) !== 4) return false;
  return normalized.split('.')[0] === '127';
}

export function parseAdminUrl(value: string | undefined): URL {
  if (!value) {
    throw new Error('DB_TEST_ADMIN_URL must point to a local PostgreSQL database whose name starts with test.');
  }

  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error('DB_TEST_ADMIN_URL must be a valid PostgreSQL connection URL.');
  }

  if (url.protocol !== 'postgres:' && url.protocol !== 'postgresql:') {
    throw new Error('DB_TEST_ADMIN_URL must use the postgres or postgresql protocol.');
  }
  if (!isLoopbackHost(url.hostname)) {
    throw new Error('Integration tests are restricted to localhost or a loopback IP address.');
  }
  if (['host', 'hostaddr', 'port', 'dbname', 'user', 'password'].some((key) => url.searchParams.has(key))) {
    throw new Error('DB_TEST_ADMIN_URL cannot override connection targets or credentials in query parameters.');
  }

  const databaseName = decodeURIComponent(url.pathname.slice(1));
  if (!/^test[a-zA-Z0-9_]*$/.test(databaseName)) {
    throw new Error('DB_TEST_ADMIN_URL database name must start with test.');
  }

  return url;
}

export function getTestDatabaseProvider(): TestDatabaseProvider {
  const provider = process.env.DB_TEST_PROVIDER?.trim().toLowerCase();
  if (!provider) return 'local';
  if (provider === 'local' || provider === 'neon') return provider;
  throw new Error('DB_TEST_PROVIDER must be local or neon.');
}

export function parseNeonTestBranch(
  databaseUrl: string | undefined,
  branchId: string | undefined,
  productionBranchId: string | undefined,
): URL {
  if (!databaseUrl) {
    throw new Error(
      'NEON_TEST_DATABASE_URL must point to the direct database endpoint of an explicit Neon test branch.',
    );
  }
  if (!branchId) {
    throw new Error('NEON_TEST_BRANCH_ID is required for Neon integration tests.');
  }
  if (!/^br-[a-zA-Z0-9-]+$/.test(branchId)) {
    throw new Error('NEON_TEST_BRANCH_ID must be a valid Neon branch ID.');
  }
  if (!productionBranchId || !/^br-[a-zA-Z0-9-]+$/.test(productionBranchId)) {
    throw new Error('NEON_PRODUCTION_BRANCH_ID must be a valid Neon branch ID.');
  }
  if (branchId === productionBranchId) {
    throw new Error('NEON_TEST_BRANCH_ID cannot be the production branch ID.');
  }

  let url: URL;
  try {
    url = new URL(databaseUrl);
  } catch {
    throw new Error('NEON_TEST_DATABASE_URL must be a valid PostgreSQL connection URL.');
  }
  if (url.protocol !== 'postgres:' && url.protocol !== 'postgresql:') {
    throw new Error('NEON_TEST_DATABASE_URL must use the postgres or postgresql protocol.');
  }
  if (!url.hostname.toLowerCase().endsWith('.neon.tech')) {
    throw new Error('NEON_TEST_DATABASE_URL must use a Neon database endpoint.');
  }
  if (url.hostname.toLowerCase().includes('-pooler')) {
    throw new Error('NEON_TEST_DATABASE_URL must use the direct Neon endpoint, not -pooler.');
  }
  if (['host', 'hostaddr', 'port', 'dbname', 'user', 'password'].some((key) => url.searchParams.has(key))) {
    throw new Error('NEON_TEST_DATABASE_URL cannot override connection targets or credentials in query parameters.');
  }

  return url;
}

async function resetPublicSchema(databaseUrl: string): Promise<void> {
  const client = postgres(databaseUrl, { max: 1, connect_timeout: 10, prepare: false });
  try {
    await client.unsafe('DROP SCHEMA public CASCADE');
    await client.unsafe('DROP SCHEMA IF EXISTS drizzle CASCADE');
    await client.unsafe('CREATE SCHEMA public');
    await client.unsafe('CREATE SCHEMA drizzle');
  } finally {
    await client.end({ timeout: 5 });
  }
}

export async function createTemporaryDatabase(): Promise<TemporaryDatabase> {
  if (getTestDatabaseProvider() === 'neon') {
    const databaseUrl = parseNeonTestBranch(
      process.env.NEON_TEST_DATABASE_URL,
      process.env.NEON_TEST_BRANCH_ID,
      process.env.NEON_PRODUCTION_BRANCH_ID,
    ).toString();
    const lockClient = postgres(databaseUrl, { max: 1, connect_timeout: 10, prepare: false });
    try {
      const [lock] = await lockClient`SELECT pg_try_advisory_lock(1279874132, 1) AS acquired`;
      if (!lock?.acquired) throw new Error('The Neon test database is already in use by another test run.');
      await resetPublicSchema(databaseUrl);
    } catch (error) {
      await lockClient.end({ timeout: 5 });
      throw error;
    }
    let cleaned = false;
    return {
      url: databaseUrl,
      cleanup: async () => {
        if (cleaned) return;
        cleaned = true;
        // Closing the session releases the advisory lock without deleting test data.
        await lockClient.end({ timeout: 5 });
      },
    };
  }

  const adminUrl = parseAdminUrl(process.env.DB_TEST_ADMIN_URL);
  const databaseName = `test_migrations_${randomUUID().replaceAll('-', '')}`;
  const databaseUrl = new URL(adminUrl);
  databaseUrl.pathname = `/${databaseName}`;

  const admin = postgres(adminUrl.toString(), { max: 1, connect_timeout: 5, prepare: false });
  let created = false;

  try {
    await admin.unsafe(`CREATE DATABASE "${databaseName}"`);
    created = true;
  } catch (error) {
    await admin.end({ timeout: 5 });
    throw error;
  }

  let cleaned = false;
  return {
    url: databaseUrl.toString(),
    cleanup: async () => {
      if (cleaned) return;
      cleaned = true;

      try {
        if (created) await admin.unsafe(`DROP DATABASE IF EXISTS "${databaseName}" WITH (FORCE)`);
      } finally {
        await admin.end({ timeout: 5 });
      }
    },
  };
}

export async function migrateTemporaryDatabase(databaseUrl: string): Promise<void> {
  const client = postgres(databaseUrl, { max: 1, prepare: false });
  try {
    await client.unsafe(readFileSync(resolve(import.meta.dirname, '../../sql/000_extensions.sql'), 'utf8'));
    await migrate(drizzle(client), { migrationsFolder: resolve(import.meta.dirname, '../../drizzle') });
  } finally {
    await client.end({ timeout: 5 });
  }
}
