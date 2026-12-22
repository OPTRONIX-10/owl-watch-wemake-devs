/** One incident at a time, while the watcher keeps watching. */
import type { Crew } from './context.ts';
import { watch } from './watcher.ts';
import { resumeIncident, runIncident } from './workflow.ts';

type Work = (crew: Crew, id: string) => Promise<void>;

export type NightOptions = {
  signal: AbortSignal;
  pollMs: number;
  /** Interrupted incidents, continued before any new one. */
  resume?: string[];
  work?: Work;
  resumeWork?: Work;
};

/** The oldest incident nobody has started. Interrupted ones are the reconciler's to resume. */
export function nextIncident(crew: Crew): string | undefined {
  const waiting = crew.ledger.list().filter((incident) => incident.status === 'open' && incident.attempts === 0);
  waiting.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  return waiting[0]?.id;
}

export async function runNight(crew: Crew, options: NightOptions): Promise<void> {
  const { signal, pollMs, work = runIncident, resumeWork = resumeIncident } = options;
  const interrupted = [...(options.resume ?? [])];
  async function watching(): Promise<void> {
    while (!signal.aborted) {
      watch(crew);
      await crew.clock.sleep(pollMs, signal);
    }
  }

  async function working(): Promise<void> {
    while (!signal.aborted) {
      const again = interrupted.shift();
      const id = again ?? nextIncident(crew);
      if (again) await resumeWork(crew, again);
      else if (id) await work(crew, id);
      else await crew.clock.sleep(pollMs, signal);
    }
  }

  await Promise.all([watching(), working()]);
}
