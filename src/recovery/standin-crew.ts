/** The crew of stand-ins as a process: node standin-crew.ts, run in the world's folder. Ends once every incident is done. */
import { isDone } from '../crew/context.ts';
import { createLedger } from '../state/ledger.ts';
import { runCrew } from './run-crew.ts';
import { stopSignal } from './signals.ts';
import { standInCrew, worldPaths } from './standin-world.ts';

const root = process.cwd();
const { data } = worldPaths(root);
const finish = new AbortController();
const ledger = createLedger(data);

setInterval(() => {
  const incidents = ledger.list();
  if (incidents.length > 0 && incidents.every(isDone)) finish.abort();
}, 100);

await runCrew({ dataDir: data, assemble: () => standInCrew(root), stop: stopSignal(), finish: finish.signal, pollMs: 50 });
process.exit(0);
