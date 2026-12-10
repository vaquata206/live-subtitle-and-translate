import { NextResponse, type NextRequest } from 'next/server';

export const EXTENSION_OAUTH_COOKIE_OPTIONS = {
  httpOnly: true,
  sameSite: 'lax' as const,
  secure: process.env.NODE_ENV === 'production',
  path: '/api/auth/extension/google',
  maxAge: 600,
  priority: 'high' as const,
};

const OAUTH_COOKIE_NAMES = [
  'lst_ext_oauth_state',
  'lst_ext_oauth_verifier',
  'lst_ext_oauth_client_state',
  'lst_ext_oauth_redirect',
];

export function getAppOrigin(request: NextRequest): string | null {
  const configuredUrl = process.env.NEXT_PUBLIC_APP_URL;
  if (process.env.NODE_ENV === 'production' && !configuredUrl) return null;

  try {
    const url = new URL(configuredUrl ?? request.nextUrl.origin);
    if (process.env.NODE_ENV === 'production' && url.protocol !== 'https:') return null;
    return url.origin;
  } catch {
    return null;
  }
}

export function isExtensionRedirectUri(value: string | undefined): value is string {
  const extensionId = process.env.AUTH_GOOGLE_EXTENSION_ID;
  if (!extensionId || !/^[a-p]{32}$/.test(extensionId) || !value) return false;
  return value === `https://${extensionId}.chromiumapp.org/extension-auth`;
}

export function getRealtimePublishUrl(): string | null {
  const configuredUrl = process.env.NEXT_PUBLIC_REALTIME_URL;
  if (!configuredUrl) return null;

  try {
    const url = new URL(configuredUrl);
    if (
      !['ws:', 'wss:'].includes(url.protocol) ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      !['', '/', '/v1/publish'].includes(url.pathname)
    ) {
      return null;
    }
    if (process.env.NODE_ENV === 'production' && url.protocol !== 'wss:') return null;
    url.pathname = '/v1/publish';
    return url.toString();
  } catch {
    return null;
  }
}

export function extensionOAuthError(redirectUri: string, state: string, error: string) {
  const target = new URL(redirectUri);
  target.hash = new URLSearchParams({ status: 'error', error, state }).toString();
  const response = NextResponse.redirect(target);
  response.headers.set('Cache-Control', 'no-store');
  return response;
}

export function clearExtensionOAuthCookies(response: NextResponse) {
  for (const name of OAUTH_COOKIE_NAMES) {
    response.cookies.set(name, '', { ...EXTENSION_OAUTH_COOKIE_OPTIONS, maxAge: 0 });
  }
  return response;
}

export function redirectToExtensionError(
  redirectUri: string | undefined,
  state: string | undefined,
  error: string,
  request: NextRequest,
) {
  if (redirectUri && isExtensionRedirectUri(redirectUri) && state) {
    return clearExtensionOAuthCookies(extensionOAuthError(redirectUri, state, error));
  }
  const origin = getAppOrigin(request) ?? request.nextUrl.origin;
  return clearExtensionOAuthCookies(NextResponse.redirect(new URL(`/login?google=${error}`, origin)));
}
