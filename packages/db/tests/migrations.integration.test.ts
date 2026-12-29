import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { defaultRolePermissions, PERMISSION_CATALOG_VERSION, permissionCatalog } from '../src/permissions';
import { createTemporaryDatabase } from './helpers/temporary-database';
import { createMigrationFolderThrough } from './helpers/migration-folder';
import { readPermissionMatrixDefaults } from './helpers/permission-matrix';

describe('share PIN upgrade (integration)', () => {
  it('adds nullable plaintext without rewriting a legacy hash, slug, or revocation state', async () => {
    const temporary = await createTemporaryDatabase();
    const client = postgres(temporary.url, { max: 1, prepare: false });
    let subset: Awaited<ReturnType<typeof createMigrationFolderThrough>> | undefined;
    try {
      await client.unsafe(readFileSync(resolve(import.meta.dirname, '../sql/000_extensions.sql'), 'utf8'));
      subset = await createMigrationFolderThrough(resolve(import.meta.dirname, '../drizzle'), '0007_bent_songbird');
      const db = drizzle(client);
      await migrate(db, { migrationsFolder: subset.folder });
      const userId = '00000000-0000-4000-8000-000000000081';
      const meetingId = '00000000-0000-4000-8000-000000000082';
      await client.unsafe('INSERT INTO users (id, email) VALUES ($1, $2)', [userId, 'synthetic-share@example.test']);
      await client.unsafe(
        'INSERT INTO meetings (id, owner_id, title, source_language, started_at) VALUES ($1, $2, $3, $4, now())',
        [meetingId, userId, 'Synthetic', 'en'],
      );
      await client.unsafe(
        'INSERT INTO meeting_shares (meeting_id, slug, pin_hash, enabled) VALUES ($1, $2, $3, false)',
        [meetingId, 'synthetic-legacy-slug', 'synthetic-preserved-hash'],
      );
      await migrate(db, { migrationsFolder: resolve(import.meta.dirname, '../drizzle') });
      expect(
        await client.unsafe('SELECT slug, pin_hash, pin_plain, enabled FROM meeting_shares WHERE meeting_id = $1', [
          meetingId,
        ]),
      ).toEqual([
        { slug: 'synthetic-legacy-slug', pin_hash: 'synthetic-preserved-hash', pin_plain: null, enabled: false },
      ]);
    } finally {
      try {
        await client.end({ timeout: 5 });
      } finally {
        try {
          await subset?.cleanup();
        } finally {
          await temporary.cleanup();
        }
      }
    }
  });
});

