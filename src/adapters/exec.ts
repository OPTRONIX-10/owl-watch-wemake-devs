import { execFile } from 'node:child_process';

export type ExecOptions = { cwd: string; env?: Record<string, string | undefined>; timeoutMs?: number; input?: string };

export type ExecResult = { code: number; stdout: string; stderr: string; timedOut: boolean };

export type Exec = (command: string, args: string[], options: ExecOptions) => Promise<ExecResult>;

const MAX_BUFFER = 16 * 1024 * 1024;

/** A non-zero exit is a result. A program that cannot be started is an error. */
export const exec: Exec = (command, args, { cwd, env, timeoutMs = 120_000, input }) =>
  new Promise((resolve, reject) => {
    const options = { cwd, env, timeout: timeoutMs, maxBuffer: MAX_BUFFER, encoding: 'utf8' as const, windowsHide: true };
    const child = execFile(command, args, options, (error, stdout, stderr) => {
      if (error && typeof error.code === 'string') return reject(new Error(error.message, { cause: error }));
      const code = error ? (typeof error.code === 'number' ? error.code : 1) : 0;
      resolve({ code, stdout, stderr, timedOut: error?.killed === true });
    });
    child.stdin?.end(input);
  });

/** Standard output of a command that must succeed. */
export async function output(run: Exec, command: string, args: string[], options: ExecOptions): Promise<string> {
  const result = await run(command, args, options);
  if (result.code !== 0) {
    const how = result.timedOut ? 'timed out' : `failed with exit ${result.code}`;
    throw new Error(`${command} ${args[0]} ${how}: ${result.stderr.trim().slice(0, 500)}`);
  }
  return result.stdout.trim();
}
