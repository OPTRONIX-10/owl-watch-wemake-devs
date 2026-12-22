import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { createPawMart } from './server.ts';

test('setting the quantity of a product that is not in the cart is not a server error', async (t) => {
  const entries: Record<string, any>[] = [];
  const server = createPawMart((entry) => entries.push(entry));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.close();
    server.closeAllConnections();
  });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const created = await fetch(`${base}/carts`, { method: 'POST' });
  const cart = (await created.json()) as { id: string };

  const response = await fetch(`${base}/carts/${cart.id}/items/dog-lead`, {
    method: 'PUT',
    body: JSON.stringify({ quantity: 2 }),
  });

  assert.ok(response.status < 500, `expected no server error, got ${response.status}`);
  assert.equal(entries.filter((entry) => entry.level === 'error').length, 0);
});
