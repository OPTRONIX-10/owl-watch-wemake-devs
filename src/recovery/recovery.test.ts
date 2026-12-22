/** Clean stops, interrupted leftovers and short outages, in one process with stand-ins. */
import assert from 'node:assert/strict';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, test, type TestContext } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fakeClock } from '../adapters/clock.ts';
import { testEnv } from '../adapters/env.ts';
import { exec, type Exec } from '../adapters/exec.ts';
import { createGitHub } from '../adapters/github.ts';
import { isTransient, patientGitHub, retrying } from '../adapters/retry.ts';
import { standInGitHub } from '../adapters/standins.ts';
import type { Crew } from '../crew/context.ts';
import { honestFix, put, setUp, stepOf, triageReply } from '../crew/testing.ts';
import { watch } from '../crew/watcher.ts';
import { runIncident } from '../crew/workflow.ts';
import { fixWorktree, git } from '../crew/worktree.ts';
import { writeJson } from '../state/atomic.ts';
import { checkoutCopy } from '../state/testing.ts';
import { parseOptions, UsageError } from './options.ts';
import { stopProcess } from './processes.ts';
import { runCrew, type RunOptions } from './run-crew.ts';

const never = () => new Promise<void>(() => {});
const logOf = (crew: Crew) => readFileSync(join(crew.log.dir, 'night-shift.log'), 'utf8');

async function stopDuringFix(t: TestContext, options: Partial<RunOptions>, hang: boolean) {
  const { crew } = await setUp(t);
  const signal = new AbortController();
  crew.onStep = async (step, phase) => {
    if (step !== 'fix' || phase !== 'start') return;
    signal.abort();
    if (hang) await never();
  };
  const stop = new AbortController().signal;
  const run = { dataDir: crew.config.dataDir, assemble: () => crew, stop, pollMs: 1 };
  await runCrew({ ...run, ...options, finish: signal.signal });
  return { crew, run, incident: crew.ledger.list()[0]! };
}

describe('stopping', { concurrency: true }, () => {
  test('a finishing crew parks at the next checkpoint and the next run carries on', async (t) => {
    const { crew, run, incident } = await stopDuringFix(t, {}, false);
    assert.equal(incident.step, 'fix');
    assert.equal(incident.status, 'fixing');
    assert.match(logOf(crew), /stopped cleanly: reached a checkpoint/);
    assert.equal(existsSync(join(crew.config.dataDir, 'lock.json')), false);

    crew.onStep = undefined;
    const finish = new AbortController();
    crew.onStep = async (step, phase) => void (step === 'record' && phase === 'done' && finish.abort());
    await runCrew({ ...run, finish: finish.signal });
    assert.equal(crew.ledger.read(incident.id)!.status, 'ready');
    assert.match(logOf(crew), /interrupted during fix; .*reusing the reproduce commit/);
  });

  test('a step that outlasts the grace period is left for the next run', async (t) => {
    const { crew } = await stopDuringFix(t, { graceMs: 20 }, true);
    assert.match(logOf(crew), /stopped cleanly: the grace period ran out/);
  });

  test('the hours end an idle night, and a stop ends it at once', async (t) => {
    const idle = await setUp(t);
    rmSync(idle.crew.config.logFile);
    const stop = new AbortController();
    const base = { dataDir: idle.crew.config.dataDir, assemble: () => idle.crew, pollMs: 1 };
    await runCrew({ ...base, stop: stop.signal, hours: 1e-6 });
    assert.match(logOf(idle.crew), /hour\(s\) are over/);
    setTimeout(() => stop.abort(), 20);
    await runCrew({ ...base, stop: stop.signal });
    assert.match(logOf(idle.crew), /stopped cleanly: asked to stop/);
  });
});

test('a restart after a crash keeps the end of the hours, and a clean stop forgets it', async (t) => {
  const { crew } = await setUp(t);
  const file = join(crew.config.dataDir, 'hours.json');
  writeJson(file, { endsAt: Date.now() - 1_000 });
  const stop = new AbortController().signal;
  await runCrew({ dataDir: crew.config.dataDir, assemble: () => crew, stop, hours: 8, pollMs: 1 });
  assert.match(logOf(crew), /hour\(s\) are over/);
  assert.equal(existsSync(file), false);
});

test('src/main.ts exits 2 for a mistake a restart cannot fix, and 1 for another failure', async (t) => {
  const { crew } = await setUp(t);
  const copy = checkoutCopy(t);
  const main = join(copy, 'src', 'main.ts');
  const run = (args: string[]) => exec(process.execPath, [main, ...args], { cwd: crew.config.repoRoot, env: testEnv() });
  assert.equal((await run(['--hours', '0'])).code, 2);
  assert.equal((await run(['--data', crew.config.dataDir])).code, 2);
  const unset = await run(['--run-suffix=-x']);
  assert.equal(unset.code, 1);
  assert.match(unset.stderr, /Set TIRION_BIN/);
  assert.equal(existsSync(join(copy, 'data', 'run-x', 'lock.json')), false);
});

