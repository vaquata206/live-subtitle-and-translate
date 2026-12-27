import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  const where = vi.fn(async () => undefined);
  const set = vi.fn(() => ({ where }));
  const update = vi.fn(() => ({ set }));
  return {
    findOrCreateGoogleUser: vi.fn(),
    getServerDb: vi.fn(() => ({ update })),
    createExtensionSession: vi.fn(),
    update,
    set,
    where,
  };
});

vi.mock('@lst/db', () => ({
  schema: { deviceRefreshTokens: { tokenHash: 'tokenHash', revokedAt: 'revokedAt' } },
  and: (...args: unknown[]) => ({ kind: 'and', args }),
  eq: (column: unknown, value: unknown) => ({ column, value }),
  isNull: (column: unknown) => ({ isNull: column }),
}));

vi.mock('../src/lib/auth/server', () => ({
  AccountLinkRequiredError: class AccountLinkRequiredError extends Error {},
  findOrCreateGoogleUser: mocks.findOrCreateGoogleUser,
  getServerDb: mocks.getServerDb,
}));

vi.mock('../src/lib/auth/extension-session', async (importOriginal) => {
  const original = await importOriginal<typeof import('../src/lib/auth/extension-session')>();
  return { ...original, createExtensionSession: mocks.createExtensionSession };
});

import { GET as startGoogleExtensionLogin } from '../src/app/api/auth/extension/google/route';
import { GET as completeGoogleExtensionLogin } from '../src/app/api/auth/extension/google/callback/route';
import { POST as signOutExtension } from '../src/app/api/auth/extension/signout/route';
import { NextRequest } from 'next/server';
import { createHash } from 'node:crypto';

const extensionId = 'a'.repeat(32);
const redirectUri = `https://${extensionId}.chromiumapp.org/extension-auth`;
const clientState = 'C'.repeat(43);
const oauthState = 'O'.repeat(43);
const accessToken = 'T'.repeat(43);

function callbackRequest(query: string) {
  const cookies = new URLSearchParams({
    lst_ext_oauth_state: oauthState,
    lst_ext_oauth_verifier: 'V'.repeat(43),
    lst_ext_oauth_client_state: clientState,
    lst_ext_oauth_redirect: redirectUri,
  });
  const cookieHeader = [...cookies].map(([key, value]) => `${key}=${encodeURIComponent(value)}`).join('; ');
  return new NextRequest(`http://localhost:3000/api/auth/extension/google/callback?${query}`, {
    headers: { cookie: cookieHeader },
  });
}

