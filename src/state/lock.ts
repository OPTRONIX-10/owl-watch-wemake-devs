import { linkSync, renameSync, rmSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { errorCode, readTextIfPresent, writeTemp } from './atomic.ts';
import { systemProbe, type ProcessProbe } from './process.ts';

type Owner = { pid: number; startTime: string; token: string };

export type Lock = { tookOver: boolean; release(): void };

export class LockHeldError extends Error {
  constructor(pid: number) {
    super(`Owlwatch is already running (process ${pid})`);
    this.name = 'LockHeldError';
  }
}

function parseOwner(text: string): Owner | undefined {
  try {
    const owner = JSON.parse(text) as Owner;
    return Number.isSafeInteger(owner.pid) ? owner : undefined;
  } catch {
    return undefined;
  }
}

/** A live process whose start time cannot be read still counts as the holder: refusing is the safe side. */
function isHeld(owner: Owner, probe: ProcessProbe): boolean {
  if (!probe.isAlive(owner.pid)) return false;
  const startTime = probe.startTime(owner.pid);
  // Gone between the two looks, as a short-lived process on a reused pid can be: nobody holds it.
  if (startTime === undefined) return probe.isAlive(owner.pid);
  return startTime === owner.startTime;
}

/** A hard link appears whole or not at all, and fails if the lock exists. */
function create(path: string, content: string): boolean {
  const temp = writeTemp(path, content);
  try {
    linkSync(temp, path);
    return true;
  } catch (error) {
    if (errorCode(error) === 'EEXIST') return false;
    throw error;
  } finally {
    rmSync(temp, { force: true });
  }
}

/**
 * Moves a dead owner's lock aside; only one rename of it can succeed. If what moved is not what was
 * read, another copy took over in between, and its lock is put back.
 */
function removeStale(path: string, seen: string): void {
  const aside = `${path}.${randomUUID()}.stale`;
  try {
    renameSync(path, aside);
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return;
    throw error;
  }
  const moved = readTextIfPresent(aside);
  if (moved !== undefined && moved !== seen) create(path, moved);
  rmSync(aside, { force: true });
}

function release(path: string, content: string): void {
  if (readTextIfPresent(path) === content) rmSync(path, { force: true });
}

export function acquireLock(path: string, probe: ProcessProbe = systemProbe): Lock {
  const startTime = probe.startTime(process.pid);
  if (startTime === undefined) throw new Error('Cannot read the start time of this process');
  const content = JSON.stringify({ pid: process.pid, startTime, token: randomUUID() });
  let tookOver = false;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    if (create(path, content)) return { tookOver, release: () => release(path, content) };
    const seen = readTextIfPresent(path);
    if (seen === undefined) continue;
    const owner = parseOwner(seen);
    if (owner && isHeld(owner, probe)) throw new LockHeldError(owner.pid);
    removeStale(path, seen);
    tookOver = true;
  }
  throw new Error(`Could not take the lock at ${path}`);
}