describe('PR10a.1 share state upgrade (integration)', () => {
  it('preserves existing meetings and shares while adding independent share state', async () => {
    const temporary = await createTemporaryDatabase();
    const client = postgres(temporary.url, { max: 1, prepare: false });
    let subset: Awaited<ReturnType<typeof createMigrationFolderThrough>> | undefined;
    try {
      await client.unsafe(readFileSync(resolve(import.meta.dirname, '../sql/000_extensions.sql'), 'utf8'));
      subset = await createMigrationFolderThrough(resolve(import.meta.dirname, '../drizzle'), '0008_loud_gabe_jones');
      const db = drizzle(client);
      await migrate(db, { migrationsFolder: subset.folder });

      const userId = '00000000-0000-4000-8000-000000000091';
      const fixtures = [
        { id: '00000000-0000-4000-8000-000000000092', status: 'live', enabled: true },
        { id: '00000000-0000-4000-8000-000000000093', status: 'live', enabled: false },
        { id: '00000000-0000-4000-8000-000000000094', status: 'ended', enabled: true },
      ];
      await client.unsafe('INSERT INTO users (id, email) VALUES ($1, $2)', [userId, 'synthetic-state@example.test']);
      for (const [index, fixture] of fixtures.entries()) {
        await client.unsafe(
          `INSERT INTO meetings (id, owner_id, client_meeting_id, title, source_language, started_at, status, last_seq)
           VALUES ($1, $2, $3, $4, $5, '2026-01-01T00:00:00Z', $6::meeting_status, $7)`,
          [fixture.id, userId, `synthetic-client-${index}`, 'Synthetic', 'en', fixture.status, 10 + index],
        );
        await client.unsafe(
          `INSERT INTO meeting_shares
             (meeting_id, slug, pin_hash, pin_plain, enabled, expires_at, allow_transcript_after, allow_download, version)
           VALUES ($1, $2, $3, $4, $5, '2030-01-01T00:00:00Z', $6, $7, $8)`,
          [
            fixture.id,
            `synthetic-state-slug-${index}`,
            `synthetic-hash-${index}`,
            '012345',
            fixture.enabled,
            false,
            true,
            3,
          ],
        );
      }

      const existingRows = () =>
        client.unsafe(`
          SELECT m.id, m.owner_id, m.client_meeting_id, m.status AS meeting_status, m.last_seq,
                 s.slug, s.pin_hash, s.pin_plain, s.enabled, s.expires_at,
                 s.allow_transcript_after, s.allow_download, s.version
          FROM meetings m JOIN meeting_shares s ON s.meeting_id = m.id ORDER BY m.id
        `);
      const before = await existingRows();
      await migrate(db, { migrationsFolder: resolve(import.meta.dirname, '../drizzle') });
      expect(await existingRows()).toEqual(before);
      expect(await client.unsafe('SELECT status, revision, paused_at FROM meeting_shares ORDER BY meeting_id')).toEqual(
        fixtures.map(() => ({ status: 'active', revision: 1, paused_at: null })),
      );

      await client.unsafe(
        "UPDATE meeting_shares SET status = 'paused', revision = 2, paused_at = now() WHERE meeting_id = $1",
        [fixtures[0].id],
      );
      expect(await existingRows()).toEqual(before);
      const [paused] = await client.unsafe<{ status: string; revision: number; has_paused_at: boolean }[]>(
        'SELECT status, revision, paused_at IS NOT NULL AS has_paused_at FROM meeting_shares WHERE meeting_id = $1',
        [fixtures[0].id],
      );
      expect(paused).toEqual({ status: 'paused', revision: 2, has_paused_at: true });
    } finally {
      try {
        await client.end({ timeout: 5 });
      } finally {
        try {
          await subset?.cleanup();
        } finally {
          await temporary.cleanup();
        }
      }
    }
  });
});

describe('PR10a.3 event identity upgrade (integration)', () => {
  it('preserves existing share state and sequences without inventing legacy identities', async () => {
    const temporary = await createTemporaryDatabase();
    const client = postgres(temporary.url, { max: 1, prepare: false });
    let subset: Awaited<ReturnType<typeof createMigrationFolderThrough>> | undefined;
    try {
      await client.unsafe(readFileSync(resolve(import.meta.dirname, '../sql/000_extensions.sql'), 'utf8'));
      subset = await createMigrationFolderThrough(resolve(import.meta.dirname, '../drizzle'), '0009_cooing_microchip');
      const db = drizzle(client);
      await migrate(db, { migrationsFolder: subset.folder });
      await client.unsafe(
        "INSERT INTO users (id, email) VALUES ('00000000-0000-4000-8000-000000000101', 'synthetic-upgrade@example.test')",
      );
      await client.unsafe(
        `INSERT INTO meetings (id, owner_id, title, started_at, last_seq)
         VALUES ('00000000-0000-4000-8000-000000000102', '00000000-0000-4000-8000-000000000101', 'Synthetic', now(), 12)`,
      );
      await client.unsafe(
        `INSERT INTO meeting_shares (meeting_id, slug, status, revision, paused_at)
         VALUES ('00000000-0000-4000-8000-000000000102', 'synthetic-upgrade', 'paused', 4, now())`,
      );
      const query = `SELECT m.last_seq, s.status, s.revision, s.paused_at
                     FROM meetings m JOIN meeting_shares s ON s.meeting_id = m.id`;
      const before = await client.unsafe(query);
      await migrate(db, { migrationsFolder: resolve(import.meta.dirname, '../drizzle') });
      expect(await client.unsafe(query)).toEqual(before);
      expect(await client.unsafe('SELECT * FROM publisher_event_identities')).toHaveLength(0);
      expect(await client.unsafe('SELECT * FROM share_lifecycle_events')).toHaveLength(0);
    } finally {
      try {
        await client.end({ timeout: 5 });
      } finally {
        try {
          await subset?.cleanup();
        } finally {
          await temporary.cleanup();
        }
      }
    }
  });
});

