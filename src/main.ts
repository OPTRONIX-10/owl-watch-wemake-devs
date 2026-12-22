/**
 * Runs the crew: node --env-file-if-exists=.env src/main.ts [--hours n] [--data dir] [--run-suffix=text]
 * Exit 0 is a clean stop, 2 a mistake that a restart cannot fix.
 */
import { resolve } from 'node:path';
import { assembleCrew } from './crew/assemble.ts';
import { parseOptions, UsageError } from './recovery/options.ts';
import { runCrew } from './recovery/run-crew.ts';
import { stopSignal } from './recovery/signals.ts';
import { LockHeldError } from './state/lock.ts';

const repoRoot = resolve(import.meta.dirname, '..');

try {
  const { hours, dataDir, runSuffix } = parseOptions(process.argv.slice(2), repoRoot);
  const assemble = () => assembleCrew(repoRoot, process.env, { dataDir, runSuffix });
  await runCrew({ dataDir, assemble, stop: stopSignal(), hours });
  process.exit(0);
} catch (error) {
  console.error(error);
  process.exit(error instanceof UsageError || error instanceof LockHeldError ? 2 : 1);
}
