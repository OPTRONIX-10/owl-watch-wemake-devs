/** One run of the crew: lock, reconcile, work the night, stop cleanly. */
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import type { Crew } from '../crew/context.ts';
import { runNight } from '../crew/queue.ts';
import { readJson, writeJson } from '../state/atomic.ts';
import { acquireLock, type Lock } from '../state/lock.ts';
import { reconcile, stopRecordedTirion } from './reconcile.ts';
import { RESTART_ENV } from './supervisor.ts';

const GRACE_MS = 20 * 60 * 1000;
const POLL_MS = 5_000;

export type RunOptions = {
  dataDir: string;
  /** Called once the lock is held, because building a crew writes state. */
  assemble: () => Crew;
  /** Stop at once: the interrupted step is checked and resumed by the next run. */
  stop: AbortSignal;
  /** Take no new incident and stop at the next checkpoint, as at the end of the hours. */
  finish?: AbortSignal;
  hours?: number;
  graceMs?: number;
  pollMs?: number;
};

function whenAborted(signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.resolve();
  return new Promise((resolve) => signal.addEventListener('abort', () => resolve(), { once: true }));
}

const STALE_MS = 10 * 60 * 60 * 1000;

const hoursFile = (dataDir: string) => join(dataDir, 'hours.json');

/**
 * When the hours end. Saved until a clean stop, so that a restart after a crash gets only what was left.
 */
function endTime(dataDir: string, hours: number): number {
  const saved = readJson<{ endsAt: number }>(hoursFile(dataDir));
  const current = saved !== undefined && Date.now() < saved.endsAt + STALE_MS;
  const endsAt = current ? saved.endsAt : Date.now() + hours * 3_600_000;
  writeJson(hoursFile(dataDir), { endsAt });
  return endsAt;
}

/** Resolves with the reason once the night is over, one way or another. */
function ending(crew: Crew, options: RunOptions): { done: Promise<string>; dispose(): void } {
  const { stop, finish, hours, graceMs = GRACE_MS, pollMs = POLL_MS } = options;
  const last = new AbortController();
  const timers: NodeJS.Timeout[] = [];
  let outOfGrace: (why: string) => void = () => {};
  const graceOver = new Promise<string>((resolve) => (outOfGrace = resolve));
  let park: (why: string) => void = () => {};
  const parked = new Promise<string>((resolve) => (park = resolve));

  function windDown(why: string): void {
    if (last.signal.aborted) return;
    crew.log.write({ agent: 'owlwatch', message: `${why}: taking no new incidents` });
    timers.push(setTimeout(() => outOfGrace('the grace period ran out before a checkpoint'), graceMs));
    last.abort();
  }

  if (hours !== undefined) {
    const leftMs = Math.max(0, endTime(options.dataDir, hours) - Date.now());
    timers.push(setTimeout(() => windDown(`the ${hours} hour(s) are over`), leftMs));
  }
  if (finish) void whenAborted(finish).then(() => windDown('asked to finish'));
  crew.afterCheckpoint = async () => {
    if (!last.signal.aborted) return;
    park('reached a checkpoint');
    await new Promise(() => {});
  };

  async function work(): Promise<string> {
    const resume = await reconcile(crew);
    await runNight(crew, { signal: last.signal, pollMs, resume });
    return 'the work is done';
  }

  const stopped = whenAborted(stop).then(() => 'asked to stop');
  return {
    done: Promise.race([stopped, parked, graceOver, work()]),
    dispose() {
      for (const timer of timers) clearTimeout(timer);
      last.abort();
    },
  };
}

async function runLocked(crew: Crew, lock: Lock, options: RunOptions): Promise<void> {
  const stopHeartbeat = crew.log.startHeartbeat();
  const restarted = process.env[RESTART_ENV] === '1';
  const message = `${restarted ? 'restarted by the supervisor' : 'started'} as process ${process.pid}`;
  const data = restarted ? { restart: true } : { manual: true };
  crew.log.write({ agent: 'owlwatch', kind: 'start', message, data });
  if (lock.tookOver) {
    const message = 'took over the lock of a run that did not stop cleanly';
    crew.log.write({ agent: 'owlwatch', kind: 'recovery', message });
  }
  const night = ending(crew, options);
  try {
    const why = await night.done;
    rmSync(hoursFile(options.dataDir), { force: true });
    crew.log.write({ agent: 'owlwatch', kind: 'stop', message: `stopped cleanly: ${why}` });
  } finally {
    night.dispose();
    stopHeartbeat();
    stopRecordedTirion(crew);
  }
}

export async function runCrew(options: RunOptions): Promise<void> {
  const lock = acquireLock(join(options.dataDir, 'lock.json'));
  try {
    await runLocked(options.assemble(), lock, options);
  } finally {
    lock.release();
  }
}
