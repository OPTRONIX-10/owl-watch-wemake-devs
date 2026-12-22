/** Stopping a Tirion that outlived the crew, with everything it started. */
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import type { ProcessRef } from '../state/ledger.ts';
import { isSameProcess, type ProcessProbe } from '../state/process.ts';

const WAIT_STEP_MS = 100;
const WAIT_STEPS = 100;

function quietly(action: () => unknown): void {
  try {
    action();
  } catch {
    // It may be gone already; the caller checks.
  }
}

function groupOf(pid: number): number {
  return Number(execFileSync('/bin/ps', ['-o', 'pgid=', '-p', String(pid)], { encoding: 'utf8' }).trim());
}

/** Windows: the process tree. Elsewhere: its process group, unless that is our own. */
function killTree(pid: number): void {
  if (process.platform === 'win32') {
    const taskkill = join(process.env.SystemRoot ?? String.raw`C:\Windows`, 'System32', 'taskkill.exe');
    quietly(() => execFileSync(taskkill, ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' }));
    return;
  }
  quietly(() => {
    const group = groupOf(pid);
    process.kill(group === groupOf(process.pid) ? pid : -group, 'SIGKILL');
  });
}

export type Stopped = 'stopped' | 'gone' | 'survived';

/**
 * Stops the process only if pid and start time both match, and returns once it is gone. Synchronous,
 * so that nothing else in this process runs in between.
 */
export function stopProcess(saved: ProcessRef, probe: ProcessProbe): Stopped {
  if (!isSameProcess(saved, probe)) return 'gone';
  killTree(saved.pid);
  const pause = new Int32Array(new SharedArrayBuffer(4));
  for (let step = 0; step < WAIT_STEPS; step += 1) {
    if (!probe.isAlive(saved.pid)) return 'stopped';
    Atomics.wait(pause, 0, 0, WAIT_STEP_MS);
  }
  return isSameProcess(saved, probe) ? 'survived' : 'stopped';
}