describe('viewer replay expiry index upgrade (integration)', () => {
  it('adds the global expiry index without changing existing replay payloads', async () => {
    const temporary = await createTemporaryDatabase();
    const client = postgres(temporary.url, { max: 1, prepare: false });
    let subset: Awaited<ReturnType<typeof createMigrationFolderThrough>> | undefined;
    try {
      await client.unsafe(readFileSync(resolve(import.meta.dirname, '../sql/000_extensions.sql'), 'utf8'));
      subset = await createMigrationFolderThrough(
        resolve(import.meta.dirname, '../drizzle'),
        '0013_account_management_permission_seed',
      );
      const db = drizzle(client);
      await migrate(db, { migrationsFolder: subset.folder });
      const userId = '00000000-0000-4000-8000-000000000141';
      const meetingId = '00000000-0000-4000-8000-000000000142';
      await client.unsafe('INSERT INTO users (id, email) VALUES ($1, $2)', [userId, 'synthetic-replay@example.test']);
      await client.unsafe(
        'INSERT INTO meetings (id, owner_id, title, source_language, started_at) VALUES ($1, $2, $3, $4, now())',
        [meetingId, userId, 'Synthetic replay upgrade', 'en'],
      );
      await client.unsafe(
        `INSERT INTO viewer_events (meeting_id, seq, event, payload, expires_at)
         VALUES ($1, 1, 'segment', '{"type":"segment","segment":{"id":"synthetic"}}'::jsonb, now() + interval '1 hour')`,
        [meetingId],
      );
      const existingReplay = await client.unsafe(
        'SELECT meeting_id, seq, event, payload, expires_at FROM viewer_events WHERE meeting_id = $1',
        [meetingId],
      );

      await migrate(db, { migrationsFolder: resolve(import.meta.dirname, '../drizzle') });

      expect(
        await client.unsafe(
          'SELECT meeting_id, seq, event, payload, expires_at FROM viewer_events WHERE meeting_id = $1',
          [meetingId],
        ),
      ).toEqual(existingReplay);
      expect(
        await client.unsafe(
          "SELECT indexname FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'viewer_events' AND indexname = 'viewer_events_expiry_idx'",
        ),
      ).toEqual([{ indexname: 'viewer_events_expiry_idx' }]);
    } finally {
      try {
        await client.end({ timeout: 5 });
      } finally {
        try {
          await subset?.cleanup();
        } finally {
          await temporary.cleanup();
        }
      }
    }
  });
});

