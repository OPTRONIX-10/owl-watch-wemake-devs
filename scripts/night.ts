/**
 * npm run night [-- --hours <n> --run-suffix <text>]
 * Checks what is needed, then runs PawMart, traffic and the crew's supervisor, and writes the report.
 */
import { appendFileSync, existsSync, mkdirSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { createRunLog } from '../src/log/runlog.ts';
import { parseOptions as parseCrewOptions } from '../src/recovery/options.ts';
import { realCaptioner, writeComic } from '../src/report/comic/write.ts';
import type { Captioner } from '../src/report/comic/captions.ts';
import { writeReport } from '../src/report/write.ts';
import { readJson } from '../src/state/atomic.ts';
import { createBudget } from '../src/state/budget.ts';
import type { NightRecord } from '../src/state/night.ts';
import { doctor, realDeps } from './doctor.ts';
import { startService, type Note, type ServiceSpec } from './service.ts';

type Env = Record<string, string | undefined>;

export type NightOptions = { hours?: string; dataDir: string; suffix: string; short: boolean };

const SHORT = { suffix: '-plug', bugGapMinutes: '2' };
const VALUE_FLAGS = new Set(['--hours', '--run-suffix']);

/** Parsed by hand because a suffix such as `-plug` starts with a dash. Takes `--flag value` and `--flag=value`. */
function readFlags(argv: string[]): { values: Map<string, string>; short: boolean } {
  const values = new Map<string, string>();
  let short = false;
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index]!;
    if (argument === '--short') {
      short = true;
      continue;
    }
    const equals = argument.indexOf('=');
    const flag = equals < 0 ? argument : argument.slice(0, equals);
    const value = equals < 0 ? argv[++index] : argument.slice(equals + 1);
    if (!VALUE_FLAGS.has(flag) || value === undefined) throw new Error(`Unknown or incomplete option: ${argument}`);
    values.set(flag, value);
  }
  return { values, short };
}

/** The crew's own parser decides what is allowed and where the data goes, so the two cannot disagree. */
export function parseOptions(argv: string[], repoRoot: string): NightOptions {
  const { values, short } = readFlags(argv);
  if (short && !values.has('--run-suffix')) values.set('--run-suffix', SHORT.suffix);
  const crewFlags = [...values].map(([flag, value]) => `${flag}=${value}`);
  const { dataDir, runSuffix } = parseCrewOptions(crewFlags, repoRoot);
  return { hours: values.get('--hours'), dataDir, suffix: runSuffix, short };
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

export function crewArgs({ hours, suffix }: NightOptions, script: string): string[] {
  return [script, ...(hours ? ['--hours', hours] : []), ...(suffix ? [`--run-suffix=${suffix}`] : [])];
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

/** The path of a run folder comes from the crew's night record, so these lines do not repeat it. */
export function morningReport(repoRoot: string, options: NightOptions, since: number, note: Note): void {
  const dir = runFolder(repoRoot, options, since);
  if (!dir || !existsSync(dir)) return note('no report: the crew wrote no run folder under runs/', true);
  writeReport(dir, options.dataDir);
  note("morning report written: morning.txt in tonight's folder under runs/");
}

/** After the text report. A comic that cannot be drawn is noted and does not change how the night ended. */
export async function morningComic(
  repoRoot: string,
  options: NightOptions,
  since: number,
  note: Note,
  captioner?: Captioner,
): Promise<void> {
  const dir = runFolder(repoRoot, options, since);
  if (!dir || !existsSync(dir)) return;
  try {
    await writeComic({ runDir: dir, dataDir: options.dataDir, after: false, captioner });
    note("morning comic written: morning.html in tonight's folder under runs/");
  } catch {
    note('the morning comic could not be written; morning.txt has the report', true);
  }
}

/** The comic's one model call comes out of the night's budget of thinking calls. */
function nightCaptioner({ dataDir }: NightOptions): Captioner | undefined {
  const night = readJson<NightRecord>(join(dataDir, 'night.json'));
  if (!night) return undefined;
  return realCaptioner(process.env, () => createBudget(dataDir, night.date).take('thinkingCalls', 'comic'));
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
  morningReport(repoRoot, options, since, note);
  await morningComic(repoRoot, options, since, note, nightCaptioner(options));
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
