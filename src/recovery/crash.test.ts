/** The crew as a real process, killed hard during every step and before every checkpoint. */
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { createBudget } from '../state/budget.ts';
import { createLedger, type Step } from '../state/ledger.ts';
import { systemProbe } from '../state/process.ts';
import {
  createWorld,
  killWhenReached,
  readPrs,
  remoteBranches,
  startStandInCrew,
  worldPaths,
  type KillPoint,
} from './standin-world.ts';
import { removeFolder } from '../state/testing.ts';

const STEPS: Step[] = ['triage', 'reproduce', 'fix', 'verify', 'publish', 'gate', 'record'];
const POINTS = STEPS.flatMap((step): KillPoint[] => [`${step}:during`, `${step}:after`]);

const lines = (file: string) => readFileSync(file, 'utf8').split('\n').filter(Boolean);

/** A step killed before its checkpoint runs again, unless the incident had already finished. */
function expectedSteps(at: KillPoint): string[] {
  const [step] = at.split(':') as [Step];
  if (at === 'record:after') return STEPS;
  return STEPS.flatMap((name) => (name === step ? [name, name] : [name]));
}

/** Tirion is asked again only if its answer was not yet saved, and then in the same session. */
function expectedCalls(at: KillPoint): string[] {
  const session = ['reproduce', 'fix resumed'];
  if (at === 'triage:during') return ['triage', 'triage', ...session];
  if (at === 'reproduce:during') return ['triage', 'reproduce', 'reproduce resumed', 'fix resumed'];
  if (at === 'fix:during') return ['triage', 'reproduce', 'fix resumed', 'fix resumed'];
  return ['triage', ...session];
}

async function killAndRestart(at: KillPoint): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), 'owlwatch-plug-'));
  const paths = worldPaths(root);
  try {
    await createWorld(root);
    const first = startStandInCrew(root, at);
    await killWhenReached(root, first);
    const second = startStandInCrew(root);
    assert.equal(await second.exited, 0, second.errors());

    const [incident, ...others] = createLedger(paths.data).list();
    assert.equal(others.length, 0);
    assert.equal(incident!.status, 'ready', incident!.reasons?.join('; '));
    assert.deepEqual(lines(paths.steps), expectedSteps(at));
    assert.deepEqual(lines(paths.calls), expectedCalls(at));
    assert.deepEqual(await remoteBranches(root), [`owlwatch/${incident!.id}`]);
    assert.deepEqual(readPrs(root).map((pr) => pr.isDraft), [false]);
    assert.equal(createBudget(paths.data, 'demo').used('tirionFixes'), 1);
    assert.equal(createBudget(paths.data, 'demo').used('thinkingCalls'), at === 'triage:during' ? 2 : 1);
    assert.equal(existsSync(join(paths.data, 'lock.json')), false);
    assert.equal(incident!.tirionProcess, undefined);
    assert.equal(existsSync(paths.orphan), at === 'reproduce:during' || at === 'fix:during');
    if (existsSync(paths.orphan)) {
      assert.equal(systemProbe.isAlive(Number(readFileSync(paths.orphan, 'utf8'))), false, 'the orphan still runs');
    }
    // Asked of the child handles, not of the pids: Windows gives a pid out again within seconds.
    for (const { child } of [first, second]) assert.ok(child.exitCode !== null || child.signalCode !== null);
  } finally {
    removeFolder(root);
  }
}

describe('a hard kill', { concurrency: true }, () => {
  for (const at of POINTS) test(`${at}: resumes with one branch, one PR and the same budget`, () => killAndRestart(at));
});
