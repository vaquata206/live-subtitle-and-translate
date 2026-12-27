import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { AccountTimezoneUpdateSchema, MeetingIdParamsSchema, MeetingMetadataQuerySchema } from '@lst/protocol';

const mocks = vi.hoisted(() => ({
  getCurrentUser: vi.fn(),
  getServerDb: vi.fn(() => ({ marker: 'db' })),
  getExtensionSession: vi.fn(),
  getUserPermissions: vi.fn(),
  getActiveSubscriptionPlan: vi.fn(),
}));

vi.mock('../src/lib/auth/server', () => ({
  getCurrentUser: mocks.getCurrentUser,
  getServerDb: mocks.getServerDb,
}));
vi.mock('../src/lib/auth/extension-session', () => ({
  getExtensionSession: mocks.getExtensionSession,
}));
vi.mock('../src/lib/auth/authorization', () => ({
  getUserPermissions: mocks.getUserPermissions,
  hasPermission: (permissions: Set<string>, key: string) => permissions.has(key),
}));
vi.mock('../src/lib/subscriptions', () => ({
  getActiveSubscriptionPlan: mocks.getActiveSubscriptionPlan,
}));

import { withExtensionAuth, withWebAuth } from '../src/lib/auth/api-middleware';
import { GET as getAdminUsers, POST as searchAdminUsers } from '../src/app/api/admin/users/route';
import { GET as getAdminUser } from '../src/app/api/admin/users/[id]/route';
import { GET as getMeeting } from '../src/app/api/meetings/[id]/route';
import { GET as getExtensionAccount } from '../src/app/api/auth/extension/account/route';

const token = 'T'.repeat(43);
const request = (authorization?: string) =>
  new Request('http://localhost/api/test', {
    headers: authorization ? { authorization } : {},
  });