describe('database migrations (integration)', () => {
  let temporaryDatabase: Awaited<ReturnType<typeof createTemporaryDatabase>> | undefined;
  let client: ReturnType<typeof postgres> | undefined;

  beforeAll(async () => {
    temporaryDatabase = await createTemporaryDatabase();
    client = postgres(temporaryDatabase.url, { max: 1, prepare: false });
    const db = drizzle(client);

    try {
      await client.unsafe(readFileSync(resolve(import.meta.dirname, '../sql/000_extensions.sql'), 'utf8'));
      await migrate(db, { migrationsFolder: resolve(import.meta.dirname, '../drizzle') });
    } catch (error) {
      try {
        await client.end();
      } finally {
        client = undefined;
        await temporaryDatabase.cleanup();
        temporaryDatabase = undefined;
      }
      throw error;
    }
  });

  afterAll(async () => {
    try {
      await client?.end();
    } finally {
      client = undefined;
      await temporaryDatabase?.cleanup();
      temporaryDatabase = undefined;
    }
  });

  it('applies every checked-in migration to an empty database', async () => {
    if (!client) throw new Error('Migration database was not initialized');

    const rows = await client.unsafe<[{ users_table: string | null; user_role_enum: boolean }]>(`
      SELECT
        to_regclass('public.users')::text AS users_table,
        EXISTS (
          SELECT 1 FROM pg_type
          WHERE typname = 'user_role' AND typtype = 'e'
        ) AS user_role_enum
    `);

    expect(rows[0]?.users_table).toBe('users');
    expect(rows[0]?.user_role_enum).toBe(true);
  });

  it('creates additive persistence and retry keys for PR5', async () => {
    if (!client) throw new Error('Migration database was not initialized');
    const columns = await client.unsafe<{ table_name: string; column_name: string }[]>(`
      SELECT table_name, column_name FROM information_schema.columns
      WHERE table_schema = 'public' AND (
        (table_name = 'usage_events' AND column_name = 'source_event_key') OR
        (table_name = 'extension_access_tokens' AND column_name IN ('token_hash', 'expires_at', 'revoked_at')) OR
        (table_name = 'meetings' AND column_name = 'client_meeting_id')
      ) ORDER BY table_name, column_name
    `);
    expect(columns).toEqual([
      { table_name: 'extension_access_tokens', column_name: 'expires_at' },
      { table_name: 'extension_access_tokens', column_name: 'revoked_at' },
      { table_name: 'extension_access_tokens', column_name: 'token_hash' },
      { table_name: 'meetings', column_name: 'client_meeting_id' },
      { table_name: 'usage_events', column_name: 'source_event_key' },
    ]);
    const indexes = await client.unsafe<{ index_name: string | null }[]>(`
      SELECT index_name FROM (VALUES
        (to_regclass('public.usage_events_source_event_key_uidx')::text),
        (to_regclass('public.meetings_owner_client_id_uidx')::text)
      ) AS found(index_name) ORDER BY index_name
    `);
    expect(indexes).toEqual([
      { index_name: 'meetings_owner_client_id_uidx' },
      { index_name: 'usage_events_source_event_key_uidx' },
    ]);

    const userId = '00000000-0000-4000-8000-000000000051';
    await client.unsafe('INSERT INTO users (id, email) VALUES ($1, $2)', [userId, 'synthetic-pr5@example.test']);
    const insertEvent = () =>
      client!.unsafe(
        `INSERT INTO usage_events (user_id, kind, qty, source_event_key)
       VALUES ($1, 'ai.managed_stt_seconds', 12, 'synthetic-session:interval-1')
       ON CONFLICT (source_event_key) DO NOTHING RETURNING id`,
        [userId],
      );
    const retries = await Promise.all([insertEvent(), insertEvent()]);
    expect(retries.reduce((total, rows) => total + rows.length, 0)).toBe(1);

    await expect(
      client.begin(async (tx) => {
        await tx.unsafe(
          `INSERT INTO usage_events (user_id, kind, qty, source_event_key)
         VALUES ($1, 'ai.managed_llm_tokens', 3, 'synthetic-rollback')`,
          [userId],
        );
        throw new Error('synthetic transaction rollback');
      }),
    ).rejects.toThrow('synthetic transaction rollback');
    const rollbackRows = await client.unsafe<{ count: number }[]>(
      `SELECT count(*)::int AS count FROM usage_events WHERE source_event_key = 'synthetic-rollback'`,
    );
    expect(rollbackRows[0]?.count).toBe(0);
  });
});

