/** Stand-ins for Tirion, GitHub and SonarQube, for tests and the local demo. Never for a real night. */
import { exec, output } from './exec.ts';
import type { GitHub, PullRequest } from './github.ts';
import type { GateStatus, Sonar } from './sonar.ts';
import type { TirionRequest, TirionResult, TirionRunner } from './tirion.ts';

export type Script = (request: TirionRequest, call: number) => Promise<Partial<TirionResult>> | Partial<TirionResult>;

export function standInTirion(script: Script): TirionRunner & { requests: TirionRequest[] } {
  const requests: TirionRequest[] = [];
  return {
    requests,
    async run(request) {
      requests.push(request);
      const sessionId = request.resume ?? `sess_standin${requests.length}`;
      if (request.kind === 'fix') request.onSession?.(sessionId);
      const result = await script(request, requests.length);
      return { status: 'completed', text: '', detail: 'stand-in', sessionId, ...result };
    },
  };
}

export type StandInGitHub = GitHub & { pushes: string[]; prs: (PullRequest & { branch: string })[] };

export function standInGitHub(): StandInGitHub {
  const pushes: string[] = [];
  const prs: StandInGitHub['prs'] = [];
  const findOpenPr = async (branch: string) => prs.find((pr) => pr.branch === branch);
  return {
    pushes,
    prs,
    async push(dir, branch) {
      const sha = await output(exec, 'git', ['rev-parse', branch], { cwd: dir });
      pushes.push(sha);
      const open = await findOpenPr(branch);
      if (open) open.headSha = sha;
    },
    async remoteHead(branch) {
      return (await findOpenPr(branch))?.headSha;
    },
    findOpenPr,
    async createDraftPr({ branch }) {
      const number = prs.length + 1;
      const pr = { number, url: `https://example.invalid/pr/${number}`, headSha: pushes.at(-1)!, isDraft: true, branch };
      prs.push(pr);
      return pr;
    },
    async markReady(number) {
      prs.find((pr) => pr.number === number)!.isDraft = false;
    },
  };
}

/**
 * Answers each new pushed commit with the next verdict, repeating the last one. `PENDING` never
 * finishes its analysis, which is how a timeout looks.
 */
export function standInSonar(github: StandInGitHub, verdicts: string[], issues: string[] = []): Sonar {
  const seen: string[] = [];
  const verdictFor = (sha: string): string => {
    if (!seen.includes(sha)) seen.push(sha);
    return verdicts[Math.min(seen.indexOf(sha), verdicts.length - 1)]!;
  };
  const headOf = (pr: number) => github.prs.find((entry) => entry.number === pr)!.headSha;
  return {
    async analysedCommit(pr) {
      const sha = headOf(pr);
      return verdictFor(sha) === 'PENDING' ? undefined : sha;
    },
    async gate(pr): Promise<GateStatus> {
      const status = verdictFor(headOf(pr));
      return { status, failed: status === 'ERROR' ? ['new_violations is 1'] : [] };
    },
    async issues() {
      return issues;
    },
  };
}
