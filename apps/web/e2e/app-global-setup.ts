import { spawn, type ChildProcess } from 'node:child_process';
import { resolve } from 'node:path';
import {
  createTemporaryDatabase,
  migrateTemporaryDatabase,
} from '../../../packages/db/tests/helpers/temporary-database.js';
import { seedWebDashboardFixtures } from '../../../packages/db/tests/helpers/web-dashboard-fixtures.js';

export default async function globalSetup() {
  const previousEnvironment = {
    databaseUrl: process.env.DATABASE_URL,
    dashboardEnabled: process.env.APP_DASHBOARD_V1_ENABLED,
    userToken: process.env.E2E_PR7_USER_TOKEN,
    adminToken: process.env.E2E_PR7_ADMIN_TOKEN,
    customToken: process.env.E2E_PR8_CUSTOM_TOKEN,
    roleReads: process.env.AUTH_ROLE_ID_READ_ENABLED,
  };
  let temporaryDatabase: Awaited<ReturnType<typeof createTemporaryDatabase>> | undefined;
  let server: ChildProcess | undefined;

  try {
    temporaryDatabase = await createTemporaryDatabase();
    await migrateTemporaryDatabase(temporaryDatabase.url);
    const fixtures = await seedWebDashboardFixtures(temporaryDatabase.url);
    process.env.DATABASE_URL = temporaryDatabase.url;
    process.env.APP_DASHBOARD_V1_ENABLED = 'true';
    process.env.E2E_PR7_USER_TOKEN = fixtures.userToken;
    process.env.E2E_PR7_ADMIN_TOKEN = fixtures.adminToken;
    process.env.E2E_PR8_CUSTOM_TOKEN = fixtures.customToken;
    process.env.AUTH_ROLE_ID_READ_ENABLED = 'true';

    const appDirectory = resolve(import.meta.dirname, '..');
    const nextCli = resolve(appDirectory, 'node_modules/next/dist/bin/next');
    const nextServer = spawn(process.execPath, [nextCli, 'dev', '--port', '3011'], {
      cwd: appDirectory,
      env: process.env,
      stdio: 'inherit',
    });
    server = nextServer;
    await waitForServer(nextServer);
    const startedServer = nextServer;

    return async () => {
      try {
        await stopServer(startedServer);
      } finally {
        try {
          await temporaryDatabase?.cleanup();
        } finally {
          restoreEnvironment('DATABASE_URL', previousEnvironment.databaseUrl);
          restoreEnvironment('APP_DASHBOARD_V1_ENABLED', previousEnvironment.dashboardEnabled);
          restoreEnvironment('E2E_PR7_USER_TOKEN', previousEnvironment.userToken);
          restoreEnvironment('E2E_PR7_ADMIN_TOKEN', previousEnvironment.adminToken);
          restoreEnvironment('E2E_PR8_CUSTOM_TOKEN', previousEnvironment.customToken);
          restoreEnvironment('AUTH_ROLE_ID_READ_ENABLED', previousEnvironment.roleReads);
        }
      }
    };
  } catch (error) {
    if (server) await stopServer(server);
    await temporaryDatabase?.cleanup();
    restoreEnvironment('DATABASE_URL', previousEnvironment.databaseUrl);
    restoreEnvironment('APP_DASHBOARD_V1_ENABLED', previousEnvironment.dashboardEnabled);
    restoreEnvironment('E2E_PR7_USER_TOKEN', previousEnvironment.userToken);
    restoreEnvironment('E2E_PR7_ADMIN_TOKEN', previousEnvironment.adminToken);
    restoreEnvironment('E2E_PR8_CUSTOM_TOKEN', previousEnvironment.customToken);
    restoreEnvironment('AUTH_ROLE_ID_READ_ENABLED', previousEnvironment.roleReads);
    throw error;
  }
}

async function waitForServer(server: ChildProcess) {
  const deadline = Date.now() + 120_000;
  let spawnError: Error | undefined;
  server.once('error', (error) => {
    spawnError = error;
  });

  while (Date.now() < deadline) {
    if (spawnError) throw spawnError;
    if (server.exitCode !== null) throw new Error(`Next.js exited during startup with code ${server.exitCode}.`);
    try {
      const response = await fetch('http://localhost:3011/login');
      if (response.status < 500) return;
    } catch {
      // The server is not listening yet.
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }

  throw new Error('Next.js did not become ready within 120 seconds.');
}

async function stopServer(server: ChildProcess) {
  if (server.exitCode !== null) return;

  const exited = new Promise<void>((resolve) => {
    server.once('exit', () => resolve());
  });
  server.kill('SIGTERM');
  if (await Promise.race([exited.then(() => true), delay(10_000).then(() => false)])) return;

  server.kill('SIGKILL');
  if (!(await Promise.race([exited.then(() => true), delay(2_000).then(() => false)]))) {
    throw new Error('Could not stop the Next.js test server.');
  }
}

function delay(milliseconds: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, milliseconds));
}

function restoreEnvironment(key: string, value: string | undefined) {
  if (value === undefined) delete process.env[key];
  else process.env[key] = value;
}
