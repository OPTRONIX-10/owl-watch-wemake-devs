import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { night, setUp } from './testing.ts';
import { watch } from './watcher.ts';
import { runIncident } from './workflow.ts';

describe('the quality gate', { concurrency: true }, () => {
  test('a red gate goes back to Tirion with the issues, then passes', async (t) => {
    const { incident, github, tirion } = await night(t, { verdicts: ['ERROR', 'OK'] });
    assert.equal(incident.status, 'ready', incident.reasons?.join('; '));
    assert.equal(github.pushes.length, 2);
    assert.deepEqual(incident.gates.map((entry) => entry.passed), [false, true]);
    const retry = tirion.requests.at(-1)!;
    assert.match(retry.prompt, /S100 too clever/);
    assert.equal(retry.resume, incident.sessions[0]);
  });

  test('a gate that stays red needs a person after two retries', async (t) => {
    const { incident, github } = await night(t, { verdicts: ['ERROR'] });
    assert.equal(incident.status, 'needs-human');
    assert.equal(github.pushes.length, 3);
    assert.equal(incident.gates.length, 3);
    assert.equal(github.prs[0]!.isDraft, true);
  });

  for (const [verdict, reason] of [['NONE', /NONE/], ['PENDING', /timed out/]] as const) {
    test(`a ${verdict} gate is not passed`, async (t) => {
      const { incident, github } = await night(t, { verdicts: [verdict] });
      assert.equal(incident.status, 'needs-human');
      assert.match(incident.reasons!.join(), reason);
      assert.equal(github.pushes.length, 1);
      assert.equal(github.prs[0]!.isDraft, true);
    });
  }

  test('a SonarQube API error is not passed', async (t) => {
    const world = await setUp(t);
    world.crew.sonar.gate = async () => {
      throw new Error('answered 500');
    };
    const [id] = watch(world.crew);
    await runIncident(world.crew, id!);
    assert.match(world.crew.ledger.read(id!)!.reasons!.join(), /answered 500/);
    assert.equal(world.github.prs[0]!.isDraft, true);
  });
});
