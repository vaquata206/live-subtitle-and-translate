import { eq, schema } from '@lst/db';
import { AccountTimezoneUpdateSchema } from '@lst/protocol';
import { NextResponse } from 'next/server';
import { getServerDb } from '@/lib/auth/server';
import { withWebAuth } from '@/lib/auth/api-middleware';

export const PATCH = withWebAuth({ body: AccountTimezoneUpdateSchema }, async (_request, actor, { body }) => {
  await getServerDb().update(schema.users).set({ timezone: body.timezone }).where(eq(schema.users.id, actor.id));
  return NextResponse.json({ timezone: body.timezone });
});
