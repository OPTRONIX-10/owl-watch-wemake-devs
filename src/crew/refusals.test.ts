import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { honestFix, night, PASSING, put, stepOf } from './testing.ts';

describe('changes the gatekeeper refuses', { concurrency: true }, () => {
  test('a fix that edits an existing test is refused before anything is pushed', async (t) => {
    const { incident, github } = await night(t, {
      fix: (request, call) => {
        honestFix(request, call);
        if (stepOf(request) === 'fix') put(request.cwd, 'services/pawmart/price.test.ts', `${PASSING}// weakened\n`);
      },
    });
    assert.equal(incident.status, 'needs-human');
    assert.match(incident.reasons!.join(), /existing test/);
    assert.equal(github.pushes.length, 0);
  });

  test('a fix that writes a hidden or CI path is refused', async (t) => {
    const { incident, github } = await night(t, {
      fix: (request, call) => {
        honestFix(request, call);
        if (stepOf(request) === 'fix') put(request.cwd, 'docs/SPEC.md', 'rewritten\n');
      },
    });
    assert.match(incident.reasons!.join(), /not allowed: docs\/SPEC\.md/);
    assert.equal(github.pushes.length, 0);
  });

  test('a regression test that passes on the base is refused', async (t) => {
    const { incident, github } = await night(t, {
      fix: (request, call) => {
        if (stepOf(request) === 'reproduce') put(request.cwd, 'services/pawmart/empty.test.ts', PASSING);
        else honestFix(request, call);
      },
    });
    assert.equal(incident.status, 'needs-human');
    assert.match(incident.reasons!.join(), /passes without the fix/);
    assert.equal(github.pushes.length, 0);
  });
});
