/**
 * A crew of stand-ins whose state is all on disk, in one temp folder, so that it outlives a killed
 * process. For the crash tests and the local demo. Never for a real night.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { appendFileSync, cpSync, existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { systemClock } from '../adapters/clock.ts';
import { exec, output, type Exec, type ExecResult } from '../adapters/exec.ts';
import { createGitHub, type PullRequest } from '../adapters/github.ts';
import type { Sonar } from '../adapters/sonar.ts';
import { standInTirion } from '../adapters/standins.ts';
import type { TirionRequest } from '../adapters/tirion.ts';
import { DEFAULT_TIMEOUTS, type CrewConfig } from '../crew/config.ts';
import type { Crew } from '../crew/context.ts';
import { honestFix, logError, put, stepOf, templateRepo, triageReply } from '../crew/testing.ts';
import { git } from '../crew/worktree.ts';
import { createRunLog } from '../log/runlog.ts';
import { readJson, writeJson } from '../state/atomic.ts';
import { createBudget } from '../state/budget.ts';
import { createLedger, type Step } from '../state/ledger.ts';
import { openNight } from '../state/night.ts';

const ENTRY = fileURLToPath(new URL('./standin-crew.ts', import.meta.url));
export const KILL_AT = 'OWLWATCH_STANDIN_KILL_AT';
/** `during` a step, or `after` its work and before its checkpoint. */
export type KillPoint = `${Step}:${'during' | 'after'}`;
/** Writes into the folder it runs in until stopped, as an orphaned Tirion would. */
const ORPHAN = "setInterval(() => require('node:fs').appendFileSync('orphan.log', 'edit\\n'), 50); setTimeout(() => process.exit(), 60000);";

export const worldPaths = (root: string) => ({
  repo: join(root, 'repo'),
  origin: join(root, 'origin.git'),
  data: join(root, 'data'),
  runs: join(root, 'runs'),
  prs: join(root, 'prs.json'),
  steps: join(root, 'steps.log'),
  calls: join(root, 'tirion-calls.log'),
  reached: join(root, 'reached'),
  orphan: join(root, 'orphan.pid'),
});

function configOf(root: string): CrewConfig {
  const { repo, data } = worldPaths(root);
  const paths = { repoRoot: repo, dataDir: data, worktreesDir: join(root, 'trees'), logFile: join(root, 'service.log') };
  return { ...DEFAULT_TIMEOUTS, ...paths, baseRef: 'main' };
}

/** A repository with a planted bug, its remote, and one error in the service log. */
export async function createWorld(root: string): Promise<void> {
  const { repo, origin } = worldPaths(root);
  cpSync(await templateRepo(), repo, { recursive: true });
  await git(root, 'clone', '--bare', '--quiet', repo, origin);
  await git(repo, 'remote', 'add', 'origin', origin);
  logError(configOf(root));
}

/** Stops the process here for good and says so, for the parent to kill it. */
function hang(root: string, at: KillPoint): Promise<never> | undefined {
  const { reached } = worldPaths(root);
  // Once only: a supervisor's restart inherits the setting and must get past it.
  if (process.env[KILL_AT] !== at || existsSync(reached)) return undefined;
  writeFileSync(reached, at);
  return new Promise<never>(() => setInterval(() => {}, 1_000));
}

export type StandInPr = PullRequest & { branch: string };

export const readPrs = (root: string): StandInPr[] => readJson<StandInPr[]>(worldPaths(root).prs) ?? [];

/** The `gh` commands the crew uses, over a JSON file. git runs for real against the bare remote. */
function ghOnDisk(root: string): Exec {
  const { origin, prs: file } = worldPaths(root);
  const ok = (stdout = ''): ExecResult => ({ code: 0, stdout, stderr: '', timedOut: false });
  const headOf = (branch: string) => output(exec, 'git', ['rev-parse', branch], { cwd: origin });

  async function list(branch: string): Promise<ExecResult> {
    const found = readPrs(root).filter((pr) => pr.branch === branch);
    const rows = await Promise.all(found.map(async (pr) => ({ ...pr, headRefOid: await headOf(branch) })));
    return ok(JSON.stringify(rows));
  }

  async function create(branch: string): Promise<ExecResult> {
    await hang(root, 'publish:during');
    const prs = readPrs(root);
    const number = prs.length + 1;
    const url = `https://example.invalid/pr/${number}`;
    writeJson(file, [...prs, { number, url, branch, isDraft: true, headSha: '' }]);
    return ok(url);
  }

  async function ready(number: number): Promise<ExecResult> {
    writeJson(file, readPrs(root).map((pr) => (pr.number === number ? { ...pr, isDraft: false } : pr)));
    await hang(root, 'record:during');
    return ok();
  }

  return (command, args, options) => {
    if (command !== 'gh') return exec(command, args, options);
    const valueOf = (flag: string) => args[args.indexOf(flag) + 1]!;
    if (args[1] === 'list') return list(valueOf('--head'));
    return args[1] === 'create' ? create(valueOf('--head')) : ready(Number(args[2]));
  };
}

