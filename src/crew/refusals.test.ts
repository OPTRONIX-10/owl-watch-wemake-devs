import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { TirionRequest } from '../adapters/tirion.ts';
import { BUG, honestFix, night, PASSING, put, stepOf, triageReply } from './testing.ts';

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

  // Seen with the real Tirion: it wrote a good test, but would not call the step done while a test failed.
  test('a step Tirion calls incomplete is judged by the local checks, not refused outright', async (t) => {
    const script = (breakIt: boolean) => (request: TirionRequest, call: number) => {
      if (request.kind === 'think') return triageReply();
      if (!breakIt || stepOf(request) === 'reproduce') honestFix(request, call);
      else put(request.cwd, 'services/pawmart/price.ts', `${BUG}// not fixed\n`);
      return { status: 'incomplete' as const };
    };
    const good = await night(t, { script: script(false) });
    assert.equal(good.incident.status, 'ready');
    const bad = await night(t, { script: script(true) });
    assert.equal(bad.incident.status, 'needs-human');
    assert.match(bad.incident.reasons!.join(), /the new test fails with the fix/);
    assert.equal(bad.github.pushes.length, 0);
  });

  test('a step Tirion calls incomplete without changing anything needs a person', async (t) => {
    const script = (request: TirionRequest) => (request.kind === 'think' ? triageReply() : { status: 'incomplete' as const });
    const { incident } = await night(t, { script });
    assert.equal(incident.status, 'needs-human');
    assert.match(incident.reasons!.join(), /changed nothing in reproduce/);
  });
});
