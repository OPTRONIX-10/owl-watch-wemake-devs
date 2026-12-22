import { existsSync, mkdtempSync, mkdirSync, symlinkSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { exec, output } from '../adapters/exec.ts';

/** The answers: what was planted, the traffic that triggers it, and the plan that describes it. */
export const HIDDEN_PATHS = ['docs/PLANTED_BUGS.md', 'docs/SPEC.md', 'services/traffic'];

export const git = (cwd: string, ...args: string[]): Promise<string> => output(exec, 'git', args, { cwd });

/** Checks out everything but the hidden paths into a worktree that has no files yet. */
async function checkOutSparse(dir: string): Promise<void> {
  const patterns = ['/*', ...HIDDEN_PATHS.map((path) => `!/${path}`)];
  await git(dir, 'sparse-checkout', 'set', '--no-cone', ...patterns);
  await git(dir, 'read-tree', '-mu', 'HEAD');
}

/** The incident's own worktree on branch owlwatch/<id>. An existing one is used as it is. */
export async function fixWorktree(repo: string, root: string, id: string, base: string): Promise<string> {
  const dir = join(root, id);
  if (existsSync(dir)) return dir;
  const branch = `owlwatch/${id}`;
  const exists = (await git(repo, 'branch', '--list', branch)) !== '';
  await git(repo, 'worktree', 'add', '--no-checkout', ...(exists ? [dir, branch] : ['-b', branch, dir, base]));
  await checkOutSparse(dir);
  return dir;
}

/**
 * Runs `use` in a fresh detached worktree at a commit, so that nothing uncommitted counts. The
 * installed packages are linked in, and unlinked before removal so that they are never deleted.
 */
export async function withScratchWorktree<T>(
  repo: string,
  root: string,
  commit: string,
  use: (dir: string) => Promise<T>,
): Promise<T> {
  mkdirSync(root, { recursive: true });
  const dir = mkdtempSync(join(root, 'check-'));
  await git(repo, 'worktree', 'add', '--no-checkout', '--detach', dir, commit);
  const link = join(dir, 'node_modules');
  try {
    await checkOutSparse(dir);
    const modules = join(repo, 'node_modules');
    if (existsSync(modules)) symlinkSync(modules, link, 'junction');
    return await use(dir);
  } finally {
    if (existsSync(link)) unlinkSync(link);
    await git(repo, 'worktree', 'remove', '--force', dir);
  }
}

const trailer = (id: string, step: string) => `Owlwatch-Step: ${id}/${step}`;

export async function findStepCommit(dir: string, base: string, id: string, step: string): Promise<string | undefined> {
  const found = await git(dir, 'log', '--format=%H', `--grep=^${trailer(id, step)}$`, `${base}..HEAD`);
  return found.split('\n')[0] || undefined;
}

/**
 * Commits everything that changed since `before` as one commit of ours, folding in any commit made
 * in between. Undefined when nothing changed.
 */
export async function commitStep(dir: string, before: string, id: string, step: string): Promise<string | undefined> {
  const branch = await git(dir, 'rev-parse', '--abbrev-ref', 'HEAD');
  if (branch !== `owlwatch/${id}`) throw new Error(`The worktree is on ${branch}, not on owlwatch/${id}`);
  await git(dir, 'reset', '--soft', before);
  await git(dir, 'add', '-A', '--sparse');
  if ((await git(dir, 'diff', '--cached', '--name-only')) === '') return undefined;
  await git(dir, 'commit', '-m', `Owlwatch ${step}: ${id}`, '-m', trailer(id, step));
  return git(dir, 'rev-parse', 'HEAD');
}
