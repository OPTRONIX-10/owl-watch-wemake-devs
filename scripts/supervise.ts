/** Runs src/main.ts with these arguments and restarts it after a crash. */
import { join, resolve } from 'node:path';
import { createRunLog } from '../src/log/runlog.ts';
import { parseOptions } from '../src/recovery/options.ts';
import { stopSignal } from '../src/recovery/signals.ts';
import { supervise } from '../src/recovery/supervisor.ts';
import { readJson } from '../src/state/atomic.ts';
import { resolveNight, type NightRecord } from '../src/state/night.ts';

const repoRoot = resolve(import.meta.dirname, '..');
const args = process.argv.slice(2);

/** Into the run log of the crew's night, read and not written: the night record is the crew's. */
function note(message: string): void {
  const { dataDir, runSuffix } = parseOptions(args, repoRoot);
  const { date } = resolveNight(readJson<NightRecord>(join(dataDir, 'night.json')), new Date());
  const night = { date: `${date}${runSuffix}`, resumed: false, touch: () => {} };
  createRunLog(join(repoRoot, 'runs'), night).write({ agent: 'supervisor', kind: 'recovery', message });
  console.log(message);
}

const entry = join(repoRoot, 'src', 'main.ts');
process.exit(await supervise({ entry, args, execArgv: process.execArgv, note, stop: stopSignal() }));
