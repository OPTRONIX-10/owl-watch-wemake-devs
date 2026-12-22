import { setTimeout as delay } from 'node:timers/promises';
import type { Log } from '../pawmart/log.ts';
import { pick, randomGap, type Random } from './random.ts';
import type { Send, Visit } from './visits.ts';

export type Traffic = {
  baseUrl: string;
  everyday: Visit[];
  occasional: Visit[];
  everydayGapMs: number;
  occasionalGapMs: number;
  random: Random;
  log: Log;
  signal: AbortSignal;
};

function sender(traffic: Traffic, visit: string): Send {
  return async (method, path, body) => {
    const response = await fetch(new URL(path, traffic.baseUrl), {
      method,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(10_000),
    });
    traffic.log({ event: 'request', visit, method, path, body, status: response.status });
    return { status: response.status, body: await response.json() };
  };
}

async function makeVisit(traffic: Traffic, visit: Visit): Promise<void> {
  try {
    await visit.run(sender(traffic, visit.name), traffic.random);
  } catch (error) {
    traffic.log({ event: 'visit-failed', visit: visit.name, message: String(error) });
  }
}

async function pause(ms: number, signal: AbortSignal): Promise<void> {
  try {
    await delay(ms, undefined, { signal });
  } catch (error) {
    if (!signal.aborted) throw error;
  }
}

/** Sends visits until the signal aborts. A visit already under way is allowed to finish. */
export async function runTraffic(traffic: Traffic): Promise<void> {
  const { random, signal } = traffic;
  const nextOccasional = () => Date.now() + randomGap(random, traffic.occasionalGapMs);
  let due = nextOccasional();
  while (!signal.aborted) {
    const isDue = Date.now() >= due;
    await makeVisit(traffic, pick(random, isDue ? traffic.occasional : traffic.everyday));
    if (isDue) due = nextOccasional();
    await pause(traffic.everydayGapMs * (0.5 + random()), signal);
  }
}
