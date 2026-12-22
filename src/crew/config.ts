import { isAbsolute, join, relative, resolve } from 'node:path';

export type CrewConfig = {
  repoRoot: string;
  dataDir: string;
  worktreesDir: string;
  logFile: string;
  /** What fixes start from, and the branch their pull requests target. */
  baseRef: string;
  /** Sets a second run's branches and run folder apart from the first one's. */
  runSuffix?: string;
  thinkTimeoutMs: number;
  fixTimeoutMs: number;
  gateTimeoutMs: number;
  gatePollMs: number;
  testTimeoutMs: number;
};

export const DEFAULT_TIMEOUTS = {
  thinkTimeoutMs: 5 * 60_000,
  fixTimeoutMs: 25 * 60_000,
  gateTimeoutMs: 20 * 60_000,
  gatePollMs: 20_000,
  testTimeoutMs: 8 * 60_000,
};

function isInside(parent: string, child: string): boolean {
  const path = relative(parent, child);
  return path === '' || (!path.startsWith('..') && !isAbsolute(path));
}

/** Worktrees must lie outside the running checkout, so that fixing the service never changes the crew. */
export function crewConfig(
  repoRoot: string,
  env: Record<string, string | undefined> = process.env,
  { dataDir, runSuffix = '' }: { dataDir?: string; runSuffix?: string } = {},
): CrewConfig {
  const worktrees = env.OWLWATCH_WORKTREES;
  if (!worktrees) throw new Error('Set OWLWATCH_WORKTREES to a folder outside this checkout');
  const worktreesDir = resolve(worktrees);
  if (isInside(resolve(repoRoot), worktreesDir)) throw new Error('OWLWATCH_WORKTREES must lie outside the checkout');
  return {
    repoRoot: resolve(repoRoot),
    dataDir: resolve(repoRoot, dataDir ?? 'data'),
    worktreesDir: runSuffix ? join(worktreesDir, `run${runSuffix}`) : worktreesDir,
    runSuffix,
    logFile: resolve(repoRoot, env.PAWMART_LOG_FILE ?? 'data/pawmart.log'),
    baseRef: 'main',
    ...DEFAULT_TIMEOUTS,
  };
}
