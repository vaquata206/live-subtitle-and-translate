import { createHash, randomUUID } from 'node:crypto';
import postgres from 'postgres';

type TestUser = { id: string; token: string; role: 'user' | 'admin'; name: string };

function createTestUser(role: TestUser['role'], name: string): TestUser {
  return { id: randomUUID(), token: randomUUID().replaceAll('-', ''), role, name };
}

export async function seedWebDashboardFixtures(databaseUrl: string) {
  const client = postgres(databaseUrl, { max: 1, prepare: false });
  try {
    const roles = await client.unsafe<{ id: string; key: string }[]>(
      `SELECT id, key FROM roles WHERE key IN ('user', 'admin')`,
    );
    const userRole = roles.find((role) => role.key === 'user');
    const adminRole = roles.find((role) => role.key === 'admin');
    if (!userRole || !adminRole) throw new Error('Role fixtures were not seeded by the migrations.');

    const users = [
      createTestUser('user', 'PR7 User'),
      createTestUser('user', 'PR7 Other User'),
      createTestUser('admin', 'PR7 Admin'),
    ];
    for (const user of users) {
      const roleId = user.role === 'admin' ? adminRole.id : userRole.id;
      await client.unsafe('INSERT INTO users (id, email, name, role, role_id) VALUES ($1, $2, $3, $4, $5)', [
        user.id,
        `${user.name.toLowerCase().replaceAll(' ', '-')}@example.test`,
        user.name,
        user.role,
        roleId,
      ]);
      await client.unsafe(
        `INSERT INTO web_sessions (user_id, token_hash, expires_at, last_used_at)
         VALUES ($1, $2, $3, $4)`,
        [
          user.id,
          createHash('sha256').update(user.token).digest('hex'),
          new Date(Date.now() + 60 * 60 * 1000),
          new Date(),
        ],
      );
    }

    const [owner, other, admin] = users;
    if (!owner || !other || !admin) throw new Error('Could not construct dashboard user fixtures.');
    await client.unsafe(
      `INSERT INTO usage_events (user_id, kind, qty, source_event_key) VALUES
       ($1, 'ai.managed_stt_seconds', 75, 'pr7-user-stt'),
       ($1, 'ai.managed_llm_tokens', 37, 'pr7-user-llm'),
       ($2, 'ai.managed_stt_seconds', 45, 'pr7-other-stt'),
       ($2, 'ai.managed_llm_tokens', 11, 'pr7-other-llm'),
       ($3, 'ai.managed_stt_seconds', 30, 'pr7-admin-stt'),
       ($3, 'ai.managed_llm_tokens', 5, 'pr7-admin-llm')`,
      [owner.id, other.id, admin.id],
    );
    const startedAt = new Date();
    await client.unsafe(
      `INSERT INTO meetings (owner_id, title, platform, status, source_language, started_at, ended_at) VALUES
       ($1, 'Synthetic PR7 owner meeting', 'Google Meet', 'live', 'en', $4, NULL),
       ($2, 'Synthetic PR7 other meeting', 'Microsoft Teams', 'ended', 'en', $4, $4),
       ($3, 'Synthetic PR7 admin meeting', 'Zoom', 'live', 'en', $4, NULL)`,
      [owner.id, other.id, admin.id, startedAt],
    );

    return { userToken: owner.token, adminToken: admin.token };
  } finally {
    await client.end({ timeout: 5 });
  }
}
