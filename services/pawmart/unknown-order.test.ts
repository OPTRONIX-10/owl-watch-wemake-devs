import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { createPawMart } from './server.ts';

test('answers 404 for an order that does not exist, without logging an error', async (t) => {
  const entries: Record<string, unknown>[] = [];
  const server = createPawMart((entry) => entries.push(entry));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.close();
    server.closeAllConnections();
  });
  const { port } = server.address() as AddressInfo;

  const response = await fetch(`http://127.0.0.1:${port}/orders/PM-9999`);

  assert.equal(response.status, 404);
  assert.equal(entries.filter((entry) => entry.level === 'error').length, 0);
});
