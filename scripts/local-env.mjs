import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';

const commonWeb = [
  'DATABASE_URL',
  'AUTH_SECRET',
  'AUTH_GOOGLE_ID',
  'AUTH_GOOGLE_SECRET',
  'AUTH_GOOGLE_EXTENSION_ID',
  'AUTH_ROLE_ID_READ_ENABLED',
  'APP_DASHBOARD_V1_ENABLED',
  'APP_MEETINGS_V1_ENABLED',
  'NEXT_PUBLIC_APP_URL',
  'NEXT_PUBLIC_REALTIME_URL',
  'REDIS_URL',
  'SMTP_URL',
  'LOG_LEVEL',
  'DEEPGRAM_API_KEY',
  'OPENAI_API_KEY',
];

const keysByScope = {
  web: commonWeb,
  realtime: ['DATABASE_URL', 'AUTH_ROLE_ID_READ_ENABLED', 'HOST', 'LOG_LEVEL'],
  worker: ['REDIS_URL'],
  db: ['DATABASE_URL', 'DATABASE_URL_UNPOOLED'],
};

export function loadLocalEnv(scope, file, target = process.env) {
  const keys = keysByScope[scope];
  if (!keys) throw new Error(`Unknown local environment scope: ${scope}`);

  let contents;
  try {
    contents = readFileSync(file, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return;
    throw error;
  }
  const values = parseEnv(contents.replace(/^\uFEFF/, ''));
  const externallySetDatabase = target.DATABASE_URL !== undefined;
  for (const key of keys) {
    // An externally selected database must not inherit a direct URL for another database.
    if (scope === 'db' && key === 'DATABASE_URL_UNPOOLED' && externallySetDatabase) continue;
    if (target[key] === undefined && values[key] !== undefined) target[key] = values[key];
  }
  const realtimePort = target.REALTIME_PORT ?? values.REALTIME_PORT;
  if (scope === 'realtime' && target.PORT === undefined && realtimePort !== undefined) {
    target.PORT = realtimePort;
  }
}
