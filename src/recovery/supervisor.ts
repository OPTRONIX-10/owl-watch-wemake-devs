/** Keeps the crew running: restarts it after an unexpected exit, with growing delays. */
import { spawn } from 'node:child_process';
import { systemClock, type Clock } from '../adapters/clock.ts';

export const MAX_RESTARTS = 10;
const FIRST_DELAY_MS = 1_000;
const MAX_DELAY_MS = 5 * 60 * 1000;
/** Set to `1` for a crew that replaces a crashed one, so that its start is not taken for a person's. */
export const RESTART_ENV = 'OWLWATCH_SUPERVISOR_RESTART';
/** A crew that ignores the request to stop for this long is killed. */
const STOP_LIMIT_MS = 60_000;

export type SuperviseOptions = {
  entry: string;
  args: string[];
  execArgv?: string[];
  /** Where the crew runs. Without one, where the supervisor does. */
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  note: (message: string) => void;
  stop: AbortSignal;
  clock?: Clock;
  onStart?: (pid: number) => void;
};

/** The IPC channel carries the request to stop, and its closing tells the crew the supervisor is gone. */
function runChild(options: SuperviseOptions, restart: boolean): Promise<number> {
  const { entry, args, execArgv = [], cwd, env = process.env, stop, onStart } = options;
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [...execArgv, entry, ...args], {
      cwd,
      env: { ...env, [RESTART_ENV]: restart ? '1' : '' },
      stdio: ['inherit', 'inherit', 'inherit', 'ipc'],
    });
    let limit: NodeJS.Timeout | undefined;
    const ask = () => {
      if (child.connected) child.send('stop', () => {});
      limit = setTimeout(() => child.kill('SIGKILL'), STOP_LIMIT_MS);
    };
    stop.addEventListener('abort', ask, { once: true });
    child.once('spawn', () => onStart?.(child.pid!));
    child.once('error', reject);
    child.once('exit', (code) => {
      clearTimeout(limit);
      stop.removeEventListener('abort', ask);
      resolve(code ?? 1);
    });
  });
}

/** The exit code for the supervisor: 0 after a clean stop, 2 when a restart cannot help, 1 when it gave up. */
export async function supervise(options: SuperviseOptions): Promise<number> {
  const { note, stop, clock = systemClock } = options;
  for (let restarts = 1; !stop.aborted; restarts += 1) {
    const code = await runChild(options, restarts > 1);
    if (code === 0 || stop.aborted) break;
    if (code === 2) return 2;
    if (restarts > MAX_RESTARTS) {
      note(`the crew ended with exit ${code} after ${MAX_RESTARTS} restarts: giving up`);
      return 1;
    }
    const delayMs = Math.min(FIRST_DELAY_MS * 2 ** (restarts - 1), MAX_DELAY_MS);
    note(`the crew ended unexpectedly with exit ${code}: restart ${restarts} of ${MAX_RESTARTS} in ${delayMs / 1000} s`);
    await clock.sleep(delayMs, stop);
  }
  return 0;
}
