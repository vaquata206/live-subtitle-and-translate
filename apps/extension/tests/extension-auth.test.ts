import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearExtensionAuth,
  createOAuthState,
  extensionAuthStatus,
  fetchExtensionAccount,
  getWebAppOrigin,
  parseOAuthCompletion,
  type ExtensionAuthSession,
} from '../src/lib/extension-auth';

const redirectUri = 'https://abcdefghijklmnopabcdefghijklmnop.chromiumapp.org/extension-auth';
const state = 'A'.repeat(43);
const expiresAt = '2026-12-09T10:00:00.000Z';

function completionUrl(values: Record<string, string>) {
  const url = new URL(redirectUri);
  url.hash = new URLSearchParams({ state, ...values }).toString();
  return url.toString();
}

describe('extension Google auth', () => {
  beforeEach(() => {
    vi.stubGlobal('chrome', {
      storage: { local: { remove: vi.fn(async () => undefined) } },
    });
  });

  it('requires a valid web origin and reports missing or unsafe build configuration', () => {
    expect(() => getWebAppOrigin(undefined)).toThrow(/Thiếu VITE_WEB_APP_URL/);
    expect(() => getWebAppOrigin('not a url')).toThrow(/URL hợp lệ/);
    expect(() => getWebAppOrigin('http://web.example.test')).toThrow(/HTTPS/);
    expect(getWebAppOrigin('http://localhost:3000/')).toBe('http://localhost:3000');
    expect(getWebAppOrigin('https://web.example.test')).toBe('https://web.example.test');
  });

  it('validates OAuth state, stores the opaque token, and classifies expiry', () => {
    const now = Date.parse('2026-12-08T10:00:00.000Z');
    const session = parseOAuthCompletion(
      completionUrl({
        status: 'success',
        access_token: 't'.repeat(43),
        expires_at: expiresAt,
        realtime_url: 'wss://realtime.example.test/v1/publish',
      }),
      redirectUri,
      state,
      now,
    );

    expect(session).toEqual({
      accessToken: 't'.repeat(43),
      expiresAt,
      realtimeUrl: 'wss://realtime.example.test/v1/publish',
    });
    expect(extensionAuthStatus(session, Date.parse(expiresAt))).toBe('expired');
    expect(createOAuthState()).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it('reports cancellation and server denial distinctly and rejects invalid or expired callbacks', () => {
    expect(() =>
      parseOAuthCompletion(completionUrl({ status: 'error', error: 'cancelled' }), redirectUri, state),
    ).toThrow(/hủy đăng nhập/);

    expect(() =>
      parseOAuthCompletion(completionUrl({ status: 'error', error: 'forbidden' }), redirectUri, state),
    ).toThrow(/chưa được cấp quyền/);

    expect(() =>
      parseOAuthCompletion(
        completionUrl({
          status: 'success',
          access_token: 't'.repeat(43),
          expires_at: '2026-12-08T09:00:00.000Z',
          realtime_url: 'wss://realtime.example.test/v1/publish',
        }),
        redirectUri,
        state,
        Date.parse('2026-12-08T10:00:00.000Z'),
      ),
    ).toThrow(/hết hạn/);

    expect(() =>
      parseOAuthCompletion(completionUrl({ status: 'error', error: 'failed' }), redirectUri, 'B'.repeat(43)),
    ).toThrow(/state không khớp/);
  });

  it('clears the locally stored extension token on sign-out', async () => {
    await clearExtensionAuth();
    const chromeApi = vi.mocked(chrome);
    expect(chromeApi.storage.local.remove).toHaveBeenCalledWith('extensionAuth');
  });

  it('classifies a persisted expired session without making local features depend on it', () => {
    const session: ExtensionAuthSession = {
      accessToken: 't'.repeat(43),
      expiresAt: '2026-12-08T09:00:00.000Z',
      realtimeUrl: 'wss://realtime.example.test/v1/publish',
    };
    expect(extensionAuthStatus(session, Date.parse('2026-12-08T10:00:00.000Z'))).toBe('expired');
    expect(extensionAuthStatus(null)).toBe('signed_out');
  });

  it('loads the signed-in user and plan from the authenticated account endpoint', async () => {
    vi.stubEnv('VITE_WEB_APP_URL', 'http://localhost:3000');
    const fetchMock = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            name: 'Synthetic User',
            email: 'account@example.test',
            plan: 'Free',
          }),
        ),
    );
    vi.stubGlobal('fetch', fetchMock);
    const account = await fetchExtensionAccount({
      accessToken: 't'.repeat(43),
      expiresAt,
    });
    expect(account).toEqual({ name: 'Synthetic User', email: 'account@example.test', plan: 'Free' });
    expect(fetchMock).toHaveBeenCalledWith(
      expect.any(URL),
      expect.objectContaining({ headers: { Authorization: `Bearer ${'t'.repeat(43)}` }, credentials: 'omit' }),
    );
  });
});
