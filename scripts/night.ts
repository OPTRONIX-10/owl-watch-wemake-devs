/**
 * npm run night [-- --hours <n> --data <dir> --run-suffix <text>]
 * Checks what is needed, then runs PawMart, traffic and the crew's supervisor, and writes the report.
 */
import { appendFileSync, existsSync, mkdirSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { createRunLog } from '../src/log/runlog.ts';
import { writeReport } from '../src/report/write.ts';
import { readJson } from '../src/state/atomic.ts';
import type { NightRecord } from '../src/state/night.ts';
import { doctor, realDeps } from './doctor.ts';
import { startService, type Note, type ServiceSpec } from './service.ts';

type Env = Record<string, string | undefined>;

export type NightOptions = { hours?: string; dataDir: string; suffix: string; short: boolean };

const SHORT = { dataDir: 'data/short', suffix: '-plug', bugGapMinutes: '2' };
const VALUE_FLAGS = new Set(['--hours', '--data', '--run-suffix']);

/** Parsed by hand because a suffix such as `-plug` starts with a dash. */
export function parseOptions(argv: string[], repoRoot: string): NightOptions {
  const values = new Map<string, string>();
  let short = false;
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index]!;
    if (flag === '--short') short = true;
    else if (VALUE_FLAGS.has(flag) && argv[index + 1] !== undefined) values.set(flag, argv[++index]!);
    else throw new Error(`Unknown or incomplete option: ${flag}`);
  }
  const hours = values.get('--hours');
  if (hours !== undefined && !(Number(hours) > 0)) throw new Error('--hours must be a number above zero');
  const suffix = values.get('--run-suffix') ?? (short ? SHORT.suffix : '');
  if (!/^[\w-]*$/.test(suffix)) throw new Error('--run-suffix may hold letters, digits, - and _ only');
  const dataDir = resolve(repoRoot, values.get('--data') ?? (short ? SHORT.dataDir : 'data'));
  return { hours, dataDir, suffix, short };
}

/** Every child gets the same folders; only the crew gets the tokens. */
export function childEnvs(options: NightOptions, source: Env): { service: Env; crew: Env } {
  const crew: Env = {
    ...source,
    PAWMART_LOG_FILE: join(options.dataDir, 'pawmart.log'),
    TRAFFIC_LOG_FILE: join(options.dataDir, 'traffic.log'),
    OWLWATCH_LAUNCHER_LOG: join(options.dataDir, 'launcher.log'),
    ...(options.short && { TRAFFIC_OCCASIONAL_GAP_MINUTES: SHORT.bugGapMinutes }),
    ...(source.OWLWATCH_TEMP && { TEMP: source.OWLWATCH_TEMP, TMP: source.OWLWATCH_TEMP }),
  };
  const secret = ['SONAR_TOKEN', 'GH_TOKEN', 'GITHUB_TOKEN', source.OWLWATCH_PROVIDER_KEY_VAR];
  const service = Object.fromEntries(Object.entries(crew).filter(([name]) => !secret.includes(name)));
  return { service, crew };
}

export function crewArgs({ hours, dataDir, suffix }: NightOptions, script: string): string[] {
  return [script, ...(hours ? ['--hours', hours] : []), '--data', dataDir, ...(suffix ? ['--run-suffix', suffix] : [])];
}

/** The run folder of the night the crew opened, or undefined if it has not written one since `since`. */
export function runFolder(repoRoot: string, { dataDir, suffix }: NightOptions, since: number): string | undefined {
  const night = readJson<NightRecord>(join(dataDir, 'night.json'));
  if (!night || Date.parse(night.lastSeenAt) < since) return undefined;
  return join(repoRoot, 'runs', `${night.date}${suffix}`);
}

