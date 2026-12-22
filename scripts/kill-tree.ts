import { execFileSync } from 'node:child_process';
import { join } from 'node:path';

/** Stops a process outright; on Windows its children too. A process already gone is not an error. */
export function killTree(pid: number): void {
  try {
    if (process.platform === 'win32') {
      const taskkill = join(process.env.SystemRoot ?? String.raw`C:\Windows`, 'System32', 'taskkill.exe');
      execFileSync(taskkill, ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' });
    } else process.kill(pid, 'SIGKILL');
  } catch {
    // It had already exited.
  }
}
