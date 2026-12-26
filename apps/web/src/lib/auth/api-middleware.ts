import { EntitlementError, requireFeature, type Entitlements, type FeatureKey } from '@lst/entitlements';
import type { PermissionKey } from '@lst/db/permissions';
import { NextResponse } from 'next/server';
import { resolveEffectiveUserEntitlements } from './entitlements';
import { getExtensionSession } from './extension-session';
import { requireAdminApiPermission } from './admin-api';
import { getCurrentUser, getServerDb, type CurrentUser } from './server';

type WebHandler<R extends Request, C> = (request: R, actor: CurrentUser, context: C) => Promise<Response>;

type WebSchema<T = unknown> = {
  safeParse: (input: unknown) => { success: true; data: T } | { success: false };
};
type WebCheck = 'permission' | 'params' | 'query' | 'body';
type WebAuthOptions = {
  permission?: PermissionKey;
  permissionDeniedError?: 'permission_denied';
  params?: WebSchema;
  query?: WebSchema;
  body?: WebSchema;
  order?: readonly WebCheck[];
};
type AdminPermissionContext = Exclude<
  Awaited<ReturnType<typeof requireAdminApiPermission>>,
  { response: NextResponse }
>;
type WebAuthInput<O extends WebAuthOptions> = (O extends { permission: PermissionKey }
  ? { admin: AdminPermissionContext }
  : object) &
  (O extends { params: WebSchema<infer T> } ? { params: T } : object) &
  (O extends { query: WebSchema<infer T> } ? { query: T } : object) &
  (O extends { body: WebSchema<infer T> } ? { body: T } : object);
type WebRouteContext = { params?: Promise<unknown> };

export function withWebAuth<R extends Request>(
  handler: (request: R, actor: CurrentUser) => Promise<Response>,
): (request: R) => Promise<Response>;
export function withWebAuth<R extends Request, C>(
  handler: WebHandler<R, C>,
): (request: R, context: C) => Promise<Response>;
export function withWebAuth<R extends Request, O extends WebAuthOptions>(
  options: O,
  handler: (request: R, actor: CurrentUser, input: WebAuthInput<O>) => Promise<Response>,
): (request: R, context?: WebRouteContext) => Promise<Response>;
/**
 * Purpose: wrap a web API handler with authentication and optional permission/input validation.
 * Inputs: handler and route context, plus either legacy callback form or configured auth options.
 * Output: a route function that returns the handler response or a middleware-generated error response.
 * Errors: unauthorized, forbidden or a configured permission error, invalid_input, or handler errors.
 * Side effects: may read the authenticated user and configured request inputs.
 * Constraints: configured checks run in the declared order; permission denial keeps the shared response
 *   unless permissionDeniedError requests a route contract-specific error code.
 */
export function withWebAuth<R extends Request, C, O extends WebAuthOptions>(
  optionsOrHandler: O | WebHandler<R, C>,
  configuredHandler?: (request: R, actor: CurrentUser, input: WebAuthInput<O>) => Promise<Response>,
) {
  return async (request: R, routeContext?: WebRouteContext): Promise<Response> => {
    const actor = await getCurrentUser();
    if (!actor) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });

    if (typeof optionsOrHandler === 'function') {
      return optionsOrHandler(request, actor, routeContext as C);
    }
    if (!configuredHandler) throw new Error('Configured web route handler is required.');

    const input: Record<string, unknown> = {};
    const checks = Array.from(new Set([...(optionsOrHandler.order ?? []), 'permission', 'params', 'query', 'body']));
    for (const check of checks) {
      if (check === 'permission' && optionsOrHandler.permission) {
        const admin = await requireAdminApiPermission(actor, optionsOrHandler.permission);
        if ('response' in admin) {
          if (optionsOrHandler.permissionDeniedError) {
            return NextResponse.json(
              { error: optionsOrHandler.permissionDeniedError },
              { status: admin.response.status },
            );
          }
          return admin.response;
        }
        input.admin = admin;
      } else if (check === 'params' && optionsOrHandler.params) {
        const parsed = optionsOrHandler.params.safeParse(await routeContext?.params);
        if (!parsed.success) return NextResponse.json({ error: 'invalid_input' }, { status: 400 });
        input.params = parsed.data;
      } else if (check === 'query' && optionsOrHandler.query) {
        const parsed = optionsOrHandler.query.safeParse(Object.fromEntries(new URL(request.url).searchParams));
        if (!parsed.success) return NextResponse.json({ error: 'invalid_input' }, { status: 400 });
        input.query = parsed.data;
      } else if (check === 'body' && optionsOrHandler.body) {
        const parsed = optionsOrHandler.body.safeParse(await request.json().catch(() => null));
        if (!parsed.success) return NextResponse.json({ error: 'invalid_input' }, { status: 400 });
        input.body = parsed.data;
      }
    }

    // Checks only populate configured values after success; handlers cannot run with unchecked input.
    return configuredHandler(request, actor, input as WebAuthInput<O>);
  };
}

