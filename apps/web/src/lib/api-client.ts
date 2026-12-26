type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };
type JsonRequestOptions = Omit<RequestInit, 'body'> & { json?: JsonValue };

/** HTTP failure with the server's error code and status; response bodies are not retained. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(code);
    this.name = 'ApiError';
  }
}

/**
 * Sends a JSON API request and parses a JSON response.
 * Network, abort, and invalid-success-JSON errors propagate; HTTP errors become ApiError.
 */
export async function requestJson<T = unknown>(url: string, options: JsonRequestOptions = {}): Promise<T> {
  const { json, headers: providedHeaders, ...init } = options;
  const headers = new Headers(providedHeaders);
  if (json !== undefined && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');

  const response = await fetch(url, {
    ...init,
    headers,
    ...(json !== undefined ? { body: JSON.stringify(json) } : {}),
  });

  if (!response.ok) {
    let body: unknown;
    try {
      body = await response.json();
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
    }
    const code =
      body && typeof body === 'object' && 'error' in body && typeof body.error === 'string' && body.error
        ? body.error
        : 'request_failed';
    throw new ApiError(response.status, code);
  }

  return (await response.json()) as T;
}
