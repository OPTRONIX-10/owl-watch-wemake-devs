import { join } from 'node:path';
import { readJson, writeJson } from './atomic.ts';

export type BudgetKind = 'tirionFixes' | 'thinkingCalls';

export type Limits = Record<BudgetKind, number>;

export const DEFAULT_LIMITS: Limits = { tirionFixes: 6, thinkingCalls: 40 };

type Spent = Record<BudgetKind, { count: number; keys: string[] }>;

export type Budget = {
  /**
   * Spends one and saves it before the caller makes the call. False when the night's limit is reached.
   * The same key is charged once, so resuming an incident after a crash costs nothing more.
   */
  take(kind: BudgetKind, key?: string): boolean;
  used(kind: BudgetKind): number;
};

export function createBudget(dataDir: string, night: string, limits: Limits = DEFAULT_LIMITS): Budget {
  const file = join(dataDir, `budget-${night}.json`);
  const load = (): Spent =>
    readJson<Spent>(file) ?? { tirionFixes: { count: 0, keys: [] }, thinkingCalls: { count: 0, keys: [] } };

  function take(kind: BudgetKind, key?: string): boolean {
    const spent = load();
    const entry = spent[kind];
    if (key !== undefined && entry.keys.includes(key)) return true;
    if (entry.count >= limits[kind]) return false;
    entry.count += 1;
    if (key !== undefined) entry.keys.push(key);
    writeJson(file, spent);
    return true;
  }

  return { take, used: (kind) => load()[kind].count };
}
