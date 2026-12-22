import { appendFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export type Log = (entry: Record<string, unknown>) => void;

export function createLog(file: string): Log {
  mkdirSync(dirname(file), { recursive: true });
  return (entry) => {
    appendFileSync(file, `${JSON.stringify({ time: new Date().toISOString(), ...entry })}\n`);
  };
}
