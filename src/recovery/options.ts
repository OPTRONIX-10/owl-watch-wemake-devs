import { basename, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

export type MainOptions = { hours?: number; dataDir: string; runSuffix: string };

export class UsageError extends Error {}

const SUFFIX = /^[A-Za-z0-9_-]{0,32}$/;

/** `--hours <n>`, `--run-suffix=<text>`. The data folder is data/, or data/run<suffix> with a suffix. */
export function parseOptions(args: string[], repoRoot: string): MainOptions {
  const options = { hours: { type: 'string' }, 'run-suffix': { type: 'string' } } as const;
  let values: { hours?: string; 'run-suffix'?: string };
  try {
    ({ values } = parseArgs({ args, options }));
  } catch (error) {
    throw new UsageError((error as Error).message);
  }
  const runSuffix = values['run-suffix'] ?? '';
  if (!SUFFIX.test(runSuffix)) throw new UsageError('--run-suffix takes up to 32 letters, digits, "-" and "_"');
  const hours = values.hours === undefined ? undefined : Number(values.hours);
  // The upper limit keeps the timer inside what setTimeout can hold.
  if (hours !== undefined && !(hours > 0 && hours <= 500)) throw new UsageError('--hours takes a number from 0 to 500');
  // basename: whatever the suffix holds, the folder cannot leave data/.
  const dataDir = join(resolve(repoRoot, 'data'), basename(runSuffix && `run${runSuffix}`));
  return { dataDir, runSuffix, ...(hours !== undefined && { hours }) };
}
