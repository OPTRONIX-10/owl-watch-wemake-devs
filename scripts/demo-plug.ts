/**
 * Pull the plug, for a person to watch: kills a real crew process in the middle of a fix and starts it
 * again. Tirion, GitHub and SonarQube are stand-ins in a temp folder. Nothing is written to runs/.
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  createWorld,
  killWhenReached,
  readPrs,
  remoteBranches,
  startStandInCrew,
  worldPaths,
} from '../src/recovery/standin-world.ts';

type Event = { kind: string; data?: { step?: string } };

const say = (text: string) => {
  for (const line of text.split('\n').filter(Boolean)) console.log(`DEMO ${line}`);
};

const root = mkdtempSync(join(tmpdir(), 'owlwatch-demo-'));
const { runs, data } = worldPaths(root);
let shown = 0;

function logFile(name: string): string {
  const night = JSON.parse(readFileSync(join(data, 'night.json'), 'utf8')) as { date: string };
  return readFileSync(join(runs, night.date, name), 'utf8');
}

function showNewLogLines(): void {
  const lines = logFile('night-shift.log').split('\n').filter(Boolean);
  say(lines.slice(shown).join('\n'));
  shown = lines.length;
}

try {
  say('Stand-ins for Tirion, GitHub and SonarQube. No accounts, nothing written to runs/.');
  await createWorld(root);
  const first = startStandInCrew(root, 'fix:during');
  say(`The crew runs as process ${first.child.pid}. Waiting until it is in the middle of the fix.`);
  await killWhenReached(root, first);
  showNewLogLines();
  say(`PULLED THE PLUG: process ${first.child.pid} is killed. Its stand-in Tirion is still editing.`);
  say('Starting the crew again.');
  const second = startStandInCrew(root);
  const code = await second.exited;
  showNewLogLines();
  if (code !== 0) throw new Error(`the restarted crew ended with exit ${code}: ${second.errors()}`);
  const events = logFile('events.jsonl').split('\n').filter(Boolean).map((line) => JSON.parse(line) as Event);
  const resumed = events.find((event) => event.kind === 'recovery' && event.data?.step)?.data?.step;
  say(`Resumed from step: ${resumed}`);
  say(`Branches on the stand-in GitHub: ${(await remoteBranches(root)).length}`);
  say(`Pull requests: ${readPrs(root).length}`);
} catch (error) {
  say(`failed: ${(error as Error).stack}`);
  process.exitCode = 1;
} finally {
  rmSync(root, { recursive: true, force: true, maxRetries: 5 });
}
