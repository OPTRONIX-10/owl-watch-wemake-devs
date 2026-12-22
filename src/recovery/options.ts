import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

export type MainOptions = { hours?: number; dataDir: string; runSuffix: string };

export class UsageError extends Error {}

const SUFFIX = /^[A-Za-z0-9_-]{0,32}$/;

/** `--hours <n>`, `--data <dir>`, `--run-suffix=<text>`. A suffix alone also gets its own data folder. */
export function parseOptions(args: string[], repoRoot: string): MainOptions {
  const options = { hours: { type: 'string' }, data: { type: 'string' }, 'run-suffix': { type: 'string' } } as const;
  let values: { hours?: string; data?: string; 'run-suffix'?: string };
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
  const dataDir = resolve(repoRoot, values.data ?? join('data', runSuffix && `run${runSuffix}`));
  return { dataDir, runSuffix, ...(hours !== undefined && { hours }) };
}