type ExtensionSession = NonNullable<Awaited<ReturnType<typeof getExtensionSession>>>;
type ExtensionAuth = { actor: ExtensionSession; db: ReturnType<typeof getServerDb>; token: string };
type BodySchema<T = unknown> = {
  safeParse: (input: unknown) => { success: true; data: T } | { success: false };
};
type ExtensionOptions = { body?: BodySchema; features?: readonly FeatureKey[] };
type ExtensionContext<O extends ExtensionOptions> = ExtensionAuth &
  (O extends { body: BodySchema<infer T> } ? { body: T } : object) &
  (O extends { features: readonly FeatureKey[] } ? { entitlements: Entitlements } : object);

export function withExtensionAuth<R extends Request>(
  handler: (request: R, auth: ExtensionAuth) => Promise<Response>,
): (request: R) => Promise<Response>;
export function withExtensionAuth<R extends Request, O extends ExtensionOptions>(
  options: O,
  handler: (request: R, auth: ExtensionContext<O>) => Promise<Response>,
): (request: R) => Promise<Response>;
/**
 * Authenticates an extension request and optionally checks features and validates its JSON body.
 * The handler receives the authenticated context, parsed body and entitlements selected by options.
 * Authentication, feature and validation failures return 401, 403 and 400 respectively.
 * Entitlement lookup failures return 500 without logging database payloads.
 */
export function withExtensionAuth<R extends Request, O extends ExtensionOptions>(
  optionsOrHandler: O | ((request: R, auth: ExtensionAuth) => Promise<Response>),
  configuredHandler?: (request: R, auth: ExtensionContext<O>) => Promise<Response>,
): (request: R) => Promise<Response> {
  return async (request) => {
    const match = /^Bearer ([A-Za-z0-9_-]{32,256})$/.exec(request.headers.get('authorization') ?? '');
    if (!match) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
    const db = getServerDb();
    const actor = await getExtensionSession(db, match[1]);
    if (!actor) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
    const auth = { actor, db, token: match[1] };
    if (typeof optionsOrHandler === 'function') return optionsOrHandler(request, auth);
    if (!configuredHandler) throw new Error('Extension route handler is required.');

    const context: ExtensionAuth & { body?: unknown; entitlements?: Entitlements } = { ...auth };
    if (optionsOrHandler.features) {
      try {
        const entitlements = await resolveEffectiveUserEntitlements(db, actor.userId);
        if (!entitlements) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
        for (const feature of optionsOrHandler.features) requireFeature(entitlements, feature);
        context.entitlements = entitlements;
      } catch (error) {
        if (error instanceof EntitlementError) {
          return NextResponse.json({ error: 'forbidden', feature: error.feature }, { status: 403 });
        }
        console.error('Extension entitlement check failed');
        return NextResponse.json({ error: 'request_failed' }, { status: 500 });
      }
    }

    if (optionsOrHandler.body) {
      let input: unknown;
      try {
        input = await request.json();
      } catch {
        return NextResponse.json({ error: 'invalid_input' }, { status: 400 });
      }
      const body = optionsOrHandler.body.safeParse(input);
      if (!body.success) return NextResponse.json({ error: 'invalid_input' }, { status: 400 });
      context.body = body.data;
    }
    // The configured fields are assigned only after their corresponding checks succeed.
    return configuredHandler(request, context as ExtensionContext<O>);
  };
}
