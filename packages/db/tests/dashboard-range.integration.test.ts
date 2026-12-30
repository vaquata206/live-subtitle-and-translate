import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTemporaryDatabase } from './helpers/temporary-database';

describe('dashboard range aggregation (PostgreSQL integration)', () => {
  let temporaryDatabase: Awaited<ReturnType<typeof createTemporaryDatabase>> | undefined;
  let client: ReturnType<typeof postgres> | undefined;

  beforeAll(async () => {
    temporaryDatabase = await createTemporaryDatabase();
    client = postgres(temporaryDatabase.url, { max: 1, prepare: false });
    const db = drizzle(client);

    try {
      await client.unsafe(readFileSync(resolve(import.meta.dirname, '../sql/000_extensions.sql'), 'utf8'));
      await migrate(db, { migrationsFolder: resolve(import.meta.dirname, '../drizzle') });

      await client.unsafe(`
        INSERT INTO users (id, email, timezone) VALUES
          ('00000000-0000-4000-8000-000000000201', 'synthetic-dashboard-owner@example.test', 'UTC'),
          ('00000000-0000-4000-8000-000000000202', 'synthetic-dashboard-other@example.test', 'UTC')
      `);

      await client.unsafe(`
        INSERT INTO usage_events (user_id, kind, qty, source_event_key, at)
        SELECT
          CASE WHEN i % 2 = 0
            THEN '00000000-0000-4000-8000-000000000201'::uuid
            ELSE '00000000-0000-4000-8000-000000000202'::uuid
          END,
          CASE WHEN i % 3 = 0
            THEN 'ai.managed_stt_seconds'
            ELSE 'ai.managed_llm_tokens'
          END,
          1 + (i % 60),
          'synthetic-dashboard-event-' || i,
          TIMESTAMP WITH TIME ZONE '2025-12-01 00:00:00+00'
            + (i % 730) * INTERVAL '1 day'
            + (i % 1440) * INTERVAL '1 minute'
        FROM generate_series(1, 50000) AS i
      `);

      await client.unsafe(`
        INSERT INTO meetings (id, owner_id, title, source_language, started_at, status)
        SELECT
          gen_random_uuid(),
          CASE WHEN i % 2 = 0
            THEN '00000000-0000-4000-8000-000000000201'::uuid
            ELSE '00000000-0000-4000-8000-000000000202'::uuid
          END,
          'Synthetic dashboard meeting',
          'en',
          TIMESTAMP WITH TIME ZONE '2025-12-01 00:00:00+00'
            + (i % 30) * INTERVAL '1 day'
            + (i % 1440) * INTERVAL '1 minute',
          CASE WHEN i % 4 = 0 THEN 'live' ELSE 'ended' END::meeting_status
        FROM generate_series(1, 30000) AS i
      `);

      await client.unsafe(`
        INSERT INTO meetings (id, owner_id, title, source_language, started_at, status) VALUES
          ('00000000-0000-4000-8000-000000000211',
           '00000000-0000-4000-8000-000000000201',
           'Synthetic boundary before', 'en',
           '2026-03-30 23:59:59+00', 'ended'),
          ('00000000-0000-4000-8000-000000000212',
           '00000000-0000-4000-8000-000000000201',
           'Synthetic boundary start live', 'en',
           '2026-03-31 00:00:00+00', 'live'),
          ('00000000-0000-4000-8000-000000000213',
           '00000000-0000-4000-8000-000000000201',
           'Synthetic boundary inside', 'en',
           '2026-03-31 12:00:00+00', 'ended'),
          ('00000000-0000-4000-8000-000000000214',
           '00000000-0000-4000-8000-000000000201',
           'Synthetic boundary end', 'en',
           '2026-04-01 00:00:00+00', 'live'),
          ('00000000-0000-4000-8000-000000000215',
           '00000000-0000-4000-8000-000000000202',
           'Synthetic boundary other', 'en',
           '2026-03-31 12:00:00+00', 'live')
      `);
      await client.unsafe('ANALYZE meetings');
      await client.unsafe('ANALYZE usage_events');
    } catch (error) {
      await client.end();
      await temporaryDatabase.cleanup();
      throw error;
    }
  }, 120_000);

  afterAll(async () => {
    try {
      await client?.end();
    } finally {
      await temporaryDatabase?.cleanup();
    }
  });

  it('uses existing global range indexes and preserves half-open meeting counts', async () => {
    if (!client) throw new Error('Dashboard range database was not initialized');

    const meetingPlanRows = await client.unsafe<{ 'QUERY PLAN': string }[]>(
      `EXPLAIN (FORMAT TEXT)
       SELECT count(id) FROM meetings
       WHERE started_at >= TIMESTAMP WITH TIME ZONE '2026-03-31 00:00:00+00'
         AND started_at < TIMESTAMP WITH TIME ZONE '2026-04-01 00:00:00+00'`,
    );
    const meetingPlan = meetingPlanRows.map((row) => row['QUERY PLAN']).join('\n');
    expect(meetingPlan).toMatch(/meetings_started_status_idx/);

    const usagePlanRows = await client.unsafe<{ 'QUERY PLAN': string }[]>(
      `EXPLAIN (FORMAT TEXT)
       SELECT kind, sum(qty) FROM usage_events
       WHERE kind IN ('ai.managed_stt_seconds', 'ai.managed_llm_tokens')
         AND at >= TIMESTAMP WITH TIME ZONE '2026-03-31 00:00:00+00'
         AND at < TIMESTAMP WITH TIME ZONE '2026-04-01 00:00:00+00'
       GROUP BY kind`,
    );
    const usagePlan = usagePlanRows.map((row) => row['QUERY PLAN']).join('\n');
    expect(usagePlan).toMatch(/usage_events_kind_at_idx/);

    const [ownerMeetingCount] = await client.unsafe<{ count: number }[]>(`
      SELECT count(id)::int AS count FROM meetings
      WHERE owner_id = '00000000-0000-4000-8000-000000000201'
        AND started_at >= '2026-03-31 00:00:00+00'
        AND started_at < '2026-04-01 00:00:00+00'
    `);
    expect(ownerMeetingCount?.count).toBe(2);

    const [allMeetingCount] = await client.unsafe<{ count: number }[]>(`
      SELECT count(id)::int AS count FROM meetings
      WHERE started_at >= '2026-03-31 00:00:00+00'
        AND started_at < '2026-04-01 00:00:00+00'
    `);
    expect(allMeetingCount?.count).toBe(3);

    const [boundary] = await client.unsafe<{ before: boolean; start: boolean; inside: boolean; end: boolean }[]>(`
      SELECT
        EXISTS (SELECT 1 FROM meetings WHERE id = '00000000-0000-4000-8000-000000000211') AS before,
        EXISTS (SELECT 1 FROM meetings WHERE id = '00000000-0000-4000-8000-000000000212') AS start,
        EXISTS (SELECT 1 FROM meetings WHERE id = '00000000-0000-4000-8000-000000000213') AS inside,
        EXISTS (SELECT 1 FROM meetings WHERE id = '00000000-0000-4000-8000-000000000214') AS end
    `);
    expect(boundary).toEqual({ before: true, start: true, inside: true, end: true });
  });

  it('filters own usage and meetings in representative scope-specific range queries', async () => {
    if (!client) throw new Error('Dashboard range database was not initialized');

    const usagePlanRows = await client.unsafe<{ 'QUERY PLAN': string }[]>(
      `EXPLAIN (FORMAT TEXT)
       SELECT kind, sum(qty) FROM usage_events
       WHERE user_id = '00000000-0000-4000-8000-000000000201'
         AND kind IN ('ai.managed_stt_seconds', 'ai.managed_llm_tokens')
         AND at >= TIMESTAMP WITH TIME ZONE '2026-03-31 00:00:00+00'
         AND at < TIMESTAMP WITH TIME ZONE '2026-04-01 00:00:00+00'
       GROUP BY kind`,
    );
    const usagePlan = usagePlanRows.map((row) => row['QUERY PLAN']).join('\n');
    expect(usagePlan).toMatch(/usage_events_(kind_at|user_at)_idx/);

    const meetingPlanRows = await client.unsafe<{ 'QUERY PLAN': string }[]>(
      `EXPLAIN (FORMAT TEXT)
       SELECT count(id) FROM meetings
       WHERE owner_id = '00000000-0000-4000-8000-000000000201'
         AND started_at >= TIMESTAMP WITH TIME ZONE '2026-03-31 00:00:00+00'
         AND started_at < TIMESTAMP WITH TIME ZONE '2026-04-01 00:00:00+00'`,
    );
    const meetingPlan = meetingPlanRows.map((row) => row['QUERY PLAN']).join('\n');
    expect(meetingPlan).toMatch(/meetings_owner_started_idx/);
  });
});
