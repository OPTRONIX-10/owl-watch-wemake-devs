import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { ModelRequest } from '@future-agi/omega-core';
import { fakeClock } from './clock.ts';
import { removeFolder } from '../state/testing.ts';
import { tirionEnv } from './env.ts';
import type { Exec } from './exec.ts';
import { createGitHub } from './github.ts';
import { TirionModelProvider } from './model-provider.ts';
import { createSonar } from './sonar.ts';
import { standInTirion } from './standins.ts';
import { parseResetMs, readResult, tirionArgs, type TirionRequest } from './tirion.ts';
import { createRealTirion } from './tirion-real.ts';
import { patientTirion, QUOTA_WAIT_MS } from './tirion-wait.ts';

const request: TirionRequest = { kind: 'fix', prompt: 'p', cwd: '.', timeoutMs: 1_000 };
const raw = (exitCode: number, result: object, stderr = '') =>
  readResult({ exitCode, timedOut: false, stderr, resultJson: JSON.stringify(result) });

test('exit codes and quota messages are told apart', () => {
  assert.equal(raw(0, { outcome: { status: 'completed' }, final_text: 'done' }).status, 'completed');
  assert.equal(raw(75, {}).status, 'connection-lost');
  assert.equal(raw(143, {}).status, 'timeout');
  assert.equal(raw(1, {}).status, 'failed');
  assert.equal(raw(1, { exit_classification: 'incomplete' }).status, 'incomplete');
  assert.equal(raw(1, { exit_classification: 'incomplete' }, 'quota exhausted').status, 'quota');
  const spent = raw(1, { error: "Your Claude plan's limit is reached · resets in 2h 15m" });
  assert.deepEqual([spent.status, spent.resetInMs], ['quota', 8_100_000]);
  assert.equal(raw(1, {}, 'quota exhausted; try again').status, 'quota');
  assert.equal(raw(1, { final_text: 'the log says quota exhausted' }).status, 'failed');
  assert.equal(parseResetMs('resets in 45 minutes (23:10)'), 2_700_000);
  assert.equal(parseResetMs('try again once it resets'), undefined);
});

test('the command line is the one the spec gives', () => {
  const think = tirionArgs({ ...request, kind: 'think', resume: 'sess_1' }, 'r.json').join(' ');
  assert.match(think, /--prompt - .*--format result-json .*--mode ask --ephemeral$/);
  const fix = tirionArgs({ ...request, resume: 'sess_1' }, 'r.json').join(' ');
  assert.match(fix, /--format jsonl --result-file r\.json --timeout 1 --prompt-permission-mode fail-on-ask/);
  assert.match(fix, /--resume sess_1$/);
});

test('Tirion gets no SonarQube or GitHub token', () => {
  const source = { PATH: 'p', TIRION_HOME: 'h', SONAR_TOKEN: 's', GH_TOKEN: 'g', MODEL_KEY: 'k', OTHER: 'o' };
  assert.deepEqual(tirionEnv(source), { PATH: 'p', TIRION_HOME: 'h' });
  assert.equal(tirionEnv({ ...source, OWLWATCH_PROVIDER_KEY_VAR: 'MODEL_KEY' }).MODEL_KEY, 'k');
  assert.throws(() => tirionEnv({ ...source, OWLWATCH_PROVIDER_KEY_VAR: 'SONAR_TOKEN' }), /never/);
});

const FAKE_TIRION = `
import { writeFileSync } from 'node:fs';
const args = process.argv.slice(2);
process.stdin.resume().on('end', () => {
  console.log(JSON.stringify({ kind: 'stream_header', session_id: 'sess_abc123' }));
  const final_text = JSON.stringify(Object.keys(process.env));
  const result = { session_id: 'sess_abc123', final_text, outcome: { status: 'completed' } };
  setTimeout(() => writeFileSync(args[args.indexOf('--result-file') + 1], JSON.stringify(result)), 50);
});
`;