describe('role schema upgrade (integration)', () => {
  let temporaryDatabase: Awaited<ReturnType<typeof createTemporaryDatabase>> | undefined;
  let migrationSubset: Awaited<ReturnType<typeof createMigrationFolderThrough>> | undefined;
  let client: ReturnType<typeof postgres> | undefined;

  const migrationsFolder = resolve(import.meta.dirname, '../drizzle');
  const fixtureUsers = [
    { id: '00000000-0000-4000-8000-000000000001', email: 'role-user@example.test', role: 'user' },
    { id: '00000000-0000-4000-8000-000000000002', email: 'role-admin@example.test', role: 'admin' },
  ] as const;

  beforeAll(async () => {
    temporaryDatabase = await createTemporaryDatabase();
    client = postgres(temporaryDatabase.url, { max: 1, prepare: false });
    const db = drizzle(client);

    try {
      await client.unsafe(readFileSync(resolve(import.meta.dirname, '../sql/000_extensions.sql'), 'utf8'));
      migrationSubset = await createMigrationFolderThrough(migrationsFolder, '0001_curly_wallow');
      await migrate(db, { migrationsFolder: migrationSubset.folder });

      await client.unsafe(
        `INSERT INTO users (id, email, role) VALUES ($1, $2, $3::user_role), ($4, $5, $6::user_role)`,
        [
          fixtureUsers[0].id,
          fixtureUsers[0].email,
          fixtureUsers[0].role,
          fixtureUsers[1].id,
          fixtureUsers[1].email,
          fixtureUsers[1].role,
        ],
      );

      await migrate(db, { migrationsFolder });
    } catch (error) {
      try {
        await client.end();
      } finally {
        client = undefined;
        await migrationSubset?.cleanup();
        migrationSubset = undefined;
        await temporaryDatabase.cleanup();
        temporaryDatabase = undefined;
      }
      throw error;
    }
  }, 120_000);

  afterAll(async () => {
    try {
      await client?.end();
    } finally {
      client = undefined;
      await migrationSubset?.cleanup();
      migrationSubset = undefined;
      await temporaryDatabase?.cleanup();
      temporaryDatabase = undefined;
    }
  });

  it('backfills existing user/admin records and retains the legacy role column', async () => {
    if (!client) throw new Error('Upgrade database was not initialized');

    const rows = await client.unsafe<
      { id: string; role: string; role_id: string | null; role_key: string | null; is_system: boolean | null }[]
    >(
      `
      SELECT u.id, u.role::text AS role, u.role_id, r.key AS role_key, r.is_system
      FROM users AS u
      LEFT JOIN roles AS r ON r.id = u.role_id
      WHERE u.id IN ($1, $2)
      ORDER BY u.id
    `,
      [fixtureUsers[0].id, fixtureUsers[1].id],
    );

    expect(rows).toEqual([
      expect.objectContaining({ id: fixtureUsers[0].id, role: 'user', role_key: 'user', is_system: true }),
      expect.objectContaining({ id: fixtureUsers[1].id, role: 'admin', role_key: 'admin', is_system: true }),
    ]);
    expect(rows.every((row) => row.role_id !== null)).toBe(true);
  });

  it('keeps the role key unique and makes role_id nullable, indexed, and delete-restricted', async () => {
    if (!client) throw new Error('Upgrade database was not initialized');

    const constraints = await client.unsafe<{ constraint_name: string; delete_action: string | null }[]>(`
      SELECT conname AS constraint_name,
        CASE WHEN contype = 'f' THEN confdeltype::text ELSE NULL END AS delete_action
      FROM pg_constraint
      WHERE conname IN ('roles_key_unique', 'users_role_id_roles_id_fk')
      ORDER BY conname
    `);
    const index = await client.unsafe<{ index_name: string | null }[]>(`
      SELECT to_regclass('public.users_role_id_idx')::text AS index_name
    `);
    const nullable = await client.unsafe<{ is_nullable: string }[]>(`
      SELECT is_nullable
      FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'users' AND column_name = 'role_id'
    `);

    expect(constraints).toEqual([
      { constraint_name: 'roles_key_unique', delete_action: null },
      { constraint_name: 'users_role_id_roles_id_fk', delete_action: 'r' },
    ]);
    expect(index[0]?.index_name).toBe('users_role_id_idx');
    expect(nullable[0]?.is_nullable).toBe('YES');
  });

  it('seeds catalog permissions and role grants exactly as documented', async () => {
    if (!client) throw new Error('Upgrade database was not initialized');

    const catalogRows = await client.unsafe<{ key: string; description: string; catalog_version: number }[]>(`
      SELECT key, description, catalog_version FROM permissions ORDER BY key
    `);
    const codeCatalogRows = Object.entries(permissionCatalog)
      .map(([key, description]) => ({ key, description, catalog_version: PERMISSION_CATALOG_VERSION }))
      .sort((left, right) => left.key.localeCompare(right.key));
    expect(catalogRows).toEqual(codeCatalogRows);

    const grants = await client.unsafe<{ role_key: string; permission_key: string }[]>(`
      SELECT r.key AS role_key, rp.permission_key
      FROM role_permissions AS rp
      JOIN roles AS r ON r.id = rp.role_id
      ORDER BY r.key, rp.permission_key
    `);
    const matrix = readPermissionMatrixDefaults();
    expect([...defaultRolePermissions.user].sort()).toEqual(matrix.user);
    expect([...defaultRolePermissions.admin].sort()).toEqual(matrix.admin);
    const expectedGrants = (['admin', 'user'] as const)
      .flatMap((roleKey) =>
        matrix[roleKey].map((permissionKey) => ({ role_key: roleKey, permission_key: permissionKey })),
      )
      .sort(
        (left, right) =>
          left.role_key.localeCompare(right.role_key) || left.permission_key.localeCompare(right.permission_key),
      );
    expect(grants).toEqual(expectedGrants);
  });

  it('can rerun the current permission seed without duplicates', async () => {
    if (!client) throw new Error('Upgrade database was not initialized');

    const getSeedSnapshot = async () => {
      const roles = await client!.unsafe<{ key: string; name: string; is_system: boolean }[]>(`
        SELECT key, name, is_system FROM roles ORDER BY key
      `);
      const permissions = await client!.unsafe<{ key: string; description: string; catalog_version: number }[]>(`
        SELECT key, description, catalog_version FROM permissions ORDER BY key
      `);
      const grants = await client!.unsafe<{ role_key: string; permission_key: string }[]>(`
        SELECT r.key AS role_key, rp.permission_key
        FROM role_permissions AS rp
        JOIN roles AS r ON r.id = rp.role_id
        ORDER BY r.key, rp.permission_key
      `);
      return { roles, permissions, grants };
    };
    const initialSeed = await getSeedSnapshot();
    const seedSql = readFileSync(resolve(migrationsFolder, '0013_account_management_permission_seed.sql'), 'utf8');

    await client.unsafe(seedSql);
    expect(await getSeedSnapshot()).toEqual(initialSeed);
  });
});

