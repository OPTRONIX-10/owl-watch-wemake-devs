import { join } from 'node:path';
import { readJson, writeJson } from './atomic.ts';

/** A restart this soon after the last sign of life belongs to the same night. Nights are further apart. */
const MAX_GAP_MS = 10 * 60 * 60 * 1000;
/** A process left running into the next evening starts a new night. */
const MAX_NIGHT_MS = 20 * 60 * 60 * 1000;

export type NightRecord = { date: string; startedAt: string; lastSeenAt: string };

export type Night = {
  /** The local date the night started on: its folder under runs/ and the key of its budget. */
  date: string;
  resumed: boolean;
  touch(): void;
};

function localDate(time: Date): string {
  const two = (value: number) => String(value).padStart(2, '0');
  return `${time.getFullYear()}-${two(time.getMonth() + 1)}-${two(time.getDate())}`;
}

export function resolveNight(saved: NightRecord | undefined, now: Date): NightRecord & { resumed: boolean } {
  const at = now.toISOString();
  const resumed =
    saved !== undefined &&
    now.getTime() - Date.parse(saved.lastSeenAt) < MAX_GAP_MS &&
    now.getTime() - Date.parse(saved.startedAt) < MAX_NIGHT_MS;
  if (resumed) return { ...saved, lastSeenAt: at, resumed };
  return { date: localDate(now), startedAt: at, lastSeenAt: at, resumed };
}

/** Real clock only: there is deliberately no way to pass a time in. */
export function openNight(dataDir: string): Night {
  const file = join(dataDir, 'night.json');
  const { resumed, ...record } = resolveNight(readJson<NightRecord>(file), new Date());
  writeJson(file, record);
  return {
    date: record.date,
    resumed,
    touch: () => writeJson(file, { ...record, lastSeenAt: new Date().toISOString() }),
  };
}
