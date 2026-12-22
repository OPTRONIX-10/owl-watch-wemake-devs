import { exec, output, type Exec } from './exec.ts';

export type PullRequest = { number: number; url: string; headSha: string; isDraft: boolean };

export type NewPullRequest = { branch: string; title: string; body: string };

/** Everything Owlwatch does on GitHub. A person decides what happens to a ready pull request. */
export type GitHub = {
  push(dir: string, branch: string): Promise<void>;
  /** The commit the branch has on GitHub, or undefined when it is not there. */
  remoteHead(branch: string): Promise<string | undefined>;
  findOpenPr(branch: string): Promise<PullRequest | undefined>;
  createDraftPr(request: NewPullRequest): Promise<PullRequest>;
  markReady(number: number): Promise<void>;
};

type GhPr = { number: number; url: string; headRefOid: string; isDraft: boolean };

export function createGitHub(repoRoot: string, baseBranch: string, run: Exec = exec): GitHub {
  const gh = (args: string[], input?: string) => output(run, 'gh', args, { cwd: repoRoot, input });

  async function findOpenPr(branch: string): Promise<PullRequest | undefined> {
    const fields = 'number,url,headRefOid,isDraft';
    const found = JSON.parse(await gh(['pr', 'list', '--head', branch, '--state', 'open', '--json', fields])) as GhPr[];
    const [pr] = found;
    return pr && { number: pr.number, url: pr.url, headSha: pr.headRefOid, isDraft: pr.isDraft };
  }

  return {
    async push(dir, branch) {
      await output(run, 'git', ['push', 'origin', `${branch}:${branch}`], { cwd: dir });
    },
    async remoteHead(branch) {
      const found = await output(run, 'git', ['ls-remote', 'origin', `refs/heads/${branch}`], { cwd: repoRoot });
      return found.split('\t')[0] || undefined;
    },
    findOpenPr,
    async createDraftPr({ branch, title, body }) {
      const args = ['pr', 'create', '--draft', '--base', baseBranch, '--head', branch, '--title', title, '--body-file', '-'];
      await gh(args, body);
      const created = await findOpenPr(branch);
      if (!created) throw new Error(`GitHub shows no open pull request for ${branch} after creating it`);
      return created;
    },
    async markReady(number) {
      await gh(['pr', 'ready', String(number)]);
    },
  };
}
