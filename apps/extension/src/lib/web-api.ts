/**
 * Creates a web API client whose initial request URLs must match the configured origin.
 * The origin is resolved per request, so local extension features do not require web configuration.
 * GET accepts a path and token; POST accepts a path, JSON body and optional token.
 * Both accept an optional AbortSignal for request and response-body cancellation.
 * Both return the original Response, including HTTP errors, without retries; fetch redirects remain unchanged.
 * Invalid origins or paths throw, and network failures reject the returned promise.
 */
export function createWebApi(getOrigin: () => string) {
  function request(
    path: string,
    method: 'GET' | 'POST',
    accessToken?: string,
    json?: object,
    signal?: AbortSignal,
  ): Promise<Response> {
    const origin = getOrigin();
    const url = new URL(path, origin);
    if (url.origin !== origin) throw new Error('Extension API requests must use the configured web origin.');

    const headers: Record<string, string> = {};
    if (accessToken !== undefined) headers.Authorization = `Bearer ${accessToken}`;
    if (json !== undefined) headers['Content-Type'] = 'application/json';

    return fetch(url, {
      ...(method === 'POST' ? { method } : {}),
      headers,
      ...(json === undefined ? {} : { body: JSON.stringify(json) }),
      ...(signal === undefined ? {} : { signal }),
      credentials: 'omit',
      cache: 'no-store',
    });
  }

  return {
    get: (path: string, accessToken: string, signal?: AbortSignal) =>
      request(path, 'GET', accessToken, undefined, signal),
    post: (path: string, json: object, accessToken?: string, signal?: AbortSignal) =>
      request(path, 'POST', accessToken, json, signal),
  };
}
