import { timingSafeEqual } from 'node:crypto';
import { GoogleOAuthCallbackSchema, GoogleTokenResponseSchema, GoogleUserInfoSchema } from '@lst/protocol/auth';
import { NextResponse, type NextRequest } from 'next/server';
import { AccountLinkRequiredError, findOrCreateGoogleUser, getServerDb } from '@/lib/auth/server';
import {
  clearExtensionOAuthCookies,
  getAppOrigin,
  getRealtimePublishUrl,
  isExtensionRedirectUri,
  redirectToExtensionError,
} from '@/lib/auth/extension-google';
import { createExtensionSession } from '@/lib/auth/extension-session';

function stateMatches(received: string, stored: string) {
  const receivedBytes = Buffer.from(received);
  const storedBytes = Buffer.from(stored);
  return receivedBytes.length === storedBytes.length && timingSafeEqual(receivedBytes, storedBytes);
}

function completeExtensionLogin(
  redirectUri: string,
  state: string,
  data: { token: string; expiresAt: Date; realtimeUrl: string | null },
) {
  const target = new URL(redirectUri);
  target.hash = new URLSearchParams({
    status: 'success',
    access_token: data.token,
    expires_at: data.expiresAt.toISOString(),
    ...(data.realtimeUrl ? { realtime_url: data.realtimeUrl } : {}),
    state,
  }).toString();
  const response = NextResponse.redirect(target);
  response.headers.set('Cache-Control', 'no-store');
  return clearExtensionOAuthCookies(response);
}

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const redirectUri = request.cookies.get('lst_ext_oauth_redirect')?.value;
  const clientState = request.cookies.get('lst_ext_oauth_client_state')?.value;
  const finishWithError = (error: string) => redirectToExtensionError(redirectUri, clientState, error, request);

  if (params.getAll('state').length !== 1 || params.getAll('code').length > 1 || params.getAll('error').length > 1) {
    return finishWithError('failed');
  }

  const parsed = GoogleOAuthCallbackSchema.safeParse({
    code: params.get('code') ?? undefined,
    state: params.get('state'),
    error: params.get('error') ?? undefined,
  });
  const oauthState = request.cookies.get('lst_ext_oauth_state')?.value;
  const verifier = request.cookies.get('lst_ext_oauth_verifier')?.value;
  if (
    !parsed.success ||
    !oauthState ||
    !verifier ||
    !clientState ||
    !isExtensionRedirectUri(redirectUri) ||
    !stateMatches(parsed.data.state, oauthState)
  ) {
    return finishWithError('failed');
  }
  if (parsed.data.error) {
    return finishWithError(parsed.data.error === 'access_denied' ? 'cancelled' : 'failed');
  }

  const clientId = process.env.AUTH_GOOGLE_ID;
  const clientSecret = process.env.AUTH_GOOGLE_SECRET;
  const origin = getAppOrigin(request);
  const realtimeUrl = getRealtimePublishUrl();
  if (!clientId || !clientSecret || !process.env.DATABASE_URL || !origin || !parsed.data.code) {
    return finishWithError('not_configured');
  }

  try {
    const callbackUrl = new URL('/api/auth/extension/google/callback', origin).toString();
    const tokenResponse = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code: parsed.data.code,
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: callbackUrl,
        grant_type: 'authorization_code',
        code_verifier: verifier,
      }),
      cache: 'no-store',
      signal: AbortSignal.timeout(10_000),
    });
    if (!tokenResponse.ok) return finishWithError('failed');

    const tokenData = GoogleTokenResponseSchema.safeParse(await tokenResponse.json());
    if (!tokenData.success) return finishWithError('failed');

    const profileResponse = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
      headers: { Authorization: `Bearer ${tokenData.data.access_token}` },
      cache: 'no-store',
      signal: AbortSignal.timeout(10_000),
    });
    if (!profileResponse.ok) return finishWithError('failed');

    const profile = GoogleUserInfoSchema.safeParse(await profileResponse.json());
    if (!profile.success || !profile.data.email_verified) return finishWithError('failed');

    const userId = await findOrCreateGoogleUser({
      sub: profile.data.sub,
      email: profile.data.email,
      name: profile.data.name ?? null,
      picture: profile.data.picture ?? null,
    });
    const issued = await createExtensionSession(getServerDb(), userId);
    return completeExtensionLogin(redirectUri, clientState, {
      token: issued.token,
      expiresAt: issued.expiresAt,
      realtimeUrl,
    });
  } catch (error) {
    if (error instanceof AccountLinkRequiredError) return finishWithError('account_link_required');
    return finishWithError('failed');
  }
}
