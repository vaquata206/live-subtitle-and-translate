import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

export type RoleKey = 'user' | 'admin';

export function readPermissionMatrixDefaults(): Record<RoleKey, string[]> {
  const markdown = readFileSync(resolve(import.meta.dirname, '../../../../docs/v1/permissions.md'), 'utf8');
  const section = markdown.split('## Ma trận role × quyền')[1]?.split('\n## ')[0];
  if (!section) throw new Error('Could not find the role-permission matrix in docs/v1/permissions.md');

  const result: Record<RoleKey, string[]> = { user: [], admin: [] };
  for (const line of section.split(/\r?\n/)) {
    if (!line.startsWith('|')) continue;
    const cells = line.split('|').map((cell) => cell.trim());
    if (cells.length < 4 || cells[0] === 'Permission/capability' || /^[-: ]+$/.test(cells[0] ?? '')) continue;

    const keys = [...(cells[1] ?? '').matchAll(/`([^`]+)`/g)].map((match) => match[1]);
    if (keys.length === 0) continue;

    const userGranted = (cells[2] ?? '').startsWith('Có');
    const adminGranted = (cells[3] ?? '').startsWith('Có');
    if (userGranted) result.user.push(...keys);
    if (adminGranted) result.admin.push(...keys);
  }

  result.user.sort();
  result.admin.sort();
  return result;
}
