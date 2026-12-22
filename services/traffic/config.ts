export type Config = {
  baseUrl: string;
  logFile: string;
  everydayGapMs: number;
  occasionalGapMs: number;
};

function positive(env: NodeJS.ProcessEnv, name: string, fallback: number): number {
  const value = Number(env[name] || fallback);
  if (!Number.isFinite(value) || value <= 0) throw new Error(`${name} must be a number above zero`);
  return value;
}

export function readConfig(env: NodeJS.ProcessEnv): Config {
  return {
    baseUrl: env.PAWMART_URL || 'http://127.0.0.1:3000',
    logFile: env.TRAFFIC_LOG_FILE || 'data/traffic.log',
    everydayGapMs: positive(env, 'TRAFFIC_GOOD_GAP_SECONDS', 5) * 1000,
    occasionalGapMs: positive(env, 'TRAFFIC_OCCASIONAL_GAP_MINUTES', 45) * 60_000,
  };
}
