import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { errorCode, readTextIfPresent } from './atomic.ts';

/** What identifies a process beyond its pid, which the system hands out again. Injectable for tests. */
export type ProcessProbe = {
  isAlive(pid: number): boolean;
  /** Undefined when it cannot be read. */
  startTime(pid: number): string | undefined;
};

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return errorCode(error) === 'EPERM';
  }
}

function run(command: string, args: string[]): string | undefined {
  try {
    const output = execFileSync(command, args, { encoding: 'utf8', timeout: 20_000, stdio: ['ignore', 'pipe', 'ignore'] });
    return output.trim() || undefined;
  } catch {
    return undefined;
  }
}

function windowsStartTime(pid: number): string | undefined {
  const system = process.env.SystemRoot ?? String.raw`C:\Windows`;
  const powershell = join(system, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  return run(powershell, ['-NoProfile', '-NonInteractive', '-Command', `(Get-Process -Id ${pid}).StartTime.ToFileTimeUtc()`]);
}

/** Boot id plus start tick: field 22 of /proc/<pid>/stat, counted after the parenthesised command name. */
function linuxStartTime(pid: number): string | undefined {
  const stat = readTextIfPresent(`/proc/${pid}/stat`);
  const boot = readTextIfPresent('/proc/sys/kernel/random/boot_id');
  const ticks = stat?.slice(stat.lastIndexOf(')') + 2).split(' ')[19];
  return ticks && boot ? `${boot.trim()}:${ticks}` : undefined;
}

function startTime(pid: number): string | undefined {
  if (!Number.isSafeInteger(pid) || pid <= 0) return undefined;
  if (process.platform === 'win32') return windowsStartTime(pid);
  if (process.platform === 'linux') return linuxStartTime(pid);
  return run('/bin/ps', ['-o', 'lstart=', '-p', String(pid)]);
}

export const systemProbe: ProcessProbe = { isAlive, startTime };

/** True only when the pid is running and started when the saved one did. Use before stopping an orphan. */
export function isSameProcess(saved: { pid: number; startTime: string }, probe: ProcessProbe = systemProbe): boolean {
  return probe.isAlive(saved.pid) && probe.startTime(saved.pid) === saved.startTime;
}
