/** The Gatekeeper's local checks. No model: the tests are run here and the diff is read here. */
import { exec, type ExecResult } from '../adapters/exec.ts';
import { testEnv } from '../adapters/env.ts';
import type { CrewConfig } from './config.ts';
import { git, HIDDEN_PATHS, withScratchWorktree } from './worktree.ts';

export type Change = { status: string; path: string };

const ALLOWED_ROOT = 'services/pawmart/';
const NOT_ALLOWED = [...HIDDEN_PATHS, '.github', 'package.json', 'package-lock.json', 'sonar-project.properties', 'tsconfig.json'];
const TEST_FILE = /\.test\.[cm]?[jt]s$/;
export const SERVICE_SUITE = ['services/**/*.test.ts'];
export const CREW_SUITE = ['src/**/*.test.ts'];
const CREW_SUITE_TRIES = 2;

function pathProblem({ status, path }: Change): string | undefined {
  const lower = path.toLowerCase();
  const barred = NOT_ALLOWED.some((entry) => lower === entry.toLowerCase() || lower.startsWith(`${entry.toLowerCase()}/`));
  if (barred || !path.startsWith(ALLOWED_ROOT)) return `changes a path that is not allowed: ${path}`;
  if (TEST_FILE.test(path) && status !== 'A') return `edits or deletes an existing test: ${path}`;
  return undefined;
}

export function diffProblems(changes: Change[]): string[] {
  return changes.map(pathProblem).filter((problem) => problem !== undefined);
}

export async function changesBetween(repo: string, base: string, head: string): Promise<Change[]> {
  const parts = (await git(repo, 'diff', '--name-status', '--no-renames', '-z', base, head)).split('\0');
  const changes: Change[] = [];
  for (let index = 0; index + 1 < parts.length; index += 2) {
    changes.push({ status: parts[index]!, path: parts[index + 1]! });
  }
  return changes;
}

function runTests(config: CrewConfig, dir: string, files: string[]): Promise<ExecResult> {
  const options = { cwd: dir, env: testEnv(), timeoutMs: config.testTimeoutMs };
  return exec(process.execPath, ['--test', ...files], options);
}

async function passesOnBase(config: CrewConfig, base: string, head: string, tests: string[]): Promise<string[]> {
  return withScratchWorktree(config.repoRoot, config.worktreesDir, base, async (dir) => {
    const problems: string[] = [];
    for (const file of tests) {
      await git(dir, 'checkout', head, '--', file);
      const result = await runTests(config, dir, [file]);
      if (result.code === 0) problems.push(`the new test passes without the fix: ${file}`);
      if (result.timedOut) problems.push(`the new test timed out without the fix: ${file}`);
    }
    return problems;
  });
}

async function failsOnHead(config: CrewConfig, head: string, tests: string[]): Promise<string[]> {
  return withScratchWorktree(config.repoRoot, config.worktreesDir, head, async (dir) => {
    if ((await runTests(config, dir, tests)).code !== 0) return ['the new test fails with the fix'];
    // The service's own tests judge the fix, so they get one try. The crew's tests start and kill many
    // processes and can stumble on a busy machine, so they get a second one.
    if ((await runTests(config, dir, SERVICE_SUITE)).code !== 0) return ["the service's tests fail with the fix"];
    for (let attempt = 1; attempt <= CREW_SUITE_TRIES; attempt += 1) {
      if ((await runTests(config, dir, CREW_SUITE)).code === 0) return [];
    }
    return [`the crew's tests fail ${CREW_SUITE_TRIES} times with the fix`];
  });
}

/** Why the commit is not acceptable; empty when it is. A diff out of bounds is refused without running it. */
export async function verify(config: CrewConfig, base: string, head: string): Promise<string[]> {
  const changes = await changesBetween(config.repoRoot, base, head);
  const problems = diffProblems(changes);
  const tests = changes.filter(({ status, path }) => status === 'A' && TEST_FILE.test(path)).map(({ path }) => path);
  if (tests.length === 0) problems.push('no new regression test was added');
  if (problems.length > 0) return problems;
  const onBase = await passesOnBase(config, base, head, tests);
  return [...onBase, ...(await failsOnHead(config, head, tests))];
}
