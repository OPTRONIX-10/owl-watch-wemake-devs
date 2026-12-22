/** One process of the night: started on a leash, restarted if asked to, stopped cleanly. */
import { spawn, type ChildProcess } from 'node:child_process';
import { closeSync, openSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { killTree } from './kill-tree.ts';

const LEASH = pathToFileURL(join(import.meta.dirname, 'leash.ts')).href;
const STEADY_MS = 60_000;
const MAX_DELAY_MS = 60_000;
export const STOP_GRACE_MS = 15_000;

export type ServiceSpec = {
  name: string;
  /** The script and its arguments, run by this Node. */
  args: string[];
  cwd: string;
  env: Record<string, string | undefined>;
  /** Where its console output goes. Without one it shares the launcher's console. */
  outputFile?: string;
};

export type Note = (message: string, trouble?: boolean) => void;

export type Service = {
  /** Settles with the exit code once the process has ended and will not be started again. */
  done: Promise<number>;
  pid(): number | undefined;
  stop(graceMs?: number): Promise<void>;
};

function launch({ args, cwd, env, outputFile }: ServiceSpec): ChildProcess {
  const out = outputFile === undefined ? 'inherit' : openSync(outputFile, 'a');
  try {
    return spawn(process.execPath, ['--import', LEASH, ...args], { cwd, env, stdio: ['ignore', out, out, 'ipc'] });
  } finally {
    if (typeof out === 'number') closeSync(out);
  }
}

function exitOf(child: ChildProcess): Promise<number> {
  return new Promise((resolve) => {
    child.once('exit', (code) => resolve(code ?? 1));
    child.on('error', () => {
      if (child.pid === undefined) resolve(1);
    });
  });
}

export function startService(spec: ServiceSpec, note: Note, { restart = false, firstDelayMs = 1000 } = {}): Service {
  let child: ChildProcess;
  let exited: Promise<number>;
  let stopping = false;
  let timer: NodeJS.Timeout | undefined;
  let delayMs = firstDelayMs;
  let finish: (code: number) => void = () => {};
  const done = new Promise<number>((resolve) => {
    finish = resolve;
  });

  function start(): void {
    const startedAt = Date.now();
    child = launch(spec);
    exited = exitOf(child);
    void exited.then((code) => ended(code, Date.now() - startedAt));
  }

  function ended(code: number, ranMs: number): void {
    if (stopping || !restart) return finish(code);
    if (ranMs >= STEADY_MS) delayMs = firstDelayMs;
    note(`${spec.name} died with exit code ${code}; restarting it in ${delayMs / 1000} s`, true);
    timer = setTimeout(start, delayMs);
    delayMs = Math.min(delayMs * 2, MAX_DELAY_MS);
  }

  async function stop(graceMs = STOP_GRACE_MS): Promise<void> {
    stopping = true;
    clearTimeout(timer);
    const running = child.exitCode === null && child.signalCode === null && child.pid !== undefined;
    if (!running) return finish(child.exitCode ?? 1);
    // A send that fails means the process is on its way out already.
    if (child.connected) child.send('owlwatch:stop', () => {});
    const force = setTimeout(() => {
      note(`${spec.name} did not stop in ${graceMs / 1000} s, so it was killed`, true);
      killTree(child.pid!);
    }, graceMs);
    await exited;
    clearTimeout(force);
  }

  start();
  return { done, stop, pid: () => child.pid };
}