describe('account state and management permission upgrade (integration)', () => {
  let temporaryDatabase: Awaited<ReturnType<typeof createTemporaryDatabase>> | undefined;
  let migrationSubset: Awaited<ReturnType<typeof createMigrationFolderThrough>> | undefined;
  let client: ReturnType<typeof postgres> | undefined;
  let existingAccounts: { id: string; email: string; name: string | null; role: string; role_id: string }[];
  let existingGrants: { role_key: string; permission_key: string }[];

  const migrationsFolder = resolve(import.meta.dirname, '../drizzle');
  const userId = '00000000-0000-4000-8000-000000000121';
  const adminId = '00000000-0000-4000-8000-000000000122';
  const customRoleId = '00000000-0000-4000-8000-000000000123';

  beforeAll(async () => {
    temporaryDatabase = await createTemporaryDatabase();
    client = postgres(temporaryDatabase.url, { max: 1, prepare: false });
    const db = drizzle(client);

    try {
      await client.unsafe(readFileSync(resolve(import.meta.dirname, '../sql/000_extensions.sql'), 'utf8'));
      migrationSubset = await createMigrationFolderThrough(migrationsFolder, '0011_flawless_fixer');
      await migrate(db, { migrationsFolder: migrationSubset.folder });

      await client.unsafe(
        `INSERT INTO users (id, email, name, role, role_id)
         SELECT $1, $2, 'Existing user', 'user'::user_role, id FROM roles WHERE key = 'user'`,
        [userId, 'synthetic-account-state-user@example.test'],
      );
      await client.unsafe(
        `INSERT INTO users (id, email, name, role, role_id)
         SELECT $1, $2, 'Existing admin', 'admin'::user_role, id FROM roles WHERE key = 'admin'`,
        [adminId, 'synthetic-account-state-admin@example.test'],
      );
      await client.unsafe(
        `INSERT INTO roles (id, key, name, is_system)
         VALUES ($1, 'synthetic-account-manager', 'Synthetic account manager', false)`,
        [customRoleId],
      );
      await client.unsafe(
        `INSERT INTO role_permissions (role_id, permission_key)
         VALUES ($1, 'users.read')`,
        [customRoleId],
      );

      existingAccounts = await client.unsafe(
        `SELECT id, email, name, role::text AS role, role_id
         FROM users WHERE id IN ($1, $2) ORDER BY id`,
        [userId, adminId],
      );
      existingGrants = await client.unsafe(
        `SELECT r.key AS role_key, rp.permission_key
         FROM role_permissions AS rp
         JOIN roles AS r ON r.id = rp.role_id
         ORDER BY r.key, rp.permission_key`,
      );
      await migrate(db, { migrationsFolder });
    } catch (error) {
      try {
        await client.end();
      } finally {
        client = undefined;
        await migrationSubset?.cleanup();
        migrationSubset = undefined;
        await temporaryDatabase.cleanup();
        temporaryDatabase = undefined;
      }
      throw error;
    }
  }, 120_000);

  afterAll(async () => {
    try {
      await client?.end();
    } finally {
      client = undefined;
      await migrationSubset?.cleanup();
      migrationSubset = undefined;
      await temporaryDatabase?.cleanup();
      temporaryDatabase = undefined;
    }
  });

  it('preserves existing users and defaults old and new accounts to active', async () => {
    if (!client) throw new Error('Account state upgrade database was not initialized');

    const upgradedAccounts = await client.unsafe(
      `SELECT id, email, name, role::text AS role, role_id, account_status::text AS account_status
       FROM users WHERE id IN ($1, $2) ORDER BY id`,
      [userId, adminId],
    );
    expect(upgradedAccounts).toEqual(existingAccounts.map((account) => ({ ...account, account_status: 'active' })));

    const newUserId = '00000000-0000-4000-8000-000000000124';
    await client.unsafe('INSERT INTO users (id, email) VALUES ($1, $2)', [
      newUserId,
      'synthetic-new-account@example.test',
    ]);
    const [newAccount] = await client.unsafe<{ account_status: string }[]>(
      'SELECT account_status::text AS account_status FROM users WHERE id = $1',
      [newUserId],
    );
    expect(newAccount?.account_status).toBe('active');
  });

  it('keeps catalog, built-in matrix, and custom grants correct when the seed repeats', async () => {
    if (!client) throw new Error('Account state upgrade database was not initialized');

    const catalogRows = await client.unsafe<{ key: string; description: string; catalog_version: number }[]>(
      'SELECT key, description, catalog_version FROM permissions ORDER BY key',
    );
    const expectedCatalog = Object.entries(permissionCatalog)
      .map(([key, description]) => ({ key, description, catalog_version: PERMISSION_CATALOG_VERSION }))
      .sort((left, right) => left.key.localeCompare(right.key));
    expect(catalogRows).toEqual(expectedCatalog);

    const grants = await client.unsafe<{ role_key: string; permission_key: string }[]>(`
      SELECT r.key AS role_key, rp.permission_key
      FROM role_permissions AS rp
      JOIN roles AS r ON r.id = rp.role_id
      ORDER BY r.key, rp.permission_key
    `);
    expect(grants.filter(({ permission_key }) => permission_key !== 'user.manage')).toEqual(existingGrants);
    expect(grants.filter(({ permission_key }) => permission_key === 'user.manage')).toEqual([
      { role_key: 'admin', permission_key: 'user.manage' },
    ]);

    const matrix = readPermissionMatrixDefaults();
    expect([...defaultRolePermissions.user].sort()).toEqual(matrix.user);
    expect([...defaultRolePermissions.admin].sort()).toEqual(matrix.admin);
    const builtInGrants = grants.filter(({ role_key }) => role_key === 'admin' || role_key === 'user');
    const expectedBuiltInGrants = (['admin', 'user'] as const)
      .flatMap((roleKey) =>
        matrix[roleKey].map((permissionKey) => ({ role_key: roleKey, permission_key: permissionKey })),
      )
      .sort(
        (left, right) =>
          left.role_key.localeCompare(right.role_key) || left.permission_key.localeCompare(right.permission_key),
      );
    expect(builtInGrants).toEqual(expectedBuiltInGrants);

    const snapshot = { catalogRows, grants };
    const seedSql = readFileSync(resolve(migrationsFolder, '0013_account_management_permission_seed.sql'), 'utf8');
    await client.unsafe(seedSql);
    const repeatedCatalogRows = await client.unsafe(
      'SELECT key, description, catalog_version FROM permissions ORDER BY key',
    );
    const repeatedGrants = await client.unsafe<{ role_key: string; permission_key: string }[]>(`
      SELECT r.key AS role_key, rp.permission_key
      FROM role_permissions AS rp
      JOIN roles AS r ON r.id = rp.role_id
      ORDER BY r.key, rp.permission_key
    `);
    expect({ catalogRows: repeatedCatalogRows, grants: repeatedGrants }).toEqual(snapshot);
  });
});
