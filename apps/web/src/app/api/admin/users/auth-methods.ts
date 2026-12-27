import { schema, sql } from '@lst/db';

// Return only linked provider names and password presence, never credentials or provider account IDs.
export const authMethodsSql = sql<string[]>`ARRAY(
  SELECT ${schema.accounts.provider}
  FROM ${schema.accounts}
  WHERE ${schema.accounts.userId} = ${schema.users.id}
  UNION
  SELECT 'password' WHERE ${schema.users.passwordHash} IS NOT NULL
  ORDER BY 1
)`;
