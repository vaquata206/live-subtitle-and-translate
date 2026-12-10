import { ExtensionAccountSchema, ExtensionOAuthCompletionSchema } from '@lst/protocol/auth';

const SESSION_KEY = 'extensionAuth';

export interface ExtensionAuthSession {
  accessToken: string;
  expiresAt: string;
  realtimeUrl?: string;
}

export class ExtensionAuthError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'ExtensionAuthError';
  }
}

export function getWebAppOrigin(value: string | undefined): string {
  if (!value?.trim()) {
    throw new ExtensionAuthError('web_url_missing', 'Thiếu VITE_WEB_APP_URL trong cấu hình build extension.');
  }

  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    throw new ExtensionAuthError('web_url_invalid', 'VITE_WEB_APP_URL không phải địa chỉ URL hợp lệ.');
  }

  const localHost = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (
    !['https:', 'http:'].includes(url.protocol) ||
    (url.protocol === 'http:' && !localHost) ||
    url.username ||
    url.password ||
    !['', '/'].includes(url.pathname) ||
    url.search ||
    url.hash
  ) {
    throw new ExtensionAuthError(
      'web_url_invalid',
      'VITE_WEB_APP_URL phải dùng HTTPS (hoặc HTTP localhost khi phát triển) và chỉ chứa origin.',
    );
  }
  return url.origin;
}

export function createOAuthState() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

export function createExtensionLoginUrl(webOrigin: string, redirectUri: string, state: string) {
  const url = new URL('/api/auth/extension/google', webOrigin);
  url.searchParams.set('state', state);
  url.searchParams.set('redirect_uri', redirectUri);
  return url.toString();
}

function authErrorMessage(code: string) {
  switch (code) {
    case 'cancelled':
      return 'Bạn đã hủy đăng nhập Google.';
    case 'not_configured':
      return 'Đăng nhập extension chưa được cấu hình trên máy chủ.';
    case 'forbidden':
      return 'Tài khoản chưa được cấp quyền phát cuộc họp lên web.';
    case 'account_link_required':
      return 'Tài khoản web này cần được liên kết Google trước khi đăng nhập extension.';
    default:
      return 'Đăng nhập Google thất bại. Vui lòng thử lại.';
  }
}

export function parseOAuthCompletion(
  callbackUrl: string,
  expectedRedirectUri: string,
  expectedState: string,
  now = Date.now(),
): ExtensionAuthSession {
  let url: URL;
  try {
    url = new URL(callbackUrl);
  } catch {
    throw new ExtensionAuthError('invalid_callback', 'Máy chủ trả về kết quả đăng nhập không hợp lệ.');
  }

  const redirect = new URL(expectedRedirectUri);
  if (url.origin !== redirect.origin || url.pathname !== redirect.pathname) {
    throw new ExtensionAuthError('invalid_callback', 'Địa chỉ callback đăng nhập không khớp extension.');
  }

  const params = new URLSearchParams(url.hash.slice(1));
  const status = params.get('status');
  const result = ExtensionOAuthCompletionSchema.safeParse({
    ...(status === 'success'
      ? {
          status,
          access_token: params.get('access_token'),
          expires_at: params.get('expires_at'),
          ...(params.has('realtime_url') ? { realtime_url: params.get('realtime_url') } : {}),
          state: params.get('state'),
        }
      : {
          status,
          error: params.get('error'),
          state: params.get('state'),
        }),
  });
  if (!result.success || result.data.state !== expectedState) {
    throw new ExtensionAuthError('invalid_callback', 'Kết quả đăng nhập không hợp lệ hoặc state không khớp.');
  }
  if (result.data.status === 'error') {
    throw new ExtensionAuthError(result.data.error, authErrorMessage(result.data.error));
  }

  const expiresAt = Date.parse(result.data.expires_at);
  if (!Number.isFinite(expiresAt) || expiresAt <= now) {
    throw new ExtensionAuthError('expired', 'Token đăng nhập đã hết hạn. Hãy đăng nhập lại.');
  }

  return {
    accessToken: result.data.access_token,
    expiresAt: result.data.expires_at,
    ...(result.data.realtime_url ? { realtimeUrl: result.data.realtime_url } : {}),
  };
}

export function extensionAuthStatus(session: ExtensionAuthSession | null, now = Date.now()) {
  if (!session) return 'signed_out';
  return Date.parse(session.expiresAt) > now ? 'signed_in' : 'expired';
}

export async function loadExtensionAuth(): Promise<ExtensionAuthSession | null> {
  const data = await chrome.storage.local.get(SESSION_KEY);
  const value = data[SESSION_KEY] as Partial<ExtensionAuthSession> | undefined;
  if (
    !value ||
    typeof value.accessToken !== 'string' ||
    value.accessToken.length < 32 ||
    typeof value.expiresAt !== 'string' ||
    (value.realtimeUrl !== undefined && typeof value.realtimeUrl !== 'string')
  ) {
    if (value) await chrome.storage.local.remove(SESSION_KEY);
    return null;
  }
  try {
    const url = value.realtimeUrl ? new URL(value.realtimeUrl) : null;
    if (
      (url &&
        (!['ws:', 'wss:'].includes(url.protocol) ||
          url.username ||
          url.password ||
          url.search ||
          url.hash ||
          url.pathname !== '/v1/publish')) ||
      !Number.isFinite(Date.parse(value.expiresAt))
    ) {
      await chrome.storage.local.remove(SESSION_KEY);
      return null;
    }
  } catch {
    await chrome.storage.local.remove(SESSION_KEY);
    return null;
  }
  return value as ExtensionAuthSession;
}

export async function saveExtensionAuth(session: ExtensionAuthSession) {
  await chrome.storage.local.set({ [SESSION_KEY]: session });
}

export async function clearExtensionAuth() {
  await chrome.storage.local.remove(SESSION_KEY);
}

export async function fetchExtensionAccount(session: ExtensionAuthSession) {
  const origin = getWebAppOrigin(import.meta.env.VITE_WEB_APP_URL);
  const response = await fetch(new URL('/api/auth/extension/account', origin), {
    headers: { Authorization: `Bearer ${session.accessToken}` },
    credentials: 'omit',
    cache: 'no-store',
  });
  if (response.status === 401)
    throw new ExtensionAuthError('expired', 'Phiên đăng nhập đã hết hạn. Hãy đăng nhập lại.');
  if (!response.ok) throw new ExtensionAuthError('account_failed', 'Không tải được thông tin tài khoản.');
  const account = ExtensionAccountSchema.safeParse(await response.json());
  if (!account.success) throw new ExtensionAuthError('account_failed', 'Thông tin tài khoản không hợp lệ.');
  return account.data;
}
