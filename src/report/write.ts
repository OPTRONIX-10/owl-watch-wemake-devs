import { join } from 'node:path';
import { atomicWrite } from '../state/atomic.ts';
import { gatherFacts } from './facts.ts';
import { renderReport } from './text.ts';

/** Writes morning.txt into the run folder and returns its path. */
export function writeReport(runDir: string, dataDir: string): string {
  const file = join(runDir, 'morning.txt');
  atomicWrite(file, renderReport(gatherFacts(runDir, dataDir)));
  return file;
}
