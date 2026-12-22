import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { createPawMart } from './server.ts';

type Entry = Record<string, any>;

test('turns away a shipping quote for an unknown region without logging an error', async (t) => {
  const entries: Entry[] = [];
  const server = createPawMart((entry) => entries.push(entry));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.close();
    server.closeAllConnections();
  });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const post = async (path: string, body?: unknown) => {
    const response = await fetch(base + path, { method: 'POST', body: JSON.stringify(body) });
    return { status: response.status, body: (await response.json()) as any };
  };
  const cart = (await post('/carts')).body;
  await post(`/carts/${cart.id}/items`, { sku: 'dog-lead', quantity: 1 });

  const quote = await post('/shipping/quote', { cartId: cart.id, region: 'atlantis' });

  assert.ok(quote.status >= 400 && quote.status < 500, `expected a 4xx reply, got ${quote.status}`);
  assert.equal(entries.filter((entry) => entry.level === 'error').length, 0);
});
