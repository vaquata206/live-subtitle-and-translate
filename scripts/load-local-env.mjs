import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadLocalEnv } from './local-env.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const normalize = (path) => (process.platform === 'win32' ? resolve(path).toLowerCase() : resolve(path));
const scopes = new Map([
  [normalize(resolve(root, 'apps/web')), 'web'],
  [normalize(resolve(root, 'apps/realtime')), 'realtime'],
  [normalize(resolve(root, 'apps/worker')), 'worker'],
  [normalize(resolve(root, 'packages/db')), 'db'],
]);
const scope = scopes.get(normalize(process.cwd()));
if (!scope) throw new Error('Local environment loader must run from a supported workspace directory.');
loadLocalEnv(scope, resolve(root, '.env.local'));