/** To the console and the launcher's log, and to the run log once the crew has opened one. */
function launcherNote(repoRoot: string, options: NightOptions, since: number): Note {
  return (message, trouble = false) => {
    console.log(`[night] ${message}`);
    appendFileSync(join(options.dataDir, 'launcher.log'), `${new Date().toISOString()} ${message}\n`);
    const dir = runFolder(repoRoot, options, since);
    if (!dir) return;
    // Not the crew's night record: the launcher's lines must not count as the crew being alive.
    const night = { date: basename(dir), resumed: true, touch: () => {} };
    createRunLog(join(repoRoot, 'runs'), night).write({ agent: 'launcher', message, data: { trouble } });
  };
}

export type Plan = { services: ServiceSpec[]; crew: ServiceSpec };

/** Runs until the crew ends or `stop` aborts. Services are restarted; the crew is the supervisor's job. */
export async function runProcesses(plan: Plan, note: Note, stop: AbortSignal, graceMs?: number): Promise<number> {
  const services = plan.services.map((spec) => startService(spec, note, { restart: true }));
  const crew = startService(plan.crew, note);
  const stopped = new Promise<undefined>((done) => stop.addEventListener('abort', () => done(undefined), { once: true }));
  const code = stop.aborted ? undefined : await Promise.race([crew.done, stopped]);
  if (code === undefined) note('stopping on request');
  else note(`the crew ended with exit code ${code}`, code !== 0);
  await crew.stop(graceMs);
  for (const service of services.toReversed()) await service.stop(graceMs);
  return code ?? 0;
}

export function nightPlan(repoRoot: string, options: NightOptions, env: Env): Plan {
  const envs = childEnvs(options, env);
  const service = (name: string): ServiceSpec => ({
    name,
    args: [join(repoRoot, 'services', name, 'main.ts')],
    cwd: repoRoot,
    env: envs.service,
    outputFile: join(options.dataDir, `${name}-console.log`),
  });
  const script = join(repoRoot, 'scripts', 'supervise.ts');
  return {
    services: [service('pawmart'), service('traffic')],
    crew: { name: 'the crew', args: crewArgs(options, script), cwd: repoRoot, env: envs.crew },
  };
}

function banner({ hours, dataDir, suffix, short }: NightOptions): string {
  return [
    '',
    'Owlwatch night shift. Real clock. PawMart is a sample app with planted bugs.',
    `  data ${dataDir}${suffix && `, run suffix ${suffix}`}${hours ? `, ${hours} hours` : ''}${short ? ', short demo pace' : ''}`,
    '  Ctrl+C stops everything.',
    '',
  ].join('\n');
}

/** Ctrl+C reaches every process on the console; the launcher makes sure they all end. */
function stopOnSignals(): AbortSignal {
  const controller = new AbortController();
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK'] as const) process.on(signal, () => controller.abort());
  return controller.signal;
}

async function main(repoRoot: string): Promise<number> {
  const options = parseOptions(process.argv.slice(2), repoRoot);
  const temp = process.env.OWLWATCH_TEMP;
  if (temp) {
    mkdirSync(temp, { recursive: true });
    Object.assign(process.env, { TEMP: temp, TMP: temp });
  }
  if (!existsSync(join(repoRoot, 'scripts', 'supervise.ts'))) throw new Error('scripts/supervise.ts is not in this checkout');
  if (!(await doctor(realDeps(repoRoot, options.dataDir)))) return 1;
  mkdirSync(options.dataDir, { recursive: true });
  const since = Date.now();
  const note = launcherNote(repoRoot, options, since);
  console.log(banner(options));
  const code = await runProcesses(nightPlan(repoRoot, options, process.env), note, stopOnSignals());
  const dir = runFolder(repoRoot, options, since);
  if (dir && existsSync(dir)) note(`morning report: ${writeReport(dir, options.dataDir)}`);
  else note(`no report: the crew wrote no run folder${dir ? ` at ${dir}` : ''}`, true);
  return code;
}

if (resolve(process.argv[1] ?? '') === import.meta.filename) {
  try {
    process.exitCode = await main(resolve(import.meta.dirname, '..'));
  } catch (error) {
    console.error(`[night] ${(error as Error).message}`);
    process.exitCode = 1;
  }
}
