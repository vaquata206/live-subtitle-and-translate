import { NextResponse } from 'next/server';
import { getExtensionSession } from './extension-session';
import { getCurrentUser, getServerDb, type CurrentUser } from './server';

type WebHandler<R extends Request, C> = (request: R, actor: CurrentUser, context: C) => Promise<Response>;

export function withWebAuth<R extends Request>(
  handler: (request: R, actor: CurrentUser) => Promise<Response>,
): (request: R) => Promise<Response>;
export function withWebAuth<R extends Request, C>(
  handler: WebHandler<R, C>,
): (request: R, context: C) => Promise<Response>;
export function withWebAuth<R extends Request, C>(handler: WebHandler<R, C>) {
  return async (request: R, context: C): Promise<Response> => {
    const actor = await getCurrentUser();
    if (!actor) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
    return handler(request, actor, context);
  };
}

type ExtensionSession = NonNullable<Awaited<ReturnType<typeof getExtensionSession>>>;
type ExtensionAuth = { actor: ExtensionSession; db: ReturnType<typeof getServerDb>; token: string };

export function withExtensionAuth<R extends Request>(
  handler: (request: R, auth: ExtensionAuth) => Promise<Response>,
): (request: R) => Promise<Response> {
  return async (request) => {
    const match = /^Bearer ([A-Za-z0-9_-]{32,256})$/.exec(request.headers.get('authorization') ?? '');
    if (!match) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
    const db = getServerDb();
    const actor = await getExtensionSession(db, match[1]);
    if (!actor) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
    return handler(request, { actor, db, token: match[1] });
  };
}
