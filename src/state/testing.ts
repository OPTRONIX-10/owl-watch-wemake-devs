import { rmSync } from 'node:fs';

const TRIES = 50;
const PAUSE_MS = 200;

/**
 * Removes a test's folder. Windows refuses while a process that just ended still holds it, and
 * rmSync's own maxRetries does not cover that error, so this waits and tries again.
 */
export function removeFolder(dir: string): void {
  for (let attempt = 1; attempt < TRIES; attempt += 1) {
    try {
      rmSync(dir, { recursive: true, force: true });
      return;
    } catch {
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, PAUSE_MS);
    }
  }
  rmSync(dir, { recursive: true, force: true });
}
