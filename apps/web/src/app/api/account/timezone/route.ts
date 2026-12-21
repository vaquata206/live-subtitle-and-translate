import { eq, schema } from '@lst/db';
import { AccountTimezoneUpdateSchema } from '@lst/protocol';
import { NextResponse, type NextRequest } from 'next/server';
import { getServerDb } from '@/lib/auth/server';
import { withWebAuth } from '@/lib/auth/api-middleware';

export const PATCH = withWebAuth(async (request: NextRequest, actor) => {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'invalid_input' }, { status: 400 });
  }
  const parsed = AccountTimezoneUpdateSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: 'invalid_input' }, { status: 400 });

  await getServerDb().update(schema.users).set({ timezone: parsed.data.timezone }).where(eq(schema.users.id, actor.id));
  return NextResponse.json({ timezone: parsed.data.timezone });
});
