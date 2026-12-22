/** The Fixer: Tirion in the incident's worktree. Our code, not Tirion, makes the commits. */
import { safeText } from '../log/mask.ts';
import type { Incident } from '../state/ledger.ts';
import { handoff, incidentOf, needsHuman, probeOf, type Crew } from './context.ts';
import { fixPrompt, reproducePrompt } from './prompts.ts';
import { commitStep, findStepCommit, fixWorktree, git } from './worktree.ts';

export function worktreeOf(crew: Crew, incident: Incident): Promise<string> {
  const { repoRoot, worktreesDir } = crew.config;
  return fixWorktree(repoRoot, worktreesDir, incident.id, incident.base!);
}

async function runTirion(crew: Crew, id: string, dir: string, prompt: string) {
  const { sessions } = incidentOf(crew, id);
  const result = await crew.tirion.run({
    kind: 'fix',
    prompt,
    cwd: dir,
    timeoutMs: crew.config.fixTimeoutMs,
    resume: sessions.at(-1),
    onSpawn: (pid) => {
      const startTime = probeOf(crew).startTime(pid);
      if (startTime !== undefined) crew.ledger.update(id, (entry) => void (entry.tirionProcess = { pid, startTime }));
    },
    onSession: (sessionId) => saveSession(crew, id, sessionId),
  });
  if (result.sessionId) saveSession(crew, id, result.sessionId);
  crew.ledger.update(id, (entry) => void delete entry.tirionProcess);
  return result;
}

function saveSession(crew: Crew, id: string, sessionId: string): void {
  crew.ledger.update(id, (entry) => {
    if (entry.sessions.at(-1) !== sessionId) entry.sessions.push(sessionId);
  });
}

/** One Tirion run and the commit of what it changed. False when the incident now needs a person. */
export async function tirionCommit(crew: Crew, id: string, step: string, prompt: string): Promise<boolean> {
  const incident = incidentOf(crew, id);
  const dir = await worktreeOf(crew, incident);
  if (await findStepCommit(dir, incident.base!, id, step)) return true;
  const before = await git(dir, 'rev-parse', 'HEAD');
  const result = await runTirion(crew, id, dir, prompt);
  if (result.status !== 'completed') {
    needsHuman(crew, id, 'fixer', [`Tirion did not finish ${step}: ${result.status} (${result.detail})`]);
    return false;
  }
  const commit = await commitStep(dir, before, id, step);
  if (!commit) {
    needsHuman(crew, id, 'fixer', [`Tirion changed nothing in ${step}: ${safeText(result.text, 300)}`]);
    return false;
  }
  crew.ledger.update(id, (entry) => void entry.commits.push(commit));
  crew.log.write({ agent: 'fixer', incident: id, message: `${step} committed as ${commit}` });
  return true;
}

export async function reproduce(crew: Crew, id: string): Promise<void> {
  if (!crew.budget.take('tirionFixes', id)) {
    needsHuman(crew, id, 'fixer', ['the nightly budget of incidents for Tirion is spent']);
    return;
  }
  const base = incidentOf(crew, id).base ?? (await git(crew.config.repoRoot, 'rev-parse', crew.config.baseRef));
  const incident = crew.ledger.update(id, (entry) => {
    Object.assign(entry, { status: 'fixing', base, branch: `owlwatch/${id}` });
  });
  await tirionCommit(crew, id, 'reproduce', reproducePrompt(incident));
}

export async function fix(crew: Crew, id: string): Promise<void> {
  if (await tirionCommit(crew, id, 'fix', fixPrompt(incidentOf(crew, id)))) {
    handoff(crew, id, 'fixer', 'gatekeeper', 'regression test and fix committed');
  }
}
