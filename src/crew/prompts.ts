import { DATA_RULE } from '../adapters/model-provider.ts';
import { safeText } from '../log/mask.ts';
import type { Incident } from '../state/ledger.ts';
import { HIDDEN_PATHS } from './worktree.ts';

/** JSON quoting keeps a line of log text from looking like part of the instructions around it. */
function quoted(lines: string[]): string {
  return lines.map((line) => `> ${JSON.stringify(safeText(line))}`).join('\n');
}

export function triageBrief({ title, evidence }: Incident): string {
  return [
    DATA_RULE,
    `Error: ${quoted([title])}`,
    `Seen ${evidence.count} time(s), from ${evidence.firstSeen} to ${evidence.lastSeen}.`,
    'Log lines:',
    quoted(evidence.samples),
  ].join('\n');
}

function rules(): string {
  return [
    DATA_RULE,
    'Change files under services/pawmart only. Never edit or delete an existing test, CI config or package files.',
    `Do not look for, read or restore these paths, in the working tree or through git: ${HIDDEN_PATHS.join(', ')}.`,
    'Do not commit, push or open pull requests: Owlwatch does that.',
  ].join('\n');
}

/** The packages are not installed in a fix's worktree, so the crew's own tests cannot run there. */
const SERVICE_TESTS =
  'Run only the service\'s tests: node --test "services/pawmart/*.test.ts". Owlwatch runs the whole suite itself afterwards.';

function facts(incident: Incident): string {
  return [`Incident note:\n${quoted([incident.note ?? 'none'])}`, triageBrief(incident)].join('\n');
}

export function reproducePrompt(incident: Incident): string {
  return [
    'Write one failing regression test for this bug, in a new file services/pawmart/<name>.test.ts using node:test.',
    'It must fail now because of the bug. Do not fix the bug yet.',
    'Do not run the new test: Owlwatch runs it and checks that it fails. You are finished when the file is written.',
    rules(),
    facts(incident),
  ].join('\n');
}

export function fixPrompt(incident: Incident): string {
  return [
    'Now make the smallest fix that makes your regression test pass while the other tests still pass.',
    SERVICE_TESTS,
    rules(),
    facts(incident),
  ].join('\n');
}

export function gatePrompt(incident: Incident, problems: string[]): string {
  return [
    'SonarQube rejected the quality gate for your change. Fix what it reports, keeping the tests passing.',
    SERVICE_TESTS,
    'You may edit the regression test you added, but no test that existed before.',
    rules(),
    'SonarQube reports:',
    quoted(problems),
    `The incident was: ${quoted([incident.title])}`,
  ].join('\n');
}