describe('API authentication middleware', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('rejects unauthenticated web requests before the handler, including forged identity headers', async () => {
    mocks.getCurrentUser.mockResolvedValue(null);
    const handler = vi.fn(async () => new Response(null, { status: 204 }));
    const route = withWebAuth(handler);
    const response = await route(new Request('http://localhost/api/test', { headers: { 'x-user-id': 'admin' } }));
    expect(response.status).toBe(401);
    expect(handler).not.toHaveBeenCalled();
    expect((await getAdminUsers(request())).status).toBe(401);
    expect((await searchAdminUsers(request())).status).toBe(401);
    expect(
      (await getAdminUser(request(), { params: Promise.resolve({ id: '00000000-0000-4000-8000-000000000001' }) }))
        .status,
    ).toBe(401);
    expect((await getMeeting(request(), { params: Promise.resolve({ id: 'meeting-id' }) })).status).toBe(401);
    expect(mocks.getUserPermissions).not.toHaveBeenCalled();
  });

  it('still denies an authenticated user without the required admin permission', async () => {
    mocks.getCurrentUser.mockResolvedValue({ id: 'actor-id' });
    mocks.getUserPermissions.mockResolvedValue(new Set());
    expect((await getAdminUsers(request())).status).toBe(403);
    expect(mocks.getUserPermissions).toHaveBeenCalledWith({ marker: 'db' }, 'actor-id');
  });

  it('passes the authenticated web actor and dynamic route context to the handler', async () => {
    const actor = { id: 'actor-id' };
    const context = { params: Promise.resolve({ id: 'meeting-id' }) };
    mocks.getCurrentUser.mockResolvedValue(actor);
    const handler = vi.fn(async (_request: Request, _actor: unknown, _context: typeof context) => new Response());
    const input = request();
    expect((await withWebAuth(handler)(input, context)).status).toBe(200);
    expect(handler).toHaveBeenCalledWith(input, actor, context);
  });

  it('authenticates configured routes before permission and input checks', async () => {
    mocks.getCurrentUser.mockResolvedValue(null);
    const body = AccountTimezoneUpdateSchema;
    const parseBody = vi.spyOn(body, 'safeParse');
    const handler = vi.fn(async () => new Response());
    const route = withWebAuth({ permission: 'roles.manage', body }, handler);
    const response = await route(new Request('http://localhost/api/test', { method: 'POST', body: '{' }));

    expect(response.status).toBe(401);
    expect(mocks.getUserPermissions).not.toHaveBeenCalled();
    expect(parseBody).not.toHaveBeenCalled();
    expect(handler).not.toHaveBeenCalled();
  });

  it('checks a configured permission before validating input by default', async () => {
    mocks.getCurrentUser.mockResolvedValue({ id: 'actor-id' });
    mocks.getUserPermissions.mockResolvedValue(new Set());
    const body = AccountTimezoneUpdateSchema;
    const parseBody = vi.spyOn(body, 'safeParse');
    const handler = vi.fn(async () => new Response());
    const route = withWebAuth({ permission: 'roles.manage', body }, handler);
    const response = await route(new Request('http://localhost/api/test', { method: 'POST', body: '{' }));

    expect(response.status).toBe(403);
    expect(parseBody).not.toHaveBeenCalled();
    expect(handler).not.toHaveBeenCalled();
  });

  it('validates configured body, query and params and passes parsed data to the handler', async () => {
    const actor = { id: 'actor-id' };
    mocks.getCurrentUser.mockResolvedValue(actor);
    const handler = vi.fn(async () => new Response(null, { status: 204 }));
    const route = withWebAuth(
      {
        body: AccountTimezoneUpdateSchema,
        query: MeetingMetadataQuerySchema,
        params: MeetingIdParamsSchema,
      },
      handler,
    );
    const input = new Request('http://localhost/api/test?status=live', {
      method: 'POST',
      body: JSON.stringify({ timezone: 'UTC' }),
    });
    const context = { params: Promise.resolve({ id: '00000000-0000-4000-8000-000000000001' }) };
    const response = await route(input, context);

    expect(response.status).toBe(204);
    expect(handler).toHaveBeenCalledWith(input, actor, {
      body: { timezone: 'UTC' },
      query: { status: 'live', limit: 50, offset: 0 },
      params: { id: '00000000-0000-4000-8000-000000000001' },
    });
  });

  it.each([
    {
      name: 'invalid JSON body',
      options: { body: AccountTimezoneUpdateSchema },
      request: () => new Request('http://localhost/api/test', { method: 'POST', body: '{' }),
      context: undefined,
    },
    {
      name: 'invalid body schema',
      options: { body: AccountTimezoneUpdateSchema },
      request: () =>
        new Request('http://localhost/api/test', {
          method: 'POST',
          body: JSON.stringify({ timezone: 'Not/A_Timezone' }),
        }),
      context: undefined,
    },
    {
      name: 'invalid query',
      options: { query: MeetingMetadataQuerySchema },
      request: () => new Request('http://localhost/api/test?limit=nope'),
      context: undefined,
    },
    {
      name: 'invalid route params',
      options: { params: MeetingIdParamsSchema },
      request: () => new Request('http://localhost/api/test'),
      context: { params: Promise.resolve({ id: 'not-a-uuid' }) },
    },
  ])('returns invalid_input for $name', async ({ options, request, context }) => {
    mocks.getCurrentUser.mockResolvedValue({ id: 'actor-id' });
    const handler = vi.fn(async () => new Response());
    const route = withWebAuth(options, handler);

    const response = await route(request(), context);

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: 'invalid_input' });
    expect(handler).not.toHaveBeenCalled();
  });

  it('can preserve validation-before-permission ordering for configured routes', async () => {
    mocks.getCurrentUser.mockResolvedValue({ id: 'actor-id' });
    const handler = vi.fn(async () => new Response());
    const route = withWebAuth(
      { permission: 'roles.manage', body: AccountTimezoneUpdateSchema, order: ['body', 'permission'] },
      handler,
    );
    const response = await route(new Request('http://localhost/api/test', { method: 'POST', body: '{' }));

    expect(response.status).toBe(400);
    expect(mocks.getUserPermissions).not.toHaveBeenCalled();
    expect(handler).not.toHaveBeenCalled();
  });

  it.each([undefined, 'Basic abc', 'Bearer short', `Bearer ${token} extra`])(
    'rejects an absent or malformed authorization header',
    async (header) => {
      const handler = vi.fn(async () => new Response());
      expect((await withExtensionAuth(handler)(request(header))).status).toBe(401);
      expect(mocks.getExtensionSession).not.toHaveBeenCalled();
      expect(handler).not.toHaveBeenCalled();
    },
  );

  it('rejects an invalid, expired or revoked extension session before the handler', async () => {
    mocks.getExtensionSession.mockResolvedValue(null);
    const handler = vi.fn(async () => new Response());
    expect((await withExtensionAuth(handler)(request(`Bearer ${token}`))).status).toBe(401);
    expect(
      (
        await getExtensionAccount(
          new NextRequest('http://localhost/api/auth/extension/account', {
            headers: { authorization: `Bearer ${token}` },
          }),
        )
      ).status,
    ).toBe(401);
    expect(mocks.getExtensionSession).toHaveBeenCalledWith({ marker: 'db' }, token);
    expect(handler).not.toHaveBeenCalled();
  });

  it('passes a validated extension session to the handler', async () => {
    const actor = { userId: 'owner-id' };
    mocks.getExtensionSession.mockResolvedValue(actor);
    const handler = vi.fn(async () => new Response(null, { status: 204 }));
    const input = request(`Bearer ${token}`);
    expect((await withExtensionAuth(handler)(input)).status).toBe(204);
    expect(handler).toHaveBeenCalledWith(input, { actor, db: { marker: 'db' }, token });
  });

  it.each([{ name: 'Synthetic plan' }, null])('returns the authenticated extension account plan', async (plan) => {
    const actor = { userId: 'owner-id', name: 'Synthetic user', email: 'synthetic@example.test' };
    mocks.getExtensionSession.mockResolvedValue(actor);
    mocks.getActiveSubscriptionPlan.mockResolvedValue(plan);
    const response = await getExtensionAccount(
      new NextRequest('http://localhost/api/auth/extension/account', {
        headers: { authorization: `Bearer ${token}` },
      }),
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      name: actor.name,
      email: actor.email,
      plan: plan?.name ?? 'Chưa có gói',
    });
    expect(mocks.getActiveSubscriptionPlan).toHaveBeenCalledWith({ marker: 'db' }, actor.userId);
  });
});
