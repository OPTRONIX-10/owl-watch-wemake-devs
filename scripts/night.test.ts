import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test, type TestContext } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { childEnvs, crewArgs, morningComic, morningReport, nightPlan, parseOptions, runFolder, runProcesses } from './night.ts';
import type { ServiceSpec } from './service.ts';
import { removeFolder } from '../src/state/testing.ts';

const root = resolve('repo');

test('options pass through, and the short night has its own folder, suffix and pace', () => {
  const options = parseOptions(['--hours', '8', '--run-suffix', '-x'], root);
  assert.deepEqual(crewArgs(options, 's.ts'), ['s.ts', '--hours', '8', '--run-suffix=-x']);
  assert.deepEqual(parseOptions(['--run-suffix=-x'], root), parseOptions(['--run-suffix', '-x'], root));
  assert.equal(parseOptions(['--run-suffix', '-x'], root).dataDir, resolve(root, 'data/run-x'));
  const short = parseOptions(['--short'], root);
  assert.equal(short.dataDir, resolve(root, 'data/run-plug'));
  assert.equal(short.suffix, '-plug');
  assert.equal(childEnvs(short, {}).service.TRAFFIC_OCCASIONAL_GAP_MINUTES, '2');
  for (const bad of [['--hours', '0'], ['--hours'], ['--run-suffix', '../x'], ['--data', 'd'], ['--data=d'], ['--other']]) {
    assert.throws(() => parseOptions(bad, root));
  }
});

test('logs go in the data folder, TEMP follows OWLWATCH_TEMP and tokens stay with the crew', () => {
  const options = parseOptions([], root);
  const { service, crew } = childEnvs(options, { OWLWATCH_TEMP: 'T', SONAR_TOKEN: 's', GH_TOKEN: 'g' });
  assert.equal(service.PAWMART_LOG_FILE, join(options.dataDir, 'pawmart.log'));
  assert.equal(service.TRAFFIC_LOG_FILE, join(options.dataDir, 'traffic.log'));
  assert.deepEqual([service.TEMP, service.TMP, crew.TEMP], ['T', 'T', 'T']);
  assert.equal(service.SONAR_TOKEN ?? service.GH_TOKEN, undefined);
  assert.equal(crew.SONAR_TOKEN, 's');
  const plan = nightPlan(root, options, {});
  assert.deepEqual(plan.services.map((spec) => spec.name), ['pawmart', 'traffic']);
  assert.equal(plan.crew.args[0], join(root, 'scripts', 'supervise.ts'));
});

function folder(t: TestContext): string {
  const dir = mkdtempSync(join(tmpdir(), 'owlwatch-night-'));
  t.after(() => removeFolder(dir));
  return dir;
}

function script(dir: string, name: string, body: string): ServiceSpec {
  const file = join(dir, `${name}.mjs`);
  writeFileSync(file, `import fs from 'node:fs';\n${body}`);
  return { name, args: [file], cwd: dir, env: process.env, outputFile: join(dir, `${name}.out`) };
}

async function until(condition: () => boolean): Promise<void> {
  // Longer than the 10 s of grace an orphaned process gets before it is killed.
  const deadline = Date.now() + 30_000;
  while (!condition()) {
    assert.ok(Date.now() < deadline, 'timed out');
    await delay(20);
  }
}

const read = (file: string) => (existsSync(file) ? readFileSync(file, 'utf8') : '');

const WAITS = `process.once('SIGTERM', () => { fs.appendFileSync('stopped', 'x'); clearInterval(timer); });
const timer = setInterval(() => {}, 1000);`;

test('a dead service is restarted and logged, and the rest stop cleanly when the crew ends', async (t) => {
  const dir = folder(t);
  const dies = script(dir, 'dies', `fs.appendFileSync('runs', 'x');\nif (fs.readFileSync('runs','utf8').length === 1) process.exit(3);\n${WAITS}`);
  const crew = script(dir, 'crew', `setInterval(() => { try { if (fs.readFileSync('runs','utf8').length > 1) setTimeout(() => process.exit(0), 300); } catch {} }, 50);`);
  const notes: string[] = [];
  const code = await runProcesses({ services: [dies], crew }, (message) => notes.push(message), new AbortController().signal);
  assert.equal(code, 0);
  assert.match(notes.join('\n'), /dies died with exit code 3; restarting it/);
  assert.match(notes.join('\n'), /the crew ended with exit code 0/);
  assert.equal(read(join(dir, 'stopped')), 'x');
});

