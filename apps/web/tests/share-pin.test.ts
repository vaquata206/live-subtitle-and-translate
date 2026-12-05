import { describe, expect, it } from 'vitest';
import { hashSharePin, verifySharePin } from '../src/lib/shares/pin';

describe('meeting share PINs', () => {
  it('stores a salted hash and verifies the exact code', async () => {
    const hash = await hashSharePin('123456');
    expect(hash).not.toContain('123456');
    expect(await verifySharePin('123456', hash)).toBe(true);
    expect(await verifySharePin('654321', hash)).toBe(false);
  });

  it('rejects unknown or malformed hash formats', async () => {
    expect(await verifySharePin('123456', 'legacy-clear-text')).toBe(false);
  });
});
