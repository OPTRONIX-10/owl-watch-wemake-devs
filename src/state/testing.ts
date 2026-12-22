import { cpSync, existsSync, mkdtempSync, rmSync, symlinkSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { TestContext } from 'node:test';

const TRIES = 50;
const PAUSE_MS = 200;

/** A copy of this checkout, for processes that write data/ and runs/ beside their own scripts. */
export function checkoutCopy(t: TestContext): string {
  const source = resolve(import.meta.dirname, '../..');
  const root = mkdtempSync(join(tmpdir(), 'owlwatch-checkout-'));
  const modules = join(root, 'node_modules');
  t.after(() => {
    if (existsSync(modules)) unlinkSync(modules);
    removeFolder(root);
  });
  for (const name of ['src', 'scripts', 'package.json', 'sonar-project.properties']) {
    cpSync(join(source, name), join(root, name), { recursive: true });
  }
  symlinkSync(join(source, 'node_modules'), modules, 'junction');
  return root;
}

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
