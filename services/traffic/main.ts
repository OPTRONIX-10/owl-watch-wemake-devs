import { createLog } from '../pawmart/log.ts';
import { readConfig } from './config.ts';
import { seededRandom } from './random.ts';
import { runTraffic } from './run.ts';
import { stopSignal } from './stop.ts';
import { EVERYDAY_VISITS, OCCASIONAL_VISITS } from './visits.ts';

const config = readConfig(process.env);
const log = createLog(config.logFile);
const seed = Date.now();
const signal = stopSignal(process);

log({ event: 'start', seed, ...config });
console.log(`Sending traffic to ${config.baseUrl}, logging to ${config.logFile}. Ctrl+C stops.`);

await runTraffic({
  ...config,
  everyday: EVERYDAY_VISITS,
  occasional: OCCASIONAL_VISITS,
  random: seededRandom(seed),
  log,
  signal,
});

log({ event: 'stop', reason: String(signal.reason) });
