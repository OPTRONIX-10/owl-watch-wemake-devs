/** One incident at a time, while the watcher keeps watching. */
import type { Crew } from './context.ts';
import { watch } from './watcher.ts';
import { runIncident } from './workflow.ts';

export type NightOptions = { signal: AbortSignal; pollMs: number; work?: (crew: Crew, id: string) => Promise<void> };

/** The oldest incident nobody has started. Interrupted ones are the reconciler's to resume. */
export function nextIncident(crew: Crew): string | undefined {
  const waiting = crew.ledger.list().filter((incident) => incident.status === 'open' && incident.attempts === 0);
  waiting.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  return waiting[0]?.id;
}

export async function runNight(crew: Crew, { signal, pollMs, work = runIncident }: NightOptions): Promise<void> {
  async function watching(): Promise<void> {
    while (!signal.aborted) {
      watch(crew);
      await crew.clock.sleep(pollMs, signal);
    }
  }

  async function working(): Promise<void> {
    while (!signal.aborted) {
      const id = nextIncident(crew);
      if (id) await work(crew, id);
      else await crew.clock.sleep(pollMs, signal);
    }
  }

  await Promise.all([watching(), working()]);
}
