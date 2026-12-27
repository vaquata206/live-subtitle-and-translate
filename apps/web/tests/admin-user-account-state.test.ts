import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Purpose: create stable spies for auth dependencies used by account-state route tests.
 * Inputs: none.
 * Output: mock functions for current-user lookup and permission authorization.
 * Errors: none; configured mock failures are asserted by individual tests.
 * Side effects: allocates test spies only.
 * Constraints: use hoisted mocks so Vitest can replace modules before route imports.
 */
const mocks = vi.hoisted(() => ({
  getCurrentUser: vi.fn(),
  requireAdminApiPermission: vi.fn(),
}));

/**
 * Purpose: provide the test-controlled authenticated-user lookup to the route.
 * Inputs: none.
 * Output: the mocked auth module.
 * Errors: none; the spy's configured behavior is returned to the caller.
 * Side effects: registers a Vitest module mock.
 * Constraints: this factory runs before the route module is imported.
 */
vi.mock('../src/lib/auth/server', () => ({ getCurrentUser: mocks.getCurrentUser }));
/**
 * Purpose: replace the permission guard with a per-test configurable spy.
 * Inputs: none.
 * Output: the mocked admin API module.
 * Errors: none; test cases choose allow/deny outcomes.
 * Side effects: registers a Vitest module mock.
 * Constraints: preserve the helper's response shape expected by the route.
 */
vi.mock('../src/lib/auth/admin-api', () => ({
  requireAdminApiPermission: mocks.requireAdminApiPermission,
}));

import { PATCH } from '../src/app/api/admin/users/[id]/route';

const actor = {
  id: '00000000-0000-4000-8000-000000000010',
  email: 'admin@example.test',
  name: 'Synthetic admin',
  image: null,
  role: 'admin',
} as const;
const targetId = '00000000-0000-4000-8000-000000000011';
let transaction: ReturnType<typeof vi.fn>;

/**
 * Purpose: build a PATCH request for one account-state action.
 * Inputs: action string serialized as the request's JSON action field.
 * Output: a Request targeting the synthetic account route.
 * Errors: none; request construction does not parse or validate the action.
 * Side effects: none.
 * Constraints: callers supply the action expected by the test scenario.
 */
function request(action: string) {
  return new Request(`http://localhost/api/admin/users/${targetId}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action }),
  });
}

/**
 * Purpose: verify authentication, permission, input-validation and self-action gates.
 * Inputs: Vitest test callbacks.
 * Output: registers the account-state API unit tests.
 * Errors: assertion failures fail the corresponding test.
 * Side effects: configures and resets route dependency mocks between tests.
 * Constraints: database transitions are covered by PostgreSQL integration tests.
 */
describe('admin user account state API', () => {
  /**
   * Purpose: reset auth mocks and provide a default authorized operator and transaction spy.
   * Inputs: none.
   * Output: resolves after the test fixture is prepared.
   * Errors: none expected.
   * Side effects: clears/reconfigures Vitest mocks and updates the transaction spy.
   * Constraints: each test starts from an authenticated actor with user.manage.
   */
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getCurrentUser.mockResolvedValue(actor);
    transaction = vi.fn();
    mocks.requireAdminApiPermission.mockResolvedValue({
      actor,
      db: { transaction },
      permissions: new Set(['user.manage']),
    });
  });

  /**
   * Purpose: prove unauthenticated calls stop before permission lookup or mutation.
   * Inputs: none; uses the shared synthetic target and request helper.
   * Output: resolves after asserting HTTP 401 and an untouched permission spy.
   * Errors: assertion failures indicate the auth middleware was bypassed.
   * Side effects: configures the current-user mock to return null.
   * Constraints: the route must authenticate before calling admin authorization.
   */
  it('rejects unauthenticated requests before checking permissions', async () => {
    mocks.getCurrentUser.mockResolvedValue(null);

    const response = await PATCH(request('lock'), { params: Promise.resolve({ id: targetId }) });

    expect(response.status).toBe(401);
    expect(mocks.requireAdminApiPermission).not.toHaveBeenCalled();
  });

  /**
   * Purpose: prove the configured auth middleware requires user.manage before mutation.
   * Inputs: none; uses the shared synthetic target and request helper.
   * Output: resolves after asserting HTTP 403 and the account API's stable permission error.
   * Errors: assertion failures indicate missing/incorrect server authorization.
   * Side effects: configures the permission mock to deny the actor.
   * Constraints: the transaction must not run when permission is denied.
   */
  it('requires user.manage and returns the shared permission error', async () => {
    mocks.requireAdminApiPermission.mockResolvedValue({
      response: Response.json({ error: 'forbidden' }, { status: 403 }),
    });

    const response = await PATCH(request('lock'), { params: Promise.resolve({ id: targetId }) });

    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: 'permission_denied' });
    expect(mocks.requireAdminApiPermission).toHaveBeenCalledWith(actor, 'user.manage');
  });

  /**
   * Purpose: prove malformed target IDs and unsupported actions fail validation.
   * Inputs: none; sends invalid route parameters and JSON action values.
   * Output: resolves after asserting HTTP 400 and no transaction invocation.
   * Errors: assertion failures indicate malformed input reached account mutation.
   * Side effects: invokes the route with two invalid requests.
   * Constraints: validation occurs before opening a transaction.
   */
  it('rejects invalid parameters and payloads before opening a transaction', async () => {
    const invalidParams = await PATCH(request('lock'), { params: Promise.resolve({ id: 'not-a-uuid' }) });
    const invalidBody = await PATCH(request('delete'), { params: Promise.resolve({ id: targetId }) });

    expect(invalidParams.status).toBe(400);
    expect(invalidBody.status).toBe(400);
    expect(transaction).not.toHaveBeenCalled();
  });

  /**
   * Purpose: prove an operator cannot lock or soft-delete their own account.
   * Inputs: none; builds a request whose target ID equals the actor ID.
   * Output: resolves after asserting HTTP 403 and no transaction invocation.
   * Errors: assertion failures indicate a forbidden self-action was accepted.
   * Side effects: invokes the route for both self-lock and self-delete actions.
   * Constraints: unlock is not covered because the contract forbids only self lock/delete.
   */
  it('rejects self lock and soft-delete before opening a transaction', async () => {
    for (const action of ['lock', 'soft_delete']) {
      const selfRequest = new Request(`http://localhost/api/admin/users/${actor.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
      });

      const response = await PATCH(selfRequest, { params: Promise.resolve({ id: actor.id }) });
      expect(response.status).toBe(403);
      expect(await response.json()).toEqual({ error: 'self_action_denied' });
    }

    expect(transaction).not.toHaveBeenCalled();
  });
});
