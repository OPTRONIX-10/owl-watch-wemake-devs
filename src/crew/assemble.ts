/** The crew of a real night: real clock, Tirion (TIRION_BIN), the gh CLI and SonarQube Cloud (SONAR_TOKEN). */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { systemClock } from '../adapters/clock.ts';
import { tirionEnv } from '../adapters/env.ts';
import { createGitHub } from '../adapters/github.ts';
import { patientGitHub, patientSonar } from '../adapters/retry.ts';
import { createSonar } from '../adapters/sonar.ts';
import { createRealTirion } from '../adapters/tirion-real.ts';
import { patientTirion } from '../adapters/tirion-wait.ts';
import { createRunLog } from '../log/runlog.ts';
import { createBudget } from '../state/budget.ts';
import { createLedger } from '../state/ledger.ts';
import { openNight } from '../state/night.ts';
import { crewConfig } from './config.ts';
import type { Crew } from './context.ts';

type Env = Record<string, string | undefined>;

function required(env: Env, name: string): string {
  const value = env[name];
  if (!value) throw new Error(`Set ${name}`);
  return value;
}

function projectKey(repoRoot: string): string {
  const properties = readFileSync(join(repoRoot, 'sonar-project.properties'), 'utf8');
  const key = /^sonar\.projectKey=(.+)$/m.exec(properties)?.[1]?.trim();
  if (!key) throw new Error('sonar-project.properties names no sonar.projectKey');
  return key;
}

export type AssembleOptions = { dataDir?: string; runSuffix?: string };

export function assembleCrew(repoRoot: string, env: Env = process.env, options: AssembleOptions = {}): Crew {
  const bin = required(env, 'TIRION_BIN');
  const token = required(env, 'SONAR_TOKEN');
  const config = crewConfig(repoRoot, env, options);
  const night = openNight(config.dataDir);
  const log = createRunLog(join(config.repoRoot, 'runs'), { ...night, date: `${night.date}${config.runSuffix}` });
  const patience = { clock: systemClock, note: (message: string) => log.write({ agent: 'owlwatch', message }) };
  const sonar = createSonar({ token, projectKey: projectKey(config.repoRoot) });
  const tirion = createRealTirion({ bin, dataDir: config.dataDir, env: tirionEnv(env) });
  return {
    config,
    log,
    clock: systemClock,
    ledger: createLedger(config.dataDir),
    budget: createBudget(config.dataDir, night.date),
    tirion: patientTirion(tirion, systemClock, patience.note),
    github: patientGitHub(createGitHub(config.repoRoot, config.baseRef), patience),
    sonar: patientSonar(sonar, patience),
  };
}
