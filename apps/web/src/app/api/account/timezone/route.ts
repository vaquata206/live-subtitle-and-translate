import { eq, schema } from '@lst/db';
import { AccountTimezoneUpdateSchema } from '@lst/protocol';
import { NextResponse, type NextRequest } from 'next/server';
import { getCurrentUser, getServerDb } from '@/lib/auth/server';

export async function PATCH(request: NextRequest) {
  const actor = await getCurrentUser();
  if (!actor) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });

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
}
