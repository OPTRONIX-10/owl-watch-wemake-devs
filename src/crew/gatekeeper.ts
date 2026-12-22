/** Code, no model: a verdict must not depend on a model's opinion. */
import { safeText } from '../log/mask.ts';
import type { GateResult, Incident } from '../state/ledger.ts';
import { handoff, incidentOf, needsHuman, type Crew } from './context.ts';
import { tirionCommit, worktreeOf } from './fixer.ts';
import { gatePrompt } from './prompts.ts';
import { verify } from './verify.ts';
import { git } from './worktree.ts';

export const MAX_GATE_RETRIES = 2;

/** Conditions 1, 2 and 4, for the commit at the head of the incident's branch. */
export async function verifyStep(crew: Crew, id: string): Promise<boolean> {
  const incident = incidentOf(crew, id);
  const head = await git(await worktreeOf(crew, incident), 'rev-parse', 'HEAD');
  const problems = await verify(crew.config, incident.base!, head);
  if (problems.length > 0) {
    needsHuman(crew, id, 'gatekeeper', problems);
    return false;
  }
  crew.ledger.update(id, (entry) => void (entry.verified = head));
  crew.log.write({ agent: 'gatekeeper', incident: id, message: `local checks passed for ${head}` });
  return true;
}

function body(incident: Incident): string {
  return [
    `Opened by Owlwatch for incident ${incident.id}. Nothing here has been approved by a person.`,
    '',
    safeText(incident.title, 300),
    '',
    safeText(incident.note ?? '', 2000),
  ].join('\n');
}

/** Pushes the verified commit and reuses the open pull request of the branch, if there is one. */
export async function publish(crew: Crew, id: string): Promise<void> {
  const incident = incidentOf(crew, id);
  const branch = incident.branch!;
  await crew.github.push(await worktreeOf(crew, incident), branch);
  const pr =
    (await crew.github.findOpenPr(branch)) ??
    (await crew.github.createDraftPr({ branch, title: `Owlwatch: ${safeText(incident.title, 120)}`, body: body(incident) }));
  crew.ledger.update(id, (entry) => {
    Object.assign(entry, { status: 'gating', pr: { number: pr.number, url: pr.url } });
  });
  crew.log.write({ agent: 'gatekeeper', incident: id, message: `pushed ${incident.verified} to ${pr.url}` });
}

type Verdict = { status: string; reasons: string[] };

/** Undefined while SonarQube has not analysed this very commit. */
async function readVerdict(crew: Crew, pr: number, commit: string): Promise<Verdict | undefined> {
  if ((await crew.sonar.analysedCommit(pr)) !== commit) return undefined;
  const { status, failed } = await crew.sonar.gate(pr);
  return { status, reasons: status === 'OK' ? [] : [`quality gate is ${status}`, ...failed] };
}

/** Only `OK` passes. No gate, a timeout or an API error is "not passed". */
async function waitForVerdict(crew: Crew, pr: number, commit: string): Promise<Verdict> {
  const deadline = crew.clock.now() + crew.config.gateTimeoutMs;
  try {
    while (crew.clock.now() < deadline) {
      const verdict = await readVerdict(crew, pr, commit);
      if (verdict) return verdict;
      await crew.clock.sleep(crew.config.gatePollMs);
    }
  } catch (error) {
    return { status: 'UNKNOWN', reasons: [`SonarQube could not be read: ${(error as Error).message}`] };
  }
  return { status: 'TIMEOUT', reasons: ['timed out waiting for SonarQube to analyse the pushed commit'] };
}

async function issuesOf(crew: Crew, pr: number): Promise<string[]> {
  try {
    return await crew.sonar.issues(pr);
  } catch (error) {
    return [`The issue list could not be read: ${(error as Error).message}`];
  }
}

function saveGate(crew: Crew, id: string, commit: string, { status, reasons }: Verdict): Incident {
  const result: GateResult = { at: new Date(crew.clock.now()).toISOString(), commit, passed: status === 'OK', reasons };
  crew.log.write({ agent: 'gatekeeper', incident: id, message: `quality gate ${status} for ${commit}` });
  // One entry for a commit: polling it again after a restart must not use up a retry.
  return crew.ledger.update(id, (entry) => void (entry.gates = [...entry.gates.filter((gate) => gate.commit !== commit), result]));
}

/** Sends a red gate back to Tirion, then checks and pushes the result. False when a person is needed. */
async function sendBack(crew: Crew, id: string, attempt: number, reasons: string[]): Promise<boolean> {
  const incident = incidentOf(crew, id);
  const problems = [...reasons, ...(await issuesOf(crew, incident.pr!.number))];
  handoff(crew, id, 'gatekeeper', 'fixer', `quality gate failed, retry ${attempt} of ${MAX_GATE_RETRIES}`);
  if (!(await tirionCommit(crew, id, `gate-${attempt}`, gatePrompt(incident, problems)))) return false;
  return verifyStep(crew, id);
}

/** Also covers a crash between the local checks and the push that followed them. */
async function ensurePushed(crew: Crew, incident: Incident): Promise<void> {
  if ((await crew.github.remoteHead(incident.branch!)) === incident.verified) return;
  await crew.github.push(await worktreeOf(crew, incident), incident.branch!);
}

/** Condition 3. The retries are counted from the ledger, so a restart does not reset them. */
export async function gate(crew: Crew, id: string): Promise<void> {
  for (;;) {
    const incident = incidentOf(crew, id);
    const commit = incident.verified!;
    await ensurePushed(crew, incident);
    const verdict = await waitForVerdict(crew, incident.pr!.number, commit);
    const failures = saveGate(crew, id, commit, verdict).gates.filter((entry) => !entry.passed).length;
    if (verdict.status === 'OK') return;
    if (verdict.status !== 'ERROR' || failures > MAX_GATE_RETRIES) {
      needsHuman(crew, id, 'gatekeeper', verdict.reasons);
      return;
    }
    if (!(await sendBack(crew, id, failures, verdict.reasons))) return;
  }
}

/** Marks the pull request ready only when what was checked, gated and is on GitHub is one commit. */
export async function record(crew: Crew, id: string): Promise<void> {
  const incident = incidentOf(crew, id);
  const passed = incident.gates.at(-1);
  const pr = await crew.github.findOpenPr(incident.branch!);
  const same = passed?.passed === true && passed.commit === incident.verified && pr?.headSha === incident.verified;
  if (!pr || !same) {
    needsHuman(crew, id, 'gatekeeper', ['the pull request head is not the commit that passed every check']);
    return;
  }
  if (pr.isDraft) await crew.github.markReady(pr.number);
  crew.ledger.update(id, (entry) => void (entry.status = 'ready'));
  handoff(crew, id, 'gatekeeper', 'reporter', `ready for review: ${pr.url}`);
}
