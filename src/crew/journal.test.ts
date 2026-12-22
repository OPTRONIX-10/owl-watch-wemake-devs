/** A kill inside the triage step, after its handoff but before the checkpoint, with our journal. */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { appendFileSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { fakeClock } from '../adapters/clock.ts';
import { standInGitHub, standInSonar, standInTirion } from '../adapters/standins.ts';
import { createRunLog } from '../log/runlog.ts';
import { createBudget } from '../state/budget.ts';
import { loadCheckpoint } from '../state/checkpoints.ts';
import { createLedger } from '../state/ledger.ts';
import { openNight } from '../state/night.ts';
import { DEFAULT_TIMEOUTS } from './config.ts';
import type { Crew } from './context.ts';
import { triageReply } from './testing.ts';
import { createIncidentRunner, incidentWorkflow } from './workflow.ts';
import { removeFolder } from '../state/testing.ts';

const CHILD_DIR = 'OWLWATCH_HANDOFF_CHILD_DIR';
const ID = 'inc-abc';

function crewIn(dir: string): Crew {
  const paths = { repoRoot: dir, dataDir: dir, worktreesDir: join(dir, 'trees'), logFile: '', baseRef: 'main' };
  const github = standInGitHub();
  return {
    config: { ...DEFAULT_TIMEOUTS, ...paths },
    ledger: createLedger(dir),
    log: createRunLog(join(dir, 'runs'), openNight(dir)),
    budget: createBudget(dir, 'night'),
    clock: fakeClock(),
    github,
    sonar: standInSonar(github, ['OK']),
    tirion: standInTirion(() => {
      appendFileSync(join(dir, 'calls.log'), 'call\n');
      return triageReply('human');
    }),
  };
}

/** Blocks for good, once the triage handoff is in the log, so that no checkpoint follows it. */
function hangAfterHandoff(crew: Crew, dir: string): void {
  const { write } = crew.log;
  crew.log.write = (event) => {
    write(event);
    if (event.kind !== 'handoff') return;
    writeFileSync(join(dir, 'reached'), '');
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0);
  };
}

async function killDuringTriage(dir: string): Promise<void> {
  const env: NodeJS.ProcessEnv = { ...process.env, [CHILD_DIR]: dir };
  delete env.NODE_TEST_CONTEXT;
  const child = spawn(process.execPath, [fileURLToPath(import.meta.url)], { env, stdio: 'ignore' });
  const exited = new Promise((resolve) => child.once('exit', resolve));
  const deadline = Date.now() + 20_000;
  while (!existsSync(join(dir, 'reached'))) {
    assert.ok(child.exitCode === null && Date.now() < deadline, 'the child never handed off');
    await delay(20);
  }
  child.kill('SIGKILL');
  await exited;
}

async function crashAndResume(): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), 'owlwatch-handoff-'));
  try {
    const fingerprint = { id: 'abc', type: 'Error', message: 'm', frame: '' };
    createLedger(dir).record({ fingerprint, line: { text: '{}', source: 's', end: 1 }, time: '' });
    await killDuringTriage(dir);
    const crew = crewIn(dir);
    const { checkpoint } = loadCheckpoint(dir, ID)!;
    const input = { input: checkpoint.state.input as string };
    const finished = await createIncidentRunner(crew, ID).resume(incidentWorkflow, input, { checkpoint });
    assert.equal(finished.status, 'succeeded');
    const incident = crew.ledger.read(ID)!;
    assert.equal(incident.attempts, 2);
    assert.deepEqual(incident.history.map(({ from, to }) => `${from}>${to}`), ['triage>human']);
    assert.equal(readFileSync(join(dir, 'calls.log'), 'utf8'), 'call\n');
  } finally {
    removeFolder(dir);
  }
}

const childDir = process.env[CHILD_DIR];
if (childDir) {
  const crew = crewIn(childDir);
  hangAfterHandoff(crew, childDir);
  await createIncidentRunner(crew, ID).run(incidentWorkflow, { input: { incidentId: ID } });
} else {
  test('a handoff interrupted by a hard kill is not asked or recorded again', crashAndResume);
}
