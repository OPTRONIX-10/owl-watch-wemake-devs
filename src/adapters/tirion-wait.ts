import type { Clock } from './clock.ts';
import type { TirionRequest, TirionResult, TirionRunner } from './tirion.ts';

export const QUOTA_WAIT_MS = 30 * 60 * 1000;
const RECONNECT_WAIT_MS = 30 * 1000;
const MAX_RECONNECTS = 3;
/** Past the stated reset, so that the next call is not a moment too early. */
const RESET_MARGIN_MS = 60 * 1000;

/**
 * A spent quota is waited out, not counted as a failed fix. A lost connection is retried a few times.
 * Either way the same session is continued when there is one.
 */
export function patientTirion(inner: TirionRunner, clock: Clock, note: (message: string) => void): TirionRunner {
  function waitFor(result: TirionResult, reconnects: number): number | undefined {
    if (result.status === 'quota') {
      return result.resetInMs === undefined ? QUOTA_WAIT_MS : result.resetInMs + RESET_MARGIN_MS;
    }
    return result.status === 'connection-lost' && reconnects < MAX_RECONNECTS ? RECONNECT_WAIT_MS : undefined;
  }

  async function run(request: TirionRequest): Promise<TirionResult> {
    let current = request;
    let reconnects = 0;
    for (;;) {
      const result = await inner.run(current);
      const waitMs = waitFor(result, reconnects);
      if (waitMs === undefined) return result;
      if (result.status === 'connection-lost') reconnects += 1;
      note(`Tirion ${result.status}: waiting ${Math.ceil(waitMs / 60_000)} min, then carrying on`);
      await clock.sleep(waitMs);
      if (result.sessionId) current = { ...current, resume: result.sessionId };
    }
  }

  return { run };
}