describe('leftovers', { concurrency: true }, () => {
  test('a session that cannot be continued starts the step again from a clean worktree', async (t) => {
    let failed = false;
    const { crew } = await setUp(t, {
      script: (request, call) => {
        if (request.kind === 'think') return triageReply();
        if (stepOf(request) === 'fix' && !failed) {
          failed = true;
          put(request.cwd, 'services/pawmart/half.ts', 'half\n');
          return { status: 'failed' };
        }
        honestFix(request, call);
        return {};
      },
    });
    const [id] = watch(crew);
    await runIncident(crew, id!);
    const incident = crew.ledger.read(id!)!;
    assert.equal(incident.status, 'ready', incident.reasons?.join('; '));
    const files = await git(crew.config.repoRoot, 'ls-tree', '-r', '--name-only', incident.branch!);
    assert.equal(files.includes('half.ts'), false);
  });

  test('a half-made worktree is made again, and a second run gets its own branch', async (t) => {
    const { crew } = await setUp(t);
    const { repoRoot, worktreesDir } = crew.config;
    const base = await git(repoRoot, 'rev-parse', 'main');
    await git(repoRoot, 'worktree', 'add', '--no-checkout', '-b', 'owlwatch/x', resolve(worktreesDir, 'x'), base);
    const dir = await fixWorktree(repoRoot, worktreesDir, 'x', base);
    assert.equal(existsSync(join(dir, 'services/pawmart/price.ts')), true);
    assert.equal(await git(dir, 'status', '--porcelain'), '');

    crew.config.runSuffix = '-plug';
    const [id] = watch(crew);
    await runIncident(crew, id!);
    assert.equal(crew.ledger.read(id!)!.branch, `owlwatch/${id}-plug`);
    assert.equal(crew.ledger.read(id!)!.status, 'ready');
  });

  test('a process is stopped only when pid and start time both match', () => {
    const probe = { isAlive: () => true, startTime: () => 'later' };
    assert.equal(stopProcess({ pid: process.pid, startTime: 'earlier' }, probe), 'gone');
  });
});

describe('short outages', () => {
  const note = () => {};

  test('network errors, 429 and 5xx are told from refusals', () => {
    for (const message of ['Could not resolve host: github.com', 'HTTP 502: Bad Gateway', 'The requested URL returned error: 429']) {
      assert.equal(isTransient(new Error(message)), true, message);
    }
    for (const message of ['HTTP 401: Bad credentials', 'Authentication failed', 'The requested URL returned error: 403']) {
      assert.equal(isTransient(new Error(message)), false, message);
    }
    assert.equal(isTransient({ status: 503 }), true);
    assert.equal(isTransient({ status: 401 }), false);
  });

  test('waits grow for up to 10 minutes, and a refusal fails at once', async () => {
    const clock = fakeClock();
    const down = () => Promise.reject(new Error('fetch failed'));
    await assert.rejects(retrying('x', down, { clock, note }), /fetch failed/);
    assert.deepEqual(clock.slept.slice(0, 3), [5_000, 10_000, 20_000]);
    const total = clock.slept.reduce((sum, ms) => sum + ms, 0);
    assert.ok(total <= 600_000 && total > 480_000);

    const refused = fakeClock();
    await assert.rejects(retrying('x', () => Promise.reject(new Error('HTTP 401')), { clock: refused, note }));
    assert.deepEqual(refused.slept, []);
  });

  test('the heartbeat goes on while gh is slow and then down', async (t) => {
    const { crew } = await setUp(t);
    const slowFailure = "setTimeout(() => { console.error('HTTP 502'); process.exit(1); }, 300)";
    const run: Exec = (_command, _args, options) => exec(process.execPath, ['-e', slowFailure], options);
    const clock = fakeClock();
    const sleep = async (ms: number) => {
      await clock.sleep(ms);
      await delay(100);
    };
    const patience = { clock: { now: clock.now, sleep }, note: (message: string) => crew.log.write({ agent: 'owlwatch', message }) };
    const github = patientGitHub(createGitHub(crew.config.repoRoot, 'main', run), patience);
    const stopHeartbeat = crew.log.startHeartbeat(50);
    t.after(stopHeartbeat);
    await assert.rejects(github.findOpenPr('b'), /HTTP 502/);
    stopHeartbeat();
    const beats = logOf(crew).split('\n').filter((line) => line.endsWith('| heartbeat'));
    // Well over one for each of the calls and waits that the outage was made of.
    assert.ok(beats.length > clock.slept.length * 2, `${beats.length} heartbeats`);
  });

  test('a pull request whose creation answer was lost is not created twice', async () => {
    const github = standInGitHub();
    github.pushes.push('abc');
    const { createDraftPr } = github;
    github.createDraftPr = async (request) => {
      await createDraftPr(request);
      throw new Error('connection reset');
    };
    const patient = patientGitHub(github, { clock: fakeClock(), note });
    await patient.createDraftPr({ branch: 'b', title: 't', body: '' });
    assert.equal(github.prs.length, 1);
  });
});

test('options: a suffix gets its own data folder, and mistakes are refused', () => {
  const root = resolve('.');
  assert.deepEqual(parseOptions([], root), { dataDir: join(root, 'data'), runSuffix: '' });
  assert.deepEqual(parseOptions(['--hours', '2', '--run-suffix=-plug'], root), {
    hours: 2,
    dataDir: join(root, 'data', 'run-plug'),
    runSuffix: '-plug',
  });
  for (const args of [['--hours', '0'], ['--hours', 'x'], ['--run-suffix=a/b'], ['--data', 'other'], ['--nope']]) {
    assert.throws(() => parseOptions(args, root), UsageError);
  }
});
