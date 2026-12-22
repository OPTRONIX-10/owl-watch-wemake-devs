/**
 * Loaded into each process the launcher starts (node --import). It passes on the launcher's request to
 * stop as a signal event, and stops the process if the launcher is gone.
 */
import { appendFileSync } from 'node:fs';
import { killTree } from './kill-tree.ts';

const GRACE_MS = 10_000;

function leave(): void {
  process.emit('SIGTERM', 'SIGTERM');
  // Unreferenced: a process that winds down by itself exits before this fires.
  setTimeout(() => killTree(process.pid), GRACE_MS).unref();
}

function orphaned(): void {
  const log = process.env.OWLWATCH_LAUNCHER_LOG;
  const line = `${new Date().toISOString()} the launcher is gone, stopping process ${process.pid}\n`;
  if (log) appendFileSync(log, line);
  leave();
}

if (process.send) {
  process.on('message', (message) => {
    if (message === 'owlwatch:stop') leave();
  });
  process.once('disconnect', orphaned);
  process.channel?.unref();
}