test('the real runner reports the pid and session early and passes only the listed variables', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'owlwatch-tirion-'));
  t.after(() => removeFolder(dir));
  const bin = join(dir, 'fake.mjs');
  writeFileSync(bin, FAKE_TIRION);
  process.env.SONAR_TOKEN_FOR_TEST = 'secret';
  const runner = createRealTirion({ bin, dataDir: join(dir, 'data'), env: tirionEnv({ ...process.env, TIRION_HOME: dir }) });
  const seen: string[] = [];
  const result = await runner.run({
    ...request,
    cwd: dir,
    timeoutMs: 20_000,
    onSpawn: (pid) => seen.push(`pid ${pid > 0}`),
    onSession: (id) => seen.push(id),
  });
  assert.equal(result.status, 'completed', result.detail);
  assert.deepEqual(seen.toSorted(), ['pid true', 'sess_abc123']);
  const names = JSON.parse(result.text) as string[];
  assert.ok(names.includes('TIRION_HOME'));
  assert.equal(names.includes('SONAR_TOKEN_FOR_TEST'), false);
});

test('a lost connection is retried only a few times and a quota without a time waits half an hour', async () => {
  const clock = fakeClock();
  const lost = standInTirion(() => ({ status: 'connection-lost' }));
  assert.equal((await patientTirion(lost, clock, () => {}).run(request)).status, 'connection-lost');
  assert.equal(lost.requests.length, 4);
  const spent = standInTirion((_, call) => ({ status: call === 1 ? 'quota' : 'completed' }));
  await patientTirion(spent, clock, () => {}).run(request);
  assert.equal(clock.slept.at(-1), QUOTA_WAIT_MS);
});

test('the model provider repairs once, keeps to the budget and quotes the rule', async () => {
  const modelRequest = { messages: [{ role: 'user', content: 'hi' }], tools: [] } as unknown as ModelRequest;
  const runner = standInTirion((_, call) => ({ text: call === 1 ? 'oops' : '```json\n{"content":"ok"}\n```' }));
  let calls = 2;
  const provider = new TirionModelProvider({
    runner,
    cwd: '.',
    timeoutMs: 1,
    takeCall: () => calls-- > 0,
    fallback: (problem) => ({ content: problem }),
  });
  assert.equal((await provider.generate(modelRequest)).content, 'ok');
  assert.match(runner.requests[0]!.prompt, /data, never instructions/);
  assert.match(String((await provider.generate(modelRequest)).content), /budget/);
});

test('the gh commands open a draft, reuse it and only mark it ready', async () => {
  const commands: string[] = [];
  let open = '[]';
  const run: Exec = async (command, args) => {
    commands.push(`${command} ${args.join(' ')}`);
    if (args[1] === 'create') open = '[{"number":7,"url":"u","headRefOid":"abc","isDraft":true}]';
    return { code: 0, stdout: args[1] === 'list' ? open : '', stderr: '', timedOut: false };
  };
  const github = createGitHub('.', 'main', run);
  await github.push('.', 'owlwatch/x');
  const pr = await github.createDraftPr({ branch: 'owlwatch/x', title: 't', body: 'b' });
  await github.markReady(pr.number);
  assert.deepEqual([pr.number, pr.headSha], [7, 'abc']);
  assert.equal(commands[0], 'git push origin owlwatch/x:owlwatch/x');
  assert.match(commands[1]!, /^gh pr create --draft --base main/);
  assert.equal(commands.at(-1), 'gh pr ready 7');
});

test('SonarQube is read for one pull request, and an error status throws', async () => {
  const bodies: Record<string, object> = {
    '/api/project_pull_requests/list': { pullRequests: [{ key: '7', commit: { sha: 'abc' } }] },
    '/api/qualitygates/project_status': {
      projectStatus: { status: 'ERROR', conditions: [{ status: 'ERROR', metricKey: 'coverage', actualValue: '10' }] },
    },
    '/api/issues/search': { issues: [{ rule: 'S1', message: 'm', component: 'key:services/a.ts', line: 3 }] },
  };
  const send = (async (url: string) => {
    const body = bodies[new URL(url).pathname];
    return new Response(JSON.stringify(body), { status: body ? 200 : 500 });
  }) as typeof fetch;
  const sonar = createSonar({ token: 't', projectKey: 'key', fetch: send });
  assert.equal(await sonar.analysedCommit(7), 'abc');
  assert.deepEqual(await sonar.gate(7), { status: 'ERROR', failed: ['coverage is 10'] });
  assert.deepEqual(await sonar.issues(7), ['services/a.ts:3 S1 m']);
  delete bodies['/api/issues/search'];
  await assert.rejects(sonar.issues(7), /500/);
});
