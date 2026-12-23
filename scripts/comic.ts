/** npm run comic -- <YYYY-MM-DD>: draws morning.html for a finished night. */
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { realCaptioner, writeComic } from '../src/report/comic/write.ts';
import type { Captioner } from '../src/report/comic/captions.ts';

/** A real calendar date, rebuilt from its numbers so that no text of the argument reaches a path. */
export function checkedDate(argument: string | undefined): string | undefined {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(argument ?? '');
  if (!match) return undefined;
  const [year, month, day] = match.slice(1).map(Number) as [number, number, number];
  const date = new Date(Date.UTC(year, month - 1, day)).toISOString().slice(0, 10);
  return date === argument ? date : undefined;
}

export async function comic(argv: string[], repoRoot: string, captioner?: Captioner): Promise<number> {
  const date = argv.length === 1 ? checkedDate(argv[0]) : undefined;
  if (!date) {
    console.error('Usage: npm run comic -- <YYYY-MM-DD>');
    return 2;
  }
  const runDir = join(repoRoot, 'runs', date);
  if (!existsSync(join(runDir, 'events.jsonl')) && !existsSync(join(runDir, 'night-shift.log'))) {
    console.error(`There is no run log in runs/${date}`);
    return 1;
  }
  await writeComic({ runDir, dataDir: join(repoRoot, 'data'), after: true, captioner });
  console.log(`comic written: runs/${date}/morning.html`);
  return 0;
}

if (resolve(process.argv[1] ?? '') === import.meta.filename) {
  const root = resolve(import.meta.dirname, '..');
  process.exitCode = await comic(process.argv.slice(2), root, realCaptioner(process.env));
}
