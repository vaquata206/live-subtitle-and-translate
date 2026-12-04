import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const derive = promisify(scrypt);
const KEY_BYTES = 32;

export async function hashSharePin(pin: string): Promise<string> {
  const salt = randomBytes(16);
  const key = (await derive(pin, salt, KEY_BYTES)) as Buffer;
  return `scrypt-v1$${salt.toString('base64url')}$${key.toString('base64url')}`;
}

export async function verifySharePin(pin: string, stored: string): Promise<boolean> {
  const [version, saltPart, keyPart, ...extra] = stored.split('$');
  if (version !== 'scrypt-v1' || !saltPart || !keyPart || extra.length) return false;
  let salt: Buffer;
  let expected: Buffer;
  try {
    salt = Buffer.from(saltPart, 'base64url');
    expected = Buffer.from(keyPart, 'base64url');
  } catch {
    return false;
  }
  if (salt.length !== 16 || expected.length !== KEY_BYTES) return false;
  const actual = (await derive(pin, salt, KEY_BYTES)) as Buffer;
  return timingSafeEqual(expected, actual);
}
