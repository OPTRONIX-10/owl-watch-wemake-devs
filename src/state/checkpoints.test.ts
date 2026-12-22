import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { appendFileSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import {
  AgentWorkflowRunner,
  OmegaRuntime,
  ToolRegistry,
  defineWorkflow,
  inputStep,
  outputStep,
  tool,
  toolStep,
  type RuntimeJournalOptions,
} from '@future-agi/omega-core';
import { checkpointSaver, loadCheckpoint, startAttempt } from './checkpoints.ts';
import { createLedger } from './ledger.ts';
import { removeFolder } from './testing.ts';

const CHILD_DIR = 'OWLWATCH_CRASH_CHILD_DIR';

const workflow = defineWorkflow({
  id: 'incident',
  name: 'Incident',
  steps: [
    inputStep(),
    toolStep('triage', 'triage', { arguments: {} }),
    toolStep('fix', 'fix', { arguments: {} }),
    outputStep('record', { inputFrom: 'nodes.fix.content' }),
  ],
}).workflow;

function createRunner(dir: string, incidentId: string, journal: RuntimeJournalOptions, hang: boolean) {
  const tools = new ToolRegistry();
  for (const name of ['triage', 'fix']) {
    tools.register(
      tool({
        name,
        description: name,
        inputSchema: {},
        execute: async () => {
          appendFileSync(join(dir, 'effects.log'), `${name}\n`);
          if (hang && name === 'fix') await new Promise(() => setInterval(() => {}, 1_000));
          return { done: name };
        },
      }),
    );
  }
  const onEvent = checkpointSaver(dir, incidentId);
  return new AgentWorkflowRunner({ runtime: new OmegaRuntime({ tools }), journal, onEvent });
}

function effects(dir: string): string[] {
  try {
    return readFileSync(join(dir, 'effects.log'), 'utf8').trim().split('\n');
  } catch {
    return [];
  }
}

function openIncident(dir: string): string {
  const fingerprint = { id: 'abc', type: 'Error', message: 'm', frame: '' };
  const line = { text: '{}', source: 's', end: 1 };
  return createLedger(dir).record({ fingerprint, line, time: '' }).incident.id;
}

async function runUntilKilled(dir: string): Promise<void> {
  const env: NodeJS.ProcessEnv = { ...process.env, [CHILD_DIR]: dir };
  delete env.NODE_TEST_CONTEXT;
  const child = spawn(process.execPath, [fileURLToPath(import.meta.url)], { env, stdio: 'ignore' });
  const exited = new Promise((resolve) => child.once('exit', resolve));
  // Generous: under the whole suite's load, starting Node with Omega alone takes seconds.
  const deadline = Date.now() + 60_000;
  while (!effects(dir).includes('fix')) {
    assert.ok(child.exitCode === null && Date.now() < deadline, 'the child never reached the fix step');
    await delay(20);
  }
  child.kill('SIGKILL');
  await exited;
}

async function resume(dir: string, incidentId: string, journal: RuntimeJournalOptions) {
  const { checkpoint } = loadCheckpoint(dir, incidentId)!;
  const runner = createRunner(dir, incidentId, journal, false);
  return runner.resume(workflow, { input: checkpoint.state.input as string }, { checkpoint });
}

async function crashAndResume(): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), 'owlwatch-crash-'));
  try {
    const incidentId = openIncident(dir);
    await runUntilKilled(dir);
    const ledger = createLedger(dir);

    const sameRunId = startAttempt(dir, ledger, incidentId);
    const refused = await resume(dir, incidentId, { ...sameRunId, runId: `${incidentId}-r1` });
    assert.equal(refused.status, 'failed');
    assert.deepEqual(effects(dir), ['triage', 'fix']);

    const fresh = startAttempt(dir, ledger, incidentId);
    assert.equal(fresh.runId, `${incidentId}-r3`);
    const finished = await resume(dir, incidentId, fresh);
    assert.equal(finished.status, 'succeeded');
    assert.deepEqual(effects(dir), ['triage', 'fix', 'fix']);
    assert.equal(loadCheckpoint(dir, incidentId)!.checkpoint.phase, 'finished');
  } finally {
    removeFolder(dir);
  }
}

const childDir = process.env[CHILD_DIR];
if (childDir) {
  const incidentId = createLedger(childDir).list()[0]!.id;
  const journal = startAttempt(childDir, createLedger(childDir), incidentId);
  await createRunner(childDir, incidentId, journal, true).run(workflow, { input: 'go' });
} else {
  test('after a hard kill, finished steps stay done and only a fresh run id repeats the other', crashAndResume);
}
