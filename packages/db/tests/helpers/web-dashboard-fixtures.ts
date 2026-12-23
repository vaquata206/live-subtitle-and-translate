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
    const [customRole] = await client.unsafe<{ id: string }[]>(
      `INSERT INTO roles (key, name) VALUES ('pr8_test_role', 'PR8 Test Role') RETURNING id`,
    );
    if (!customRole) throw new Error('Could not construct custom role fixture.');
    await client.unsafe(
      `INSERT INTO role_permissions (role_id, permission_key) VALUES
       ($1, 'meetings.list.own'), ($1, 'meetings.metadata.read.own'), ($1, 'meetings.content.read.own')`,
      [customRole.id],
    );

    const users = [
      createTestUser('user', 'PR7 User'),
      createTestUser('user', 'PR7 Other User'),
      createTestUser('admin', 'PR7 Admin'),
      createTestUser('user', 'PR8 Custom User'),
    ];
    for (const user of users) {
      const roleId =
        user.name === 'PR8 Custom User' ? customRole.id : user.role === 'admin' ? adminRole.id : userRole.id;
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

    const [owner, other, admin, custom] = users;
    if (!owner || !other || !admin || !custom) throw new Error('Could not construct dashboard user fixtures.');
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
    const meetings = await client.unsafe<{ id: string; title: string }[]>(
      `INSERT INTO meetings (owner_id, title, platform, status, source_language, started_at, ended_at) VALUES
       ($1, 'Synthetic PR7 owner meeting', 'Google Meet', 'live', 'en', $4, NULL),
       ($2, 'Synthetic PR7 other meeting', 'Microsoft Teams', 'ended', 'en', $4, $4),
       ($3, 'Synthetic PR7 admin meeting', 'Zoom', 'live', 'en', $4, NULL),
       ($1, 'Synthetic expired owner meeting', 'Zoom', 'ended', 'en', $5, $5),
       ($3, 'Synthetic old admin meeting', 'Zoom', 'ended', 'en', $5, $5),
       ($6, 'Synthetic old custom meeting', 'Zoom', 'ended', 'en', $5, $5)
       RETURNING id, title`,
      [owner.id, other.id, admin.id, startedAt, new Date(Date.now() - 90 * 86_400_000), custom.id],
    );
    const ownerMeeting = meetings.find((meeting) => meeting.title === 'Synthetic PR7 owner meeting');
    const adminMeeting = meetings.find((meeting) => meeting.title === 'Synthetic old admin meeting');
    const liveAdminMeeting = meetings.find((meeting) => meeting.title === 'Synthetic PR7 admin meeting');
    if (!ownerMeeting || !adminMeeting || !liveAdminMeeting) throw new Error('Could not construct meeting fixtures.');
    const minutes = {
      title: 'Synthetic minutes',
      date: Date.now(),
      durationMinutes: 5,
      participants: ['Synthetic participant'],
      summary: 'Synthetic summary',
      topics: [{ title: 'Synthetic topic', points: ['Synthetic point'], refs: [] }],
      decisions: [{ text: 'Synthetic decision', refs: [] }],
      actionItems: [{ task: 'Synthetic action', owner: 'Synthetic owner', due: '', refs: [] }],
      openQuestions: [],
      nextSteps: [],
    };
    // Share validation needs real synthetic content on the live owner meeting,
    // not only on the ended owner-history fixture.
    for (const meeting of [ownerMeeting, adminMeeting, liveAdminMeeting]) {
      await client.unsafe(
        `INSERT INTO segments (meeting_id, id, seq, speaker_idx, start_ms, end_ms, text, lang)
         VALUES ($1, 'synthetic-segment', 1, 0, 1000, 2000, 'Synthetic subtitle', 'en')`,
        [meeting.id],
      );
      await client.unsafe(
        `INSERT INTO segment_translations (meeting_id, segment_id, lang, text)
         VALUES ($1, 'synthetic-segment', 'vi', 'Synthetic translation')`,
        [meeting.id],
      );
      await client.unsafe('INSERT INTO summaries (meeting_id, minutes) VALUES ($1, $2::jsonb)', [
        meeting.id,
        JSON.stringify(minutes),
      ]);
    }

    return { userToken: owner.token, adminToken: admin.token, customToken: custom.token };
  } finally {
    await client.end({ timeout: 5 });
  }
}
