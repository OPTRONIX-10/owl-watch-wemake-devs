/**
 * The launcher's own plan run for real: supervise.ts and main.ts, in a copy of the checkout so that
 * nothing reaches runs/. No errors are logged, so Tirion, GitHub and SonarQube are never called.
 */
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { readRun } from '../src/verify-run/events.ts';
import { nightPlan, parseOptions, runFolder, runProcesses } from './night.ts';
import { checkoutCopy, removeFolder } from '../src/state/testing.ts';

test('the crew the launcher starts uses the same data folder and run folder', async (t) => {
  const root = checkoutCopy(t);
  // About two seconds of night: long enough to start, short enough to end by itself.
  const options = parseOptions(['--run-suffix', '-x', '--hours', '0.0005'], root);
  const stands = { TIRION_BIN: 'stand-in.ts', SONAR_TOKEN: 'stand-in', OWLWATCH_WORKTREES: `${root}-trees` };
  t.after(() => removeFolder(stands.OWLWATCH_WORKTREES));
  const { crew } = nightPlan(root, options, { ...process.env, ...stands, NODE_TEST_CONTEXT: undefined });
  const output = join(root, 'crew.out');
  const since = Date.now();
  const plan = { services: [], crew: { ...crew, outputFile: output } };
  const code = await runProcesses(plan, () => {}, new AbortController().signal);

  assert.equal(code, 0, readFileSync(output, 'utf8'));
  assert.equal(options.dataDir, join(root, 'data', 'run-x'));
  assert.ok(existsSync(join(options.dataDir, 'night.json')), 'the crew used another data folder');
  const dir = runFolder(root, options, since);
  assert.ok(dir);
  assert.ok(dir.endsWith('-x'));
  const kinds = readRun(dir).json!.events.map((event) => event.kind);
  assert.deepEqual([kinds[0], kinds.at(-1)], ['start', 'stop']);
});
