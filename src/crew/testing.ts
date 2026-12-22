/** A small repository and a crew of stand-ins around it, for the crew's tests. */
import { appendFileSync, cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { TestContext } from 'node:test';
import { pathToFileURL } from 'node:url';
import { OMEGA_HANDOFF_TOOL_NAME } from '@future-agi/omega-core';
import { fakeClock } from '../adapters/clock.ts';
import { standInGitHub, standInSonar, standInTirion, type Script } from '../adapters/standins.ts';
import type { TirionRequest, TirionResult } from '../adapters/tirion.ts';
import { patientTirion } from '../adapters/tirion-wait.ts';
import { createRunLog } from '../log/runlog.ts';
import { createBudget } from '../state/budget.ts';
import { createLedger } from '../state/ledger.ts';
import { openNight } from '../state/night.ts';
import { DEFAULT_TIMEOUTS, type CrewConfig } from './config.ts';
import type { Crew } from './context.ts';
import { git } from './worktree.ts';
import { runIncident } from './workflow.ts';
import { watch } from './watcher.ts';

const testFile = (name: string, body: string) =>
  `import assert from 'node:assert/strict';\nimport { test } from 'node:test';\nimport { total } from './price.ts';\ntest('${name}', () => ${body});\n`;

export const BUG = 'export const total = (count: number): number => count * 2 + 1;\n';
export const FIXED = 'export const total = (count: number): number => (count === 0 ? 0 : count * 2 + 1);\n';
export const REGRESSION = testFile('an empty cart costs nothing', 'assert.equal(total(0), 0)');
export const PASSING = testFile('a test that already passes', 'assert.equal(total(1), 3)');

export function put(dir: string, path: string, content: string): void {
  mkdirSync(dirname(join(dir, path)), { recursive: true });
  writeFileSync(join(dir, path), content);
}

export async function createRepo(dir: string): Promise<void> {
  const files: Record<string, string> = {
    'package.json': '{ "type": "module" }\n',
    'services/pawmart/price.ts': BUG,
    'services/pawmart/price.test.ts': PASSING,
    'services/traffic/visits.ts': 'export {};\n',
    'docs/PLANTED_BUGS.md': 'the answers\n',
    'docs/SPEC.md': 'the plan\n',
  };
  for (const [path, content] of Object.entries(files)) put(dir, path, content);
  await git(dir, 'init', '-b', 'main');
  await git(dir, 'config', 'user.name', 'Test');
  await git(dir, 'config', 'user.email', 'test@example.invalid');
  await git(dir, 'config', 'core.autocrlf', 'false');
  await git(dir, 'add', '-A');
  await git(dir, 'commit', '-m', 'start');
}

let template: Promise<string> | undefined;

/** Built once for each test file and copied, because every git command costs a process. */
export function templateRepo(): Promise<string> {
  template ??= (async () => {
    const dir = mkdtempSync(join(tmpdir(), 'owlwatch-template-'));
    process.on('exit', () => rmSync(dir, { recursive: true, force: true }));
    await createRepo(dir);
    return dir;
  })();
  return template;
}

export function triageReply(target = 'fixer'): Partial<TirionResult> {
  const note = { what: 'w', since: 's', impact: 'i', suspectedFile: 'price.ts', confidence: 'high', severity: 'low' };
  const call = { name: OMEGA_HANDOFF_TOOL_NAME, arguments: { agent: target, reason: 'small code bug' } };
  return { text: JSON.stringify({ content: note, toolCalls: [call] }) };
}

export type FixStep = 'reproduce' | 'fix' | 'gate';

export function stepOf({ prompt }: TirionRequest): FixStep {
  if (prompt.startsWith('Write one failing')) return 'reproduce';
  return prompt.startsWith('Now make') ? 'fix' : 'gate';
}

/** What a well-behaved Tirion does at each step. */
export function honestFix(request: TirionRequest, call: number): void {
  const step = stepOf(request);
  if (step === 'reproduce') put(request.cwd, 'services/pawmart/empty.test.ts', REGRESSION);
  else if (step === 'fix') put(request.cwd, 'services/pawmart/price.ts', FIXED);
  else appendFileSync(join(request.cwd, 'services/pawmart/price.ts'), `// attempt ${call}\n`);
}

export type Setup = { verdicts?: string[]; fix?: typeof honestFix; script?: Script; message?: string };

export async function setUp(t: TestContext, { verdicts = ['OK'], fix = honestFix, script, message }: Setup = {}) {
  const root = mkdtempSync(join(tmpdir(), 'owlwatch-crew-'));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
  const repoRoot = join(root, 'repo');
  cpSync(await templateRepo(), repoRoot, { recursive: true });
  const config: CrewConfig = {
    repoRoot,
    dataDir: join(root, 'data'),
    worktreesDir: join(root, 'trees'),
    logFile: join(root, 'service.log'),
    baseRef: 'main',
    ...DEFAULT_TIMEOUTS,
  };
  const clock = fakeClock();
  const tirion = standInTirion(
    script ??
      ((request, call) => {
        if (request.kind === 'think') return triageReply();
        fix(request, call);
        return {};
      }),
  );
  const github = standInGitHub();
  const log = createRunLog(join(root, 'runs'), openNight(config.dataDir));
  const crew: Crew = {
    config,
    log,
    clock,
    github,
    sonar: standInSonar(github, verdicts, ['services/pawmart/price.ts:1 S100 too clever']),
    ledger: createLedger(config.dataDir),
    budget: createBudget(config.dataDir, 'night'),
    tirion: patientTirion(tirion, clock, (note) => log.write({ agent: 'owlwatch', message: note })),
  };
  logError(config, message);
  return { crew, tirion, github, clock };
}

/** One new error, watched and worked through to the end. */
export async function night(t: TestContext, setup?: Setup) {
  const world = await setUp(t, setup);
  const [id] = watch(world.crew);
  await runIncident(world.crew, id!);
  return { ...world, id: id!, incident: world.crew.ledger.read(id!)! };
}

export function logError({ logFile, repoRoot }: CrewConfig, message = 'the total is wrong'): void {
  const stack = `TypeError: x\n    at total (${pathToFileURL(join(repoRoot, 'services/pawmart/price.ts'))}:1:1)`;
  const line = { level: 'error', time: new Date().toISOString(), type: 'TypeError', message, stack };
  appendFileSync(logFile, `${JSON.stringify(line)}\n`);
}
