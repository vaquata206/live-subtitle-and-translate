import { afterEach, describe, expect, it, vi } from 'vitest';

const postgresMock = vi.hoisted(() => vi.fn());
vi.mock('postgres', () => ({ default: postgresMock }));

import { createTemporaryDatabase } from './helpers/temporary-database';

function client(acquired: boolean) {
  return Object.assign(vi.fn().mockResolvedValue([{ acquired }]), {
    unsafe: vi.fn().mockResolvedValue([]),
    end: vi.fn().mockResolvedValue(undefined),
  });
}

describe('Neon test database lock', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    postgresMock.mockReset();
  });

  function configure() {
    vi.stubEnv('DB_TEST_PROVIDER', 'neon');
    vi.stubEnv('NEON_TEST_DATABASE_URL', 'postgresql://ep-example.neon.tech/test');
    vi.stubEnv('NEON_TEST_BRANCH_ID', 'br-test');
    vi.stubEnv('NEON_PRODUCTION_BRANCH_ID', 'br-production');
  }

  it('rejects another run before resetting its schemas', async () => {
    configure();
    const lock = client(false);
    postgresMock.mockReturnValueOnce(lock);

    await expect(createTemporaryDatabase()).rejects.toThrow('already in use');
    expect(postgresMock).toHaveBeenCalledTimes(1);
    expect(lock.end).toHaveBeenCalledOnce();
  });

  it('holds the lock through reset until cleanup', async () => {
    configure();
    const lock = client(true);
    const reset = client(false);
    postgresMock.mockReturnValueOnce(lock).mockReturnValueOnce(reset);

    const database = await createTemporaryDatabase();
    expect(reset.unsafe).toHaveBeenCalledTimes(4);
    expect(lock.end).not.toHaveBeenCalled();
    await database.cleanup();
    await database.cleanup();
    expect(lock.end).toHaveBeenCalledOnce();
  });

  it('releases the lock if the schema reset fails', async () => {
    configure();
    const lock = client(true);
    const reset = client(false);
    reset.unsafe.mockRejectedValueOnce(new Error('reset failed'));
    postgresMock.mockReturnValueOnce(lock).mockReturnValueOnce(reset);

    await expect(createTemporaryDatabase()).rejects.toThrow('reset failed');
    expect(lock.end).toHaveBeenCalledOnce();
    expect(reset.end).toHaveBeenCalledOnce();
  });
});
