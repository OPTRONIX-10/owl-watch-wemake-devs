import { randomBytes } from 'node:crypto';
import { closeSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

const RETRY_DELAYS_MS = [10, 20, 50, 100, 200];
const TRANSIENT = new Set(['EPERM', 'EBUSY', 'EACCES']);

export type Rename = (from: string, to: string) => void;

export function errorCode(error: unknown): string | undefined {
  return error instanceof Error ? (error as NodeJS.ErrnoException).code : undefined;
}

function sleepSync(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/** Windows refuses a rename while a virus scanner or reader holds the target, so try a few times. */
function renameWithRetry(from: string, to: string, rename: Rename): void {
  for (const delayMs of RETRY_DELAYS_MS) {
    try {
      rename(from, to);
      return;
    } catch (error) {
      if (!TRANSIENT.has(errorCode(error) ?? '')) throw error;
      sleepSync(delayMs);
    }
  }
  rename(from, to);
}

/** Writes a new temp file in the target's folder and flushes it to disk. Returns its path. */
export function writeTemp(path: string, data: string): string {
  mkdirSync(dirname(path), { recursive: true });
  const temp = `${path}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
  const fd = openSync(temp, 'wx');
  try {
    writeFileSync(fd, data);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  return temp;
}

/** Replaces the file whole: a reader, or a restart, sees the old content or the new, never a part. */
export function atomicWrite(path: string, data: string, rename: Rename = renameSync): void {
  const temp = writeTemp(path, data);
  try {
    renameWithRetry(temp, path, rename);
  } catch (error) {
    rmSync(temp, { force: true });
    throw error;
  }
}

export function writeJson(path: string, value: unknown): void {
  atomicWrite(path, `${JSON.stringify(value, null, 2)}\n`);
}

export function readTextIfPresent(path: string): string | undefined {
  try {
    return readFileSync(path, 'utf8');
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return undefined;
    throw error;
  }
}

/** Returns undefined for a missing file. A corrupt file throws: it must not pass for "no state". */
export function readJson<T>(path: string): T | undefined {
  const text = readTextIfPresent(path);
  return text === undefined ? undefined : (JSON.parse(text) as T);
}