test('a stop request ends everything, killing what will not stop', async (t) => {
  const dir = folder(t);
  const stubborn = script(dir, 'stubborn', `process.on('SIGTERM', () => {});\nfs.writeFileSync('up', 'x');\nsetInterval(() => {}, 1000);`);
  const controller = new AbortController();
  const notes: string[] = [];
  const plan = { services: [], crew: stubborn };
  const running = runProcesses(plan, (message) => notes.push(message), controller.signal, 200);
  await until(() => existsSync(join(dir, 'up')));
  controller.abort();
  assert.equal(await running, 0);
  assert.match(notes.join('\n'), /was killed/);
});

test('the real PawMart and traffic stop by themselves when asked', async (t) => {
  const repoRoot = resolve(import.meta.dirname, '..');
  const options = { ...parseOptions([], repoRoot), dataDir: folder(t) };
  const env = { ...process.env, PORT: '0', PAWMART_URL: 'http://127.0.0.1:9' };
  const { services } = nightPlan(repoRoot, options, env);
  const controller = new AbortController();
  const notes: string[] = [];
  const crew = script(options.dataDir, 'idle', WAITS);
  const running = runProcesses({ services, crew }, (message) => notes.push(message), controller.signal);
  const trafficLog = join(options.dataDir, 'traffic.log');
  await until(() => read(join(options.dataDir, 'pawmart-console.log')).includes('PawMart on') && read(trafficLog) !== '');
  controller.abort();
  assert.equal(await running, 0);
  assert.deepEqual(notes, ['stopping on request']);
  assert.match(read(trafficLog), /"event":"stop"/);
});

const isAlive = (pid: number) => {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
};

test('children do not outlive a killed launcher', async (t) => {
  const dir = folder(t);
  const child = script(dir, 'child', `fs.writeFileSync('pid', String(process.pid));\nsetInterval(() => {}, 1000);`);
  const service = pathToFileURL(join(import.meta.dirname, 'service.ts')).href;
  const spec = JSON.stringify({ name: child.name, args: child.args, cwd: dir });
  const parent = script(dir, 'parent', `import { startService } from '${service}';\nstartService({ ...${spec}, env: process.env }, () => {});`);
  const launcher = spawn(process.execPath, parent.args, { cwd: dir, stdio: 'ignore' });
  await until(() => read(join(dir, 'pid')) !== '');
  const pid = Number(read(join(dir, 'pid')));
  launcher.kill('SIGKILL');
  await until(() => !isAlive(pid));
});

test('the run folder is only that of a night the crew wrote since the launcher began', (t) => {
  const dataDir = folder(t);
  const options = { dataDir, suffix: '-plug', short: true };
  assert.equal(runFolder(root, options, 0), undefined);
  writeFileSync(join(dataDir, 'night.json'), JSON.stringify({ date: '2026-01-01', lastSeenAt: '2026-01-01T00:00:00Z' }));
  assert.equal(runFolder(root, options, 0), join(root, 'runs', '2026-01-01-plug'));
  assert.equal(runFolder(root, options, Date.now()), undefined);
});

test('a night that ends gets its comic, and a failure to draw it is only noted', async (t) => {
  const repoRoot = folder(t);
  const options = { dataDir: folder(t), suffix: '', short: false };
  writeFileSync(join(options.dataDir, 'night.json'), JSON.stringify({ date: 'marker', lastSeenAt: '2026-01-01T00:00:00Z' }));
  const dir = join(repoRoot, 'runs', 'marker');
  mkdirSync(dir, { recursive: true });
  const notes: [string, boolean | undefined][] = [];
  const note = (message: string, trouble?: boolean) => void notes.push([message, trouble]);
  await morningComic(repoRoot, options, 0, note);
  assert.match(read(join(dir, 'morning.html')), /Drawn when the night ended/);
  rmSync(join(dir, 'morning.html'));
  mkdirSync(join(dir, 'morning.html'));
  await morningComic(repoRoot, options, 0, note);
  assert.deepEqual(notes.map(([, trouble]) => trouble), [undefined, true]);
});

test('the morning report lines repeat nothing read from the night record', (t) => {
  const repoRoot = folder(t);
  const options = { dataDir: folder(t), suffix: '', short: false };
  writeFileSync(join(options.dataDir, 'night.json'), JSON.stringify({ date: 'marker', lastSeenAt: '2026-01-01T00:00:00Z' }));
  const notes: string[] = [];
  const note = (message: string) => notes.push(message);
  morningReport(repoRoot, options, 0, note);
  mkdirSync(join(repoRoot, 'runs', 'marker'), { recursive: true });
  morningReport(repoRoot, options, 0, note);
  assert.ok(existsSync(join(repoRoot, 'runs', 'marker', 'morning.txt')));
  assert.equal(notes.length, 2);
  assert.doesNotMatch(notes.join('\n'), /marker/);
});