describe('extension Google OAuth', () => {
  beforeEach(() => {
    vi.stubEnv('AUTH_GOOGLE_EXTENSION_ID', extensionId);
    vi.stubEnv('AUTH_GOOGLE_ID', 'synthetic-client-id');
    vi.stubEnv('AUTH_GOOGLE_SECRET', 'synthetic-client-secret');
    vi.stubEnv('DATABASE_URL', 'postgresql://synthetic');
    vi.stubEnv('NEXT_PUBLIC_APP_URL', 'http://localhost:3000');
    vi.stubEnv('NEXT_PUBLIC_REALTIME_URL', 'ws://localhost:4000');
    mocks.findOrCreateGoogleUser.mockReset().mockResolvedValue('synthetic-user-id');
    mocks.update.mockClear();
    mocks.set.mockClear();
    mocks.where.mockClear();
    mocks.createExtensionSession.mockReset().mockResolvedValue({
      token: accessToken,
      expiresAt: new Date('2026-12-08T10:00:00.000Z'),
    });
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ access_token: 'google-access-token', token_type: 'Bearer' })),
        )
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              sub: 'google-subject-id',
              email: 'account@example.test',
              email_verified: true,
              name: 'Synthetic User',
            }),
          ),
        ),
    );
  });

  it('starts Google OAuth with a validated extension callback and PKCE', async () => {
    const url = new URL('http://localhost:3000/api/auth/extension/google');
    url.searchParams.set('state', clientState);
    url.searchParams.set('redirect_uri', redirectUri);

    const response = await startGoogleExtensionLogin(new NextRequest(url));
    const authorization = new URL(response.headers.get('location')!);

    expect(authorization.origin).toBe('https://accounts.google.com');
    expect(authorization.searchParams.get('code_challenge_method')).toBe('S256');
    expect(authorization.searchParams.get('redirect_uri')).toBe(
      'http://localhost:3000/api/auth/extension/google/callback',
    );
    expect(response.cookies.get('lst_ext_oauth_client_state')?.value).toBe(clientState);
  });

  it('rejects extension callback URLs that do not belong to the configured extension', async () => {
    const url = new URL('http://localhost:3000/api/auth/extension/google');
    url.searchParams.set('state', clientState);
    url.searchParams.set('redirect_uri', 'https://another-extension.chromiumapp.org/extension-auth');

    const response = await startGoogleExtensionLogin(new NextRequest(url));
    expect(response.status).toBe(400);
  });

  it('maps the Google identity to the web account and returns only a short-lived extension token', async () => {
    const response = await completeGoogleExtensionLogin(callbackRequest(`code=google-code&state=${oauthState}`));
    const location = new URL(response.headers.get('location')!);
    const result = new URLSearchParams(location.hash.slice(1));

    expect(mocks.findOrCreateGoogleUser).toHaveBeenCalledWith({
      sub: 'google-subject-id',
      email: 'account@example.test',
      name: 'Synthetic User',
      picture: null,
    });
    expect(mocks.createExtensionSession).toHaveBeenCalledWith(
      expect.objectContaining({ update: expect.any(Function) }),
      'synthetic-user-id',
    );
    expect(location.origin).toBe(new URL(redirectUri).origin);
    expect(result.get('status')).toBe('success');
    expect(result.get('access_token')).toBe(accessToken);
    expect(result.get('realtime_url')).toBe('ws://localhost:4000/v1/publish');
    expect(response.cookies.get('lst_web_session')).toBeUndefined();
    expect(location.toString()).not.toContain('google-access-token');
    expect(location.toString()).not.toContain('account@example.test');
  });

  it('returns cancellation without exchanging credentials when Google sign-in is cancelled', async () => {
    const response = await completeGoogleExtensionLogin(callbackRequest(`error=access_denied&state=${oauthState}`));
    const result = new URLSearchParams(new URL(response.headers.get('location')!).hash.slice(1));

    expect(result.get('error')).toBe('cancelled');
    expect(mocks.createExtensionSession).not.toHaveBeenCalled();
  });

  it('reports provider failures without issuing an extension token', async () => {
    vi.mocked(fetch)
      .mockReset()
      .mockResolvedValueOnce(new Response('', { status: 500 }));
    const response = await completeGoogleExtensionLogin(callbackRequest(`code=google-code&state=${oauthState}`));
    const result = new URLSearchParams(new URL(response.headers.get('location')!).hash.slice(1));

    expect(result.get('error')).toBe('failed');
    expect(mocks.createExtensionSession).not.toHaveBeenCalled();
  });

  it('does not issue an extension token when the resolved account is unavailable', async () => {
    mocks.findOrCreateGoogleUser.mockRejectedValueOnce(new Error('Account is unavailable.'));
    const response = await completeGoogleExtensionLogin(callbackRequest(`code=google-code&state=${oauthState}`));
    const result = new URLSearchParams(new URL(response.headers.get('location')!).hash.slice(1));

    expect(result.get('error')).toBe('failed');
    expect(mocks.createExtensionSession).not.toHaveBeenCalled();
  });

  it('signs in even when no realtime service is configured', async () => {
    vi.stubEnv('NEXT_PUBLIC_REALTIME_URL', '');
    const response = await completeGoogleExtensionLogin(callbackRequest(`code=google-code&state=${oauthState}`));
    const result = new URLSearchParams(new URL(response.headers.get('location')!).hash.slice(1));

    expect(result.get('status')).toBe('success');
    expect(result.has('realtime_url')).toBe(false);
    expect(mocks.createExtensionSession).toHaveBeenCalled();
  });

  it('rejects an OAuth state mismatch without creating an extension token', async () => {
    const response = await completeGoogleExtensionLogin(callbackRequest(`code=google-code&state=${'M'.repeat(43)}`));
    const result = new URLSearchParams(new URL(response.headers.get('location')!).hash.slice(1));

    expect(result.get('error')).toBe('failed');
    expect(mocks.createExtensionSession).not.toHaveBeenCalled();
  });

  it('revokes the hashed extension token without accepting malformed requests', async () => {
    const invalid = await signOutExtension(
      new NextRequest('http://localhost:3000/api/auth/extension/signout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: 'short' }),
      }),
    );
    expect(invalid.status).toBe(400);
    expect(mocks.update).not.toHaveBeenCalled();

    const response = await signOutExtension(
      new NextRequest('http://localhost:3000/api/auth/extension/signout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: accessToken }),
      }),
    );
    expect(response.status).toBe(200);
    expect(mocks.set).toHaveBeenCalledWith({ revokedAt: expect.any(Date) });
    expect(mocks.where).toHaveBeenCalledWith({
      kind: 'and',
      args: [
        { column: 'tokenHash', value: createHash('sha256').update(accessToken).digest('hex') },
        { isNull: 'revokedAt' },
      ],
    });
  });
});
