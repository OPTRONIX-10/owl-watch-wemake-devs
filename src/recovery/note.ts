/** The supervisor's lines, in the run log of the crew's night. */
import { join } from 'node:path';
import { createRunLog } from '../log/runlog.ts';
import { readJson } from '../state/atomic.ts';
import { resolveNight, type NightRecord } from '../state/night.ts';

export type NoteTarget = { runsDir: string; dataDir: string; runSuffix: string };

/** The night record is the crew's: it is read and not written. */
export function supervisorNote({ runsDir, dataDir, runSuffix }: NoteTarget): (message: string) => void {
  return (message) => {
    const { date } = resolveNight(readJson<NightRecord>(join(dataDir, 'night.json')), new Date());
    const night = { date: `${date}${runSuffix}`, resumed: false, touch: () => {} };
    createRunLog(runsDir, night).write({ agent: 'supervisor', kind: 'recovery', message });
    console.log(message);
  };
}
