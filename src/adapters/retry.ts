/** Short outages must not cost an incident: network errors, 429 and 5xx are waited out. */
import type { Clock } from './clock.ts';
import type { GitHub } from './github.ts';
import type { Sonar } from './sonar.ts';

const RETRY_FOR_MS = 10 * 60 * 1000;
const FIRST_WAIT_MS = 5_000;
const MAX_WAIT_MS = 2 * 60 * 1000;

const NETWORK =
  /could not resolve host|couldn't resolve|failed to connect|error connecting to|connection (?:was )?(?:reset|refused|closed|timed out)|timed out|network is unreachable|tls handshake|unexpected disconnect|hung up unexpectedly|early eof|unexpected eof|rpc failed|fetch failed|i\/o timeout|dial tcp|econnreset|econnrefused|etimedout|eai_again|enotfound/i;
const BUSY = /(?:returned error:|http) (?:429|5\d\d)\b|rate limit/i;

/** A real refusal, such as a wrong token, is not transient and fails at once. */
export function isTransient(error: unknown): boolean {
  const { status, name, message } = error as { status?: number; name?: string; message?: string };
  if (status !== undefined) return status === 429 || status >= 500;
  const text = message ?? '';
  return name === 'TimeoutError' || NETWORK.test(text) || BUSY.test(text);
}

export type Patience = { clock: Clock; note: (message: string) => void };

/** Repeats a call that is safe to repeat, with growing waits, for up to 10 minutes. */
export async function retrying<T>(label: string, call: () => Promise<T>, { clock, note }: Patience): Promise<T> {
  const deadline = clock.now() + RETRY_FOR_MS;
  let waitMs = FIRST_WAIT_MS;
  for (;;) {
    try {
      return await call();
    } catch (error) {
      if (!isTransient(error) || clock.now() + waitMs > deadline) throw error;
      note(`${label} failed, trying again in ${waitMs / 1000} s: ${(error as Error).message}`);
      await clock.sleep(waitMs);
      waitMs = Math.min(waitMs * 2, MAX_WAIT_MS);
    }
  }
}

export function patientGitHub(github: GitHub, patience: Patience): GitHub {
  return {
    push: (dir, branch) => retrying('git push', () => github.push(dir, branch), patience),
    remoteHead: (branch) => retrying('git ls-remote', () => github.remoteHead(branch), patience),
    findOpenPr: (branch) => retrying('gh pr list', () => github.findOpenPr(branch), patience),
    // Looks first on every try: a create whose answer was lost must not be sent twice.
    createDraftPr: (request) =>
      retrying(
        'gh pr create',
        async () => (await github.findOpenPr(request.branch)) ?? github.createDraftPr(request),
        patience,
      ),
    markReady: (number) => retrying('gh pr ready', () => github.markReady(number), patience),
  };
}

export function patientSonar(sonar: Sonar, patience: Patience): Sonar {
  return {
    analysedCommit: (pr) => retrying('SonarQube', () => sonar.analysedCommit(pr), patience),
    gate: (pr) => retrying('SonarQube', () => sonar.gate(pr), patience),
    issues: (pr) => retrying('SonarQube', () => sonar.issues(pr), patience),
  };
}
