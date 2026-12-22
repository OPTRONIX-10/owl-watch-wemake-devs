import assert from 'node:assert/strict';
import { EventEmitter, once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { createPawMart } from '../pawmart/server.ts';
import { readConfig } from './config.ts';
import { randomGap, seededRandom } from './random.ts';
import { runTraffic, type Traffic } from './run.ts';
import { stopSignal } from './stop.ts';
import { EVERYDAY_VISITS, type Visit } from './visits.ts';

type Entry = Record<string, any>;

function traffic(overrides: Partial<Traffic>): Traffic {
  return {
    baseUrl: 'http://127.0.0.1:1',
    everyday: [],
    occasional: [],
    everydayGapMs: 0,
    occasionalGapMs: 1e12,
    random: seededRandom(7),
    log: () => {},
    signal: new AbortController().signal,
    ...overrides,
  };
}

test('everyday visits run against the shop without errors', async (t) => {
  const shopLog: Entry[] = [];
  const server = createPawMart((entry) => shopLog.push(entry));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.close();
    server.closeAllConnections();
  });
  const stop = new AbortController();
  const sent: Entry[] = [];

  await runTraffic(
    traffic({
      baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
      everyday: EVERYDAY_VISITS,
      signal: stop.signal,
      log: (entry) => {
        sent.push(entry);
        if (sent.length >= 300) stop.abort();
      },
    }),
  );

  assert.equal(shopLog.filter((entry) => entry.level === 'error').length, 0);
  assert.deepEqual(sent.filter((entry) => entry.event !== 'request' || entry.status >= 400), []);
  assert.deepEqual(new Set(sent.map((entry) => entry.visit)), new Set(['browse', 'buy', 'window-shop']));
});

test('mixes in an occasional visit once it falls due', async () => {
  const stop = new AbortController();
  const made: string[] = [];
  const visit = (name: string): Visit => ({
    name,
    run: async () => {
      made.push(name);
      if (made.includes('everyday') && made.includes('occasional')) stop.abort();
    },
  });

  await runTraffic(
    traffic({
      everyday: [visit('everyday')],
      occasional: [visit('occasional')],
      everydayGapMs: 2,
      occasionalGapMs: 5,
      signal: stop.signal,
    }),
  );

  assert.ok(made.includes('everyday') && made.includes('occasional'));
});

test('logs a visit that cannot reach the shop and carries on', async () => {
  const stop = new AbortController();
  const entries: Entry[] = [];

  await runTraffic(
    traffic({
      everyday: EVERYDAY_VISITS,
      signal: stop.signal,
      log: (entry) => {
        entries.push(entry);
        if (entries.length === 2) stop.abort();
      },
    }),
  );

  assert.deepEqual(entries.map((entry) => entry.event), ['visit-failed', 'visit-failed']);
});

test('stops during a long pause as soon as a signal arrives', { timeout: 5000 }, async () => {
  for (const name of ['SIGINT', 'SIGTERM']) {
    const emitter = new EventEmitter();
    const visit: Visit = { name: 'once', run: async () => void setImmediate(() => emitter.emit(name)) };
    const signal = stopSignal(emitter);

    await runTraffic(traffic({ everyday: [visit], everydayGapMs: 60_000, signal }));

    assert.equal(signal.reason, name);
  }
});

test('the same seed gives the same choices', () => {
  const first = seededRandom(42);
  const second = seededRandom(42);
  const values = Array.from({ length: 20 }, first);

  assert.deepEqual(values, Array.from({ length: 20 }, second));
  assert.ok(values.every((value) => value >= 0 && value < 1));
});

test('random gaps average out to the mean asked for', () => {
  const random = seededRandom(1);
  const total = Array.from({ length: 5000 }, () => randomGap(random, 45)).reduce((sum, gap) => sum + gap, 0);

  assert.ok(Math.abs(total / 5000 - 45) < 3);
});

test('reads settings with defaults and rejects bad gaps', () => {
  assert.equal(readConfig({}).occasionalGapMs, 45 * 60_000);
  assert.equal(readConfig({ TRAFFIC_OCCASIONAL_GAP_MINUTES: '2' }).occasionalGapMs, 120_000);
  assert.throws(() => readConfig({ TRAFFIC_GOOD_GAP_SECONDS: '-1' }), /above zero/);
});
