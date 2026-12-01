import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';

type MigrationJournal = {
  version: string;
  dialect: string;
  entries: Array<{ tag: string; [key: string]: unknown }>;
};

export async function createMigrationFolderThrough(sourceFolder: string, lastTag: string) {
  const journalPath = join(sourceFolder, 'meta', '_journal.json');
  const journal = JSON.parse(await readFile(journalPath, 'utf8')) as MigrationJournal;
  const lastIndex = journal.entries.findIndex((entry) => entry.tag === lastTag);
  if (lastIndex < 0) throw new Error(`Migration ${lastTag} was not found in ${journalPath}`);

  const entries = journal.entries.slice(0, lastIndex + 1);
  const folder = await mkdtemp(join(tmpdir(), 'lst-db-migrations-'));
  try {
    await mkdir(join(folder, 'meta'), { recursive: true });
    for (const entry of entries) {
      await copyFile(join(sourceFolder, `${entry.tag}.sql`), join(folder, `${entry.tag}.sql`));
    }
    await writeFile(join(folder, 'meta', '_journal.json'), JSON.stringify({ ...journal, entries }, null, 2));
  } catch (error) {
    await rm(folder, { recursive: true, force: true });
    throw error;
  }

  return {
    folder,
    cleanup: () => rm(folder, { recursive: true, force: true }),
  };
}

export function migrationFilePath(folder: string, tag: string): string {
  return join(folder, `${basename(tag)}.sql`);
}