function sonarOnDisk(root: string): Sonar {
  const { origin } = worldPaths(root);
  return {
    async analysedCommit(number) {
      await hang(root, 'gate:during');
      const { branch } = readPrs(root).find((pr) => pr.number === number)!;
      return output(exec, 'git', ['rev-parse', branch], { cwd: origin });
    },
    gate: async () => ({ status: 'OK', failed: [] }),
    issues: async () => [],
  };
}

/** Half an edit, a process that keeps editing, and then no answer: what a kill interrupts. */
async function interrupted(root: string, request: TirionRequest, at: KillPoint): Promise<void> {
  if (process.env[KILL_AT] !== at) return;
  put(request.cwd, 'services/pawmart/half-written.ts', 'export const half = 1;\n');
  const orphan = spawn(process.execPath, ['-e', ORPHAN], { cwd: request.cwd, detached: true, stdio: 'ignore' });
  orphan.unref();
  writeFileSync(worldPaths(root).orphan, String(orphan.pid));
  request.onSpawn?.(orphan.pid!);
  await hang(root, at);
}

function tirionOnDisk(root: string) {
  return standInTirion(async (request, call) => {
    const step = request.kind === 'think' ? 'triage' : stepOf(request);
    appendFileSync(worldPaths(root).calls, `${step}${request.resume ? ' resumed' : ''}\n`);
    if (step === 'triage') {
      await hang(root, 'triage:during');
      return triageReply();
    }
    await interrupted(root, request, `${step as 'reproduce' | 'fix'}:during`);
    // What an interrupted run left behind is finished or removed, as a continued session would do.
    await exec('git', ['clean', '-fq', 'services/pawmart/half-written.ts', 'orphan.log'], { cwd: request.cwd });
    honestFix(request, call);
    return {};
  });
}

export function standInCrew(root: string): Crew {
  const config = configOf(root);
  const { runs, steps } = worldPaths(root);
  return {
    config,
    log: createRunLog(runs, openNight(config.dataDir)),
    clock: systemClock,
    ledger: createLedger(config.dataDir),
    budget: createBudget(config.dataDir, 'demo'),
    tirion: tirionOnDisk(root),
    github: createGitHub(config.repoRoot, config.baseRef, ghOnDisk(root)),
    sonar: sonarOnDisk(root),
    async onStep(step, phase) {
      if (phase === 'done') return hang(root, `${step}:after`);
      appendFileSync(steps, `${step}\n`);
      if (step === 'verify') await hang(root, 'verify:during');
    },
  };
}

export type StandInRun = { child: ChildProcess; errors: () => string; exited: Promise<number | null> };

export function startStandInCrew(root: string, killAt?: KillPoint): StandInRun {
  const env: NodeJS.ProcessEnv = { ...process.env, [KILL_AT]: killAt ?? '' };
  delete env.NODE_TEST_CONTEXT;
  const child = spawn(process.execPath, [ENTRY], { cwd: root, env, stdio: ['ignore', 'ignore', 'pipe'] });
  let errors = '';
  child.stderr!.on('data', (chunk) => (errors += chunk));
  return { child, errors: () => errors, exited: new Promise((resolve) => child.once('close', resolve)) };
}

/** Waits for the crew to reach its kill point, then kills it hard. */
export async function killWhenReached(root: string, run: StandInRun, limitMs = 90_000): Promise<void> {
  const deadline = Date.now() + limitMs;
  while (!existsSync(worldPaths(root).reached)) {
    const alive = run.child.exitCode === null && Date.now() < deadline;
    if (!alive) throw new Error(`the crew never reached its kill point: ${run.errors()}`);
    await delay(50);
  }
  run.child.kill('SIGKILL');
  await run.exited;
}

export async function remoteBranches(root: string): Promise<string[]> {
  const refs = await git(worldPaths(root).origin, 'for-each-ref', '--format=%(refname:short)', 'refs/heads/owlwatch');
  return refs.split('\n').filter(Boolean);
}
