import { randomUUID } from 'node:crypto';
import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createShellSubagentProfile, FileSubagentSessionStore, LocalSandbox, SubagentSupervisor } from '@future-agi/omega-core';
import { readTextIfPresent } from '../state/atomic.ts';
import { readResult, tirionArgs, type TirionRequest, type TirionResult, type TirionRunner } from './tirion.ts';

const LAUNCHER = fileURLToPath(new URL('./tirion-launch.ts', import.meta.url));
/** Tirion stops itself at its own timeout; the sandbox only steps in if that fails. */
const GRACE_MS = 60_000;

export type RealTirionOptions = { bin: string; dataDir: string; env: Record<string, string> };

/** Passes the first match of a pattern on to the listener, also when it is split between two chunks. */
function firstMatch(pattern: RegExp, listener: (found: string) => void): (chunk: string) => void {
  let seen = '';
  let done = false;
  return (chunk) => {
    if (done) return;
    seen = (seen + chunk).slice(-4096);
    const found = pattern.exec(seen)?.[1];
    if (found === undefined) return;
    done = true;
    listener(found);
  };
}

export function createRealTirion({ bin, dataDir, env }: RealTirionOptions): TirionRunner {
  const dir = join(dataDir, 'tirion');
  mkdirSync(dir, { recursive: true });
  const supervisor = new SubagentSupervisor({ store: new FileSubagentSessionStore(join(dir, 'sessions.json')) });

  async function run(request: TirionRequest): Promise<TirionResult> {
    const resultFile = join(dir, `result-${randomUUID()}.json`);
    const timeoutMs = request.timeoutMs + GRACE_MS;
    const profile = createShellSubagentProfile({
      id: 'tirion',
      name: 'Tirion',
      command: process.execPath,
      args: [LAUNCHER, bin, ...tirionArgs(request, resultFile)],
      env,
      timeoutMs,
    });
    const sandbox = new LocalSandbox({ mode: 'local', root: request.cwd, inheritEnv: false });
    try {
      const started = await supervisor.start({
        task: request.prompt,
        profile,
        sandbox,
        onStdoutChunk: firstMatch(/"session_?[iI]d"\s*:\s*"(sess_\w+)"/, (id) => request.onSession?.(id)),
        onStderrChunk: firstMatch(/owlwatch-pid:(\d+)\r?\n/, (pid) => request.onSpawn?.(Number(pid))),
      });
      const { result, error } = await supervisor.wait(started.id);
      if (!result) return { status: 'failed', text: '', detail: error ?? 'Tirion did not run' };
      return readResult({
        exitCode: result.exitCode,
        timedOut: result.timedOut,
        stderr: result.stderr,
        resultJson: readTextIfPresent(resultFile) ?? (request.kind === 'think' ? result.stdout : ''),
      });
    } finally {
      rmSync(resultFile, { force: true });
      await sandbox.dispose();
    }
  }

  return { run };
}
