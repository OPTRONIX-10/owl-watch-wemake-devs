/** Before any step repeats: what of it really happened? The workflow then reuses that. */
import { existsSync, readdirSync, rmSync, unlinkSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { exec } from '../adapters/exec.ts';
import { probeOf, type Crew } from '../crew/context.ts';
import { findStepCommit, git, gitPath } from '../crew/worktree.ts';
import { loadCheckpoint } from '../state/checkpoints.ts';
import type { Incident } from '../state/ledger.ts';
import { stopProcess } from './processes.ts';

const COMMIT_STEPS = ['reproduce', 'fix', 'gate-1', 'gate-2'];

/** Stops any Tirion the ledger still names. Throws rather than let an old run edit beside a new one. */
export function stopRecordedTirion(crew: Crew): void {
  for (const { id, tirionProcess } of crew.ledger.list()) {
    if (!tirionProcess) continue;
    const outcome = stopProcess(tirionProcess, probeOf(crew));
    const what = `Tirion process ${tirionProcess.pid} of the interrupted run`;
    if (outcome === 'survived') throw new Error(`${what} could not be stopped`);
    const message = outcome === 'stopped' ? `stopped ${what}` : `${what} is already gone`;
    crew.log.write({ agent: 'owlwatch', incident: id, kind: 'recovery', message });
    crew.ledger.update(id, (entry) => void delete entry.tirionProcess);
  }
}

/** Test worktrees of an interrupted check. The linked packages are unlinked first, never followed. */
async function clearScratch({ config }: Crew): Promise<void> {
  if (!existsSync(config.worktreesDir)) return;
  for (const name of readdirSync(config.worktreesDir).filter((entry) => entry.startsWith('check-'))) {
    const dir = join(config.worktreesDir, name);
    const link = join(dir, 'node_modules');
    if (existsSync(link)) unlinkSync(link);
    await exec('git', ['worktree', 'remove', '--force', '--force', dir], { cwd: config.repoRoot });
    rmSync(dir, { recursive: true, force: true });
  }
  await git(config.repoRoot, 'worktree', 'prune');
}

/** A killed git leaves its lock files. We hold the crew's lock, so nobody else owns these. */
async function clearGitLocks(crew: Crew, dir: string, branch: string): Promise<void> {
  rmSync(await gitPath(crew.config.repoRoot, `refs/heads/${branch}.lock`), { force: true });
  if (!existsSync(join(dir, '.git'))) return;
  for (const name of ['index.lock', 'HEAD.lock']) rmSync(await gitPath(dir, name), { force: true });
}

async function commitsFound(dir: string, incident: Incident): Promise<string[]> {
  if (!incident.base || !existsSync(join(dir, '.git'))) return [];
  const found: string[] = [];
  for (const step of COMMIT_STEPS) {
    const commit = await findStepCommit(dir, incident.base, incident.id, step);
    if (commit) found.push(`reusing the ${step} commit ${commit}`);
  }
  return found;
}

async function publishedFound(crew: Crew, branch: string): Promise<string[]> {
  const remote = await crew.github.remoteHead(branch);
  if (!remote) return ['no branch on GitHub yet'];
  const pr = await crew.github.findOpenPr(branch);
  return [`reusing the GitHub branch at ${remote}`, pr ? `reusing the open pull request ${pr.url}` : 'no open pull request yet'];
}

async function realState(crew: Crew, incident: Incident): Promise<string[]> {
  const note = incident.decision ? 'reusing the saved triage note' : 'no triage note saved, triage will ask';
  if (!incident.branch) return [note];
  const dir = resolve(crew.config.worktreesDir, incident.id);
  await clearGitLocks(crew, dir, incident.branch);
  return [note, ...(await commitsFound(dir, incident)), ...(await publishedFound(crew, incident.branch))];
}

async function report(crew: Crew, incident: Incident): Promise<void> {
  const { id, step, attempts } = incident;
  let found: string[];
  try {
    found = await realState(crew, incident);
  } catch (error) {
    // The steps check again before they act, so an unreadable state is reported and not fatal.
    found = [`the real state could not be read: ${(error as Error).message}`];
  }
  const checkpoint = loadCheckpoint(crew.config.dataDir, id)?.checkpoint;
  const from = checkpoint ? `from checkpoint ${checkpoint.id}` : 'from the start';
  const runId = `${id}-r${attempts + 1}`;
  crew.log.write({
    agent: 'owlwatch',
    incident: id,
    kind: 'recovery',
    message: `interrupted during ${step}; ${found.join('; ')}; resuming ${from} as ${runId}`,
    data: { step, runId, found },
  });
}

/** The started, unfinished incidents, oldest first, after their real state is checked and logged. */
export async function reconcile(crew: Crew): Promise<string[]> {
  stopRecordedTirion(crew);
  await clearScratch(crew);
  const interrupted = crew.ledger.unfinished().filter((incident) => incident.attempts > 0);
  interrupted.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  for (const incident of interrupted) await report(crew, incident);
  return interrupted.map(({ id }) => id);
}
