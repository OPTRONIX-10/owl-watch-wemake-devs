/** npm run doctor: is everything a night needs in place? Secrets are never printed. */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statfsSync, existsSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, parse, resolve } from 'node:path';
import { tirionEnv } from '../src/adapters/env.ts';
import { exec, output, type Exec } from '../src/adapters/exec.ts';
import { createRealTirion } from '../src/adapters/tirion-real.ts';
import type { TirionResult } from '../src/adapters/tirion.ts';
import { crewConfig } from '../src/crew/config.ts';
import { plain } from '../src/report/plain.ts';

type Env = Record<string, string | undefined>;

export type DoctorDeps = {
  env: Env;
  repoRoot: string;
  dataDir: string;
  nodeVersion: string;
  run: Exec;
  fetch: typeof fetch;
  freeBytes(path: string): number;
  askTirion(bin: string, env: Env): Promise<TirionResult>;
};

export type Check = { name: string; ok: boolean; detail: string };

const MIN_FREE_BYTES = 2 * 1024 ** 3;
const PUSHERS = new Set(['ADMIN', 'MAINTAIN', 'WRITE']);

function need(env: Env, name: string): string {
  const value = env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

async function checkNode({ nodeVersion }: DoctorDeps): Promise<string> {
  const [major = 0, minor = 0] = nodeVersion.split('.').map(Number);
  if (major < 22 || (major === 22 && minor < 18)) throw new Error(`Node ${nodeVersion} is older than 22.18`);
  return `Node ${nodeVersion}`;
}

async function checkTirion({ env, run, repoRoot }: DoctorDeps): Promise<string> {
  const bin = need(env, 'TIRION_BIN');
  const isScript = /\.(?:ts|mjs|js)$/.test(bin);
  const [command, args] = isScript ? [process.execPath, [bin, '--version']] : [bin, ['--version']];
  return output(run, command, args, { cwd: repoRoot, env, timeoutMs: 60_000 });
}

/** One real question, asked the way the crew asks, is the only proof that the sign-in works. */
async function checkSignIn({ env, askTirion }: DoctorDeps): Promise<string> {
  const result = await askTirion(need(env, 'TIRION_BIN'), env);
  if (result.status === 'quota') return 'signed in, but the plan limit is reached: the crew will wait';
  if (result.status !== 'completed') throw new Error(`Tirion could not answer: ${result.status} (${result.detail})`);
  return 'Tirion answered a test question';
}

async function sonarGet(deps: DoctorDeps, path: string): Promise<unknown> {
  const response = await deps.fetch(`https://sonarcloud.io/api/${path}`, {
    headers: { Authorization: `Bearer ${need(deps.env, 'SONAR_TOKEN')}` },
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw new Error(`SonarQube answered ${response.status}`);
  return response.json();
}

async function checkSonar(deps: DoctorDeps): Promise<string> {
  const { valid } = (await sonarGet(deps, 'authentication/validate')) as { valid?: boolean };
  if (valid !== true) throw new Error('SONAR_TOKEN is not valid');
  const properties = readFileSync(join(deps.repoRoot, 'sonar-project.properties'), 'utf8');
  const key = /^sonar\.projectKey=(.+)$/m.exec(properties)?.[1]?.trim();
  if (!key) throw new Error('sonar-project.properties names no sonar.projectKey');
  await sonarGet(deps, `project_pull_requests/list?project=${encodeURIComponent(key)}`);
  return `the token is valid and can read ${key}`;
}

async function checkGitHub({ run, repoRoot, env }: DoctorDeps): Promise<string> {
  const options = { cwd: repoRoot, env: { ...env, GIT_TERMINAL_PROMPT: '0' }, timeoutMs: 60_000 };
  await output(run, 'gh', ['auth', 'status', '--active'], options);
  const permission = await output(run, 'gh', ['repo', 'view', '--json', 'viewerPermission', '-q', '.viewerPermission'], options);
  if (!PUSHERS.has(permission)) throw new Error(`gh is signed in but may not push (permission ${permission || 'none'})`);
  await output(run, 'git', ['push', '--dry-run', 'origin', 'HEAD:refs/heads/owlwatch/doctor-check'], options);
  return `gh is signed in with ${permission} and a dry-run push works`;
}

async function checkWorktrees({ repoRoot, env }: DoctorDeps): Promise<string> {
  const { worktreesDir } = crewConfig(repoRoot, env);
  mkdirSync(worktreesDir, { recursive: true });
  const probe = join(worktreesDir, `.doctor-${process.pid}`);
  writeFileSync(probe, '');
  rmSync(probe);
  return `${worktreesDir} is outside the checkout and writable`;
}

function existing(path: string): string {
  let current = resolve(path);
  while (!existsSync(current) && dirname(current) !== current) current = dirname(current);
  return current;
}

async function checkDisk({ repoRoot, dataDir, env, freeBytes }: DoctorDeps): Promise<string> {
  const used = [repoRoot, dataDir, env.OWLWATCH_WORKTREES, env.OWLWATCH_TEMP || tmpdir(), env.TIRION_HOME];
  const drives = new Map(used.filter((path) => path !== undefined && path !== '').map((path) => [parse(resolve(path!)).root, path!]));
  const found = [...drives].map(([drive, path]) => ({ drive, free: freeBytes(existing(path)) }));
  const report = found.map(({ drive, free }) => `${drive} ${(free / 1024 ** 3).toFixed(1)} GB`).join(', ');
  if (found.some(({ free }) => free < MIN_FREE_BYTES)) throw new Error(`less than 2 GB free: ${report}`);
  return `free: ${report}`;
}

/** Run logs not yet committed do not change the code, so they do not count against a clean checkout. */
async function checkCheckout({ run, repoRoot, env }: DoctorDeps): Promise<string> {
  const options = { cwd: repoRoot, env: { ...env, GIT_TERMINAL_PROMPT: '0' }, timeoutMs: 60_000 };
  const status = await output(run, 'git', ['status', '--porcelain', '--untracked-files=all'], options);
  const dirty = status.split('\n').filter((line) => line !== '' && !line.startsWith('?? runs/'));
  if (dirty.length > 0) throw new Error(`the checkout has ${dirty.length} uncommitted change(s)`);
  await output(run, 'git', ['fetch', '--quiet', 'origin', 'main'], options);
  const head = await output(run, 'git', ['rev-parse', 'HEAD'], options);
  const main = await output(run, 'git', ['rev-parse', 'origin/main'], options);
  if (head !== main) throw new Error(`HEAD ${head.slice(0, 7)} is not origin/main ${main.slice(0, 7)}`);
  return `clean (run logs aside) and equal to origin/main at ${head.slice(0, 7)}`;
}

const CHECKS: [string, (deps: DoctorDeps) => Promise<string>][] = [
  ['Node', checkNode],
  ['Tirion runs', checkTirion],
  ['Tirion sign-in', checkSignIn],
  ['SonarQube', checkSonar],
  ['GitHub', checkGitHub],
  ['Worktrees folder', checkWorktrees],
  ['Disk space', checkDisk],
  ['Checkout', checkCheckout],
];

/** Removes the values of secret-looking variables, whatever shape they have. */
function scrub(text: string, env: Env): string {
  const secrets = Object.entries(env).filter(([key]) => /token|key|secret|password/i.test(key));
  return secrets.reduce((result, [, value]) => (value && value.length >= 8 ? result.replaceAll(value, '[secret]') : result), text);
}

export async function runDoctor(deps: DoctorDeps): Promise<Check[]> {
  const checks: Check[] = [];
  for (const [name, check] of CHECKS) {
    let ok = true;
    let detail: string;
    try {
      detail = await check(deps);
    } catch (error) {
      ok = false;
      detail = (error as Error).message;
    }
    checks.push({ name, ok, detail: plain(scrub(detail, deps.env)) });
  }
  return checks;
}

async function askRealTirion(bin: string, env: Env): Promise<TirionResult> {
  const dir = mkdtempSync(join(tmpdir(), 'owlwatch-doctor-'));
  try {
    const tirion = createRealTirion({ bin, dataDir: dir, env: tirionEnv(env) });
    return await tirion.run({ kind: 'think', prompt: 'Reply with the single word ready.', cwd: dir, timeoutMs: 180_000 });
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  }
}

function freeBytes(path: string): number {
  const { bavail, bsize } = statfsSync(path);
  return bavail * bsize;
}

export function realDeps(repoRoot: string, dataDir: string, env: Env = process.env): DoctorDeps {
  return {
    env,
    repoRoot,
    dataDir,
    nodeVersion: process.versions.node,
    run: exec,
    fetch,
    freeBytes,
    askTirion: askRealTirion,
  };
}

/** Prints every check and says whether all passed. */
export async function doctor(deps: DoctorDeps, print: (line: string) => void = console.log): Promise<boolean> {
  print('Checking what the night needs (asking Tirion takes about a minute)...');
  const checks = await runDoctor(deps);
  for (const { name, ok, detail } of checks) print(`${ok ? 'ok  ' : 'FAIL'} ${name}: ${detail}`);
  return checks.every((check) => check.ok);
}

if (resolve(process.argv[1] ?? '') === import.meta.filename) {
  const repoRoot = resolve(import.meta.dirname, '..');
  process.exitCode = (await doctor(realDeps(repoRoot, join(repoRoot, 'data')))) ? 0 : 1;
}
