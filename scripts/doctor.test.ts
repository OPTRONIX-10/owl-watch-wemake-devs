import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import type { Exec } from '../src/adapters/exec.ts';
import { doctor, runDoctor, type DoctorDeps } from './doctor.ts';
import { removeFolder } from '../src/state/testing.ts';

const SHA = 'a'.repeat(40);
const OUTPUTS: Record<string, string> = {
  '--version': '1.0.0',
  'repo view': 'WRITE',
  'status --porcelain': '?? runs/2026-01-01/morning.txt',
  'rev-parse HEAD': SHA,
  'rev-parse origin/main': SHA,
};

function fakeRun(outputs: Record<string, string>): Exec {
  return async (_command, args) => {
    const key = Object.keys(outputs).find((name) => args.join(' ').startsWith(name));
    return { code: 0, stdout: key ? outputs[key]! : '', stderr: '', timedOut: false };
  };
}

function deps(t: TestContext, change: Partial<DoctorDeps> = {}): DoctorDeps {
  const dir = mkdtempSync(join(tmpdir(), 'owlwatch-doctor-test-'));
  t.after(() => removeFolder(dir));
  const repoRoot = join(dir, 'repo');
  const env = { TIRION_BIN: 'tirion', SONAR_TOKEN: 'sonar-secret-value', OWLWATCH_WORKTREES: join(dir, 'trees') };
  const base: DoctorDeps = {
    env,
    repoRoot,
    dataDir: join(repoRoot, 'data'),
    nodeVersion: '22.18.0',
    run: fakeRun(OUTPUTS),
    fetch: async () => Response.json({ valid: true }),
    freeBytes: () => 3 * 1024 ** 3,
    askTirion: async () => ({ status: 'completed', text: 'ready', detail: '' }),
  };
  mkdirSync(repoRoot);
  writeFileSync(join(repoRoot, 'sonar-project.properties'), 'sonar.projectKey=key\n');
  return { ...base, ...change };
}

const failures = async (given: DoctorDeps) => (await runDoctor(given)).filter((check) => !check.ok).map((c) => c.name);

test('everything in place passes, with untracked run logs allowed', async (t) => {
  const lines: string[] = [];
  assert.equal(await doctor(deps(t), (line) => lines.push(line)), true, lines.join('\n'));
});

test('each thing missing is named', async (t) => {
  const bad = deps(t, {
    env: {},
    nodeVersion: '22.17.9',
    freeBytes: () => 1024,
    run: fakeRun({ ...OUTPUTS, 'repo view': 'READ', 'status --porcelain': ' M package.json' }),
  });
  const all = ['Node', 'Tirion runs', 'Tirion sign-in', 'SonarQube', 'GitHub', 'Worktrees folder', 'Disk space', 'Checkout'];
  assert.deepEqual(await failures(bad), all);
});

test('a refused token, a signed-out Tirion and a checkout behind main fail', async (t) => {
  const bad = deps(t, {
    fetch: async () => Response.json({ valid: false }),
    askTirion: async () => ({ status: 'failed', text: '', detail: 'exit 1' }),
    run: fakeRun({ ...OUTPUTS, 'rev-parse origin/main': 'b'.repeat(40) }),
  });
  assert.deepEqual(await failures(bad), ['Tirion sign-in', 'SonarQube', 'Checkout']);
});

test('a secret in an error message is not printed', async (t) => {
  const bad = deps(t, {
    fetch: async () => {
      throw new Error('request with sonar-secret-value failed');
    },
  });
  const check = (await runDoctor(bad)).find(({ name }) => name === 'SonarQube')!;
  assert.equal(check.detail, 'request with [secret] failed');
});
