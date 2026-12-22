/** Runs src/main.ts with these arguments and restarts it after a crash. */
import { join, resolve } from 'node:path';
import { supervisorNote } from '../src/recovery/note.ts';
import { parseOptions } from '../src/recovery/options.ts';
import { stopSignal } from '../src/recovery/signals.ts';
import { supervise } from '../src/recovery/supervisor.ts';

const repoRoot = resolve(import.meta.dirname, '..');
const args = process.argv.slice(2);

/** Read when first needed: a mistake in the arguments is for main.ts to report, with exit 2. */
function note(message: string): void {
  const { dataDir, runSuffix } = parseOptions(args, repoRoot);
  supervisorNote({ runsDir: join(repoRoot, 'runs'), dataDir, runSuffix })(message);
}

const entry = join(repoRoot, 'src', 'main.ts');
process.exit(await supervise({ entry, args, execArgv: process.execArgv, note, stop: stopSignal() }));
