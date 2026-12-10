import { createHash, randomBytes } from 'node:crypto';
import { GoogleExtensionLoginQuerySchema } from '@lst/protocol/auth';
import { NextResponse, type NextRequest } from 'next/server';
import {
  EXTENSION_OAUTH_COOKIE_OPTIONS,
  extensionOAuthError,
  getAppOrigin,
  isExtensionRedirectUri,
} from '@/lib/auth/extension-google';

const CALLBACK_PATH = '/api/auth/extension/google/callback';

function createPkceChallenge(verifier: string) {
  return createHash('sha256').update(verifier).digest('base64url');
}

export async function GET(request: NextRequest) {
  const query = request.nextUrl.searchParams;
  if (query.getAll('state').length !== 1 || query.getAll('redirect_uri').length !== 1) {
    return NextResponse.json({ error: 'invalid_request' }, { status: 400 });
  }

  const parsed = GoogleExtensionLoginQuerySchema.safeParse({
    state: query.get('state'),
    redirect_uri: query.get('redirect_uri'),
  });
  if (!parsed.success || !isExtensionRedirectUri(parsed.data.redirect_uri)) {
    return NextResponse.json({ error: 'invalid_request' }, { status: 400 });
  }

  const redirectUri = parsed.data.redirect_uri;
  const clientId = process.env.AUTH_GOOGLE_ID;
  const origin = getAppOrigin(request);
  if (!clientId || !process.env.AUTH_GOOGLE_SECRET || !process.env.DATABASE_URL || !origin) {
    return extensionOAuthError(redirectUri, parsed.data.state, 'not_configured');
  }

  const oauthState = randomBytes(32).toString('base64url');
  const verifier = randomBytes(32).toString('base64url');
  const callbackUrl = new URL(CALLBACK_PATH, origin).toString();
  const authorizationUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  authorizationUrl.search = new URLSearchParams({
    client_id: clientId,
    redirect_uri: callbackUrl,
    response_type: 'code',
    scope: 'openid email profile',
    state: oauthState,
    code_challenge: createPkceChallenge(verifier),
    code_challenge_method: 'S256',
    prompt: 'select_account',
  }).toString();

  const response = NextResponse.redirect(authorizationUrl);
  response.headers.set('Cache-Control', 'no-store');
  response.cookies.set('lst_ext_oauth_state', oauthState, EXTENSION_OAUTH_COOKIE_OPTIONS);
  response.cookies.set('lst_ext_oauth_verifier', verifier, EXTENSION_OAUTH_COOKIE_OPTIONS);
  response.cookies.set('lst_ext_oauth_client_state', parsed.data.state, EXTENSION_OAUTH_COOKIE_OPTIONS);
  response.cookies.set('lst_ext_oauth_redirect', redirectUri, EXTENSION_OAUTH_COOKIE_OPTIONS);
  return response;
}
